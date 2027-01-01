"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { captureAuthenticatedSession, retryAuthentication, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { loginReturnHref } from "../_lib/navigation";
import { fileManagerHref, type FileProject, type ManagedPage } from "../_lib/project-download-api";
import { Badge, Button, Card, Input, Select } from "./ui/controls";
import { Icon } from "./ui/icon";
import { ReleaseWorkspace } from "./release-workspace";

type Identity = { subjectId: string; token: string };

export function ReleaseManager() {
  const { t } = useI18n();
  const auth = useAuthSnapshot();
  const { user, token } = auth;
  const params = useSearchParams();
  const target = params.get("project") || "";
  const scope = [auth.generation, user?.id, user?.permissionVersion, user?.rbacVersion, user?.projectAclVersion];
  return (
    <main className="mx-auto w-full max-w-7xl space-y-6 px-4 py-8 wrap-anywhere lg:px-6">
      <h1 className="font-bold text-balance">{t("releases.menu")}</h1>
      {auth.error || auth.permissionsStale ? (
        <Card role="alert" className="space-y-3">
          <p>{t("common.authTemporarilyUnavailable")}</p>
          <Button onClick={() => void retryAuthentication()}>{t("common.retry")}</Button>
        </Card>
      ) : !auth.ready ? <Loading /> : !user || !token ? <Denied login /> : (
        <ProjectIndex key={JSON.stringify(scope)} token={token} subjectId={user.id} target={target} />
      )}
    </main>
  );
}

function Loading() {
  const { t } = useI18n();
  return <p role="status" className="text-[var(--muted)]">{t("common.loading")}…</p>;
}

function Denied({ login = false }: { login?: boolean }) {
  const { t } = useI18n();
  const params = useSearchParams();
  const target = params.get("project") || "";
  return <Card role="alert" className="space-y-4">
    <p className="font-semibold">{login ? t("releases.login") : "403 · " + t("releases.denied")}</p>
    {login && <Link className="button-primary focus-ring" href={loginReturnHref(fileManagerHref(target), null, "")}>
      {t("common.login")}
    </Link>}
    {!login && target && <Link className="button-secondary focus-ring" href={fileManagerHref()}>
      {t("releases.projects")}
    </Link>}
  </Card>;
}

const pageSize = 24;
const projectTypes = ["mod", "modpack", "plugin", "map", "resource_pack", "shader_pack", "datapack", "addon"];

function projectLabel(type: string) {
  return type === "mod" ? "nav.mods" : type === "modpack" ? "nav.modpacks" : "largeProjects.types." + type;
}

function ProjectIndex({ token, subjectId, target }: Identity & { target: string }) {
  const { locale, t } = useI18n();
  const params = useSearchParams();
  const query = params.get("q")?.trim().toLowerCase() || "";
  const type = params.get("type") || "";
  const requested = Number(params.get("page"));
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  const [projects, setProjects] = useState<FileProject[]>([]);
  const [cursor, setCursor] = useState<string | null>("");
  const [error, setError] = useState<unknown>();
  const matches = projects.filter(p => (!type || type === p.projectType)
    && (!query || p.projectId.includes(query) || p.slug.toLowerCase().includes(query)));
  const selected = projects.find(p => p.projectId === target) ?? projects.find(p => p.slug === target);
  // Fetch only enough cursor pages to resolve a deep link or fill this filtered page.
  const needPage = cursor !== null && (target ? !selected : matches.length <= page * pageSize);

  useEffect(() => {
    if (!needPage || cursor === null || error) return;
    const session = captureAuthenticatedSession(token, subjectId);
    const controller = new AbortController();
    const signal = AbortSignal.any([session.signal, controller.signal]);
    const search = new URLSearchParams({ limit: "100" });
    if (cursor) search.set("cursor", cursor);
    const after = cursor;
    function read() {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", read);
      void apiRequest<ManagedPage<FileProject>>("/api/v1/my/manageable-file-projects?" + search, { signal }, token)
        .then(result => {
          if (signal.aborted || !session.isCurrent()) return;
          if (result.hasMore && (!result.nextCursor || result.nextCursor <= after)) throw new Error();
          const items = result.items.filter(p => projectTypes.includes(p.projectType)
            && p.uploadPermission === "project.download.upload." + p.projectId);
          setProjects(current => [...current, ...items]);
          setCursor(result.hasMore ? result.nextCursor! : null);
        })
        .catch(reason => { if (!signal.aborted) setError(reason); });
    }
    document.addEventListener("visibilitychange", read);
    read();
    return () => {
      document.removeEventListener("visibilitychange", read);
      controller.abort();
    };
  }, [cursor, needPage, token, subjectId, error]);

  function href(number: number, id?: string) {
    const search = new URLSearchParams(params);
    if (number > 1) search.set("page", String(number));
    else search.delete("page");
    if (id) search.set("project", id);
    else search.delete("project");
    return "/manage/files" + (search.size ? "?" + search : "");
  }

  if (error instanceof ApiError && [401, 403].includes(error.status)) return <Denied login={error.status === 401} />;
  const failure = error ? <Card role="alert" className="space-y-3">
    <p>{t("common.loadFailed")}</p>
    <Button onClick={() => setError(undefined)}>{t("common.retry")}</Button>
  </Card> : null;
  if (target) {
    if (!selected) return failure ?? (needPage ? <Loading /> : <Denied />);
    return <SelectedProject key={selected.projectId} project={selected} token={token} subjectId={subjectId}
      backHref={href(page)} />;
  }
  if (!projects.length) return failure ?? (needPage ? <Loading /> : <Denied />);
  const current = Math.min(page, Math.max(1, Math.ceil(matches.length / pageSize)));
  const visible = matches.slice((current - 1) * pageSize, current * pageSize);
  const approved = projects.filter(p => p.reviewStatus === "approved").length;
  return <>
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">{t("releases.projects")}</h2>
        <p className="text-sm text-[var(--muted)] tabular-nums" role="status">
          {t("releases.stats", { count: projects.length.toLocaleString(locale), approved: approved.toLocaleString(locale) })}
        </p>
      </div>
      <form key={JSON.stringify([query, type])} className="flex flex-wrap items-end gap-3" action="/manage/files" method="get"
        onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const search = new URLSearchParams();
          for (const [key, value] of data) if (typeof value === "string" && value.trim()) search.set(key, value.trim());
          window.history.pushState(null, "", "/manage/files" + (search.size ? "?" + search : ""));
        }}>
        <label className="grid min-w-0 flex-1 basis-64 gap-1 text-sm font-semibold">
          {t("releases.search")}
          <Input type="search" name="q" autoComplete="off" spellCheck={false} maxLength={100} defaultValue={query} />
        </label>
        <label className="grid min-w-0 flex-1 basis-44 gap-1 text-sm font-semibold">
          {t("releases.type")}
          <Select name="type" defaultValue={type}>
            <option value="">{t("common.all")}</option>
            {projectTypes.map(value => <option key={value} value={value}>{t(projectLabel(value))}</option>)}
          </Select>
        </label>
        <Button type="submit" variant="primary"><Icon name="search" />{t("common.search")}</Button>
        {(query || type) && <Link className="button-secondary focus-ring" href="/manage/files">{t("common.clear")}</Link>}
      </form>
    </Card>
    {failure}
    {needPage && !failure ? <Loading /> : !visible.length && !failure ? <p role="status">{t("interaction.noResults")}</p> : (
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {visible.map(project => (
          <li key={project.projectId}>
            <Link prefetch={false} href={href(current, project.projectId)}
              className="surface focus-ring interactive-card flex h-full flex-col gap-3 rounded-xl p-4 hover:border-[var(--accent)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[var(--accent)]">{t(projectLabel(project.projectType))}</span>
                <Badge tone={project.reviewStatus === "approved" ? "accent" : "warning"}>{t("reviewStatuses." + project.reviewStatus)}</Badge>
              </div>
              <strong className="text-[1.0625rem]">{project.slug}</strong>
              <span className="mt-auto flex items-center justify-between gap-2 font-mono text-sm text-[var(--muted)]">
                {project.projectId}<Icon name="arrowRight" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    )}
    {(current > 1 || matches.length > current * pageSize) &&
      <nav className="flex flex-wrap items-center justify-center gap-3" aria-label={t("common.pagination")}>
        {current > 1 && <Link href={href(current - 1)} className="button-secondary focus-ring">{t("common.previous")}</Link>}
        <span aria-current="page" className="tabular-nums">{current.toLocaleString(locale)}</span>
        {matches.length > current * pageSize && <Link href={href(current + 1)} className="button-secondary focus-ring">{t("common.next")}</Link>}
      </nav>}
  </>;
}

// Keep the cursor index when moving between projects. A denial applies only to this workspace.
function SelectedProject(props: Identity & { project: FileProject; backHref: string }) {
  const [denial, setDenial] = useState<ApiError>();
  if (denial) return <Denied login={denial.status === 401} />;
  return <ReleaseWorkspace {...props} onDenied={setDenial} />;
}
