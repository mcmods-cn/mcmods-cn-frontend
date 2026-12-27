"use client";

import { readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { ReadError } from "./read-failure";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { localizedCatalogResourceName, resolveAvailableLocalization } from "../_lib/content-language";
import {
  catalogResourceKindCodes,
  loadCatalogResource,
  loadGlobalResourceBindings,
  type GlobalResourceBinding,
} from "../_lib/catalog-resource-api";
import { catalogResourceIconURL, loadCatalogResources } from "../_lib/editor-api";
import type {
  CatalogResourcePage,
  CatalogResourceRef,
  LocalizedContentFields,
  LocalizationVersion,
} from "../_lib/editor-types";
import { useI18n } from "../_lib/i18n-provider";
import { ContentTranslationControl } from "./editor/content-translation-control";
import { LocalizationStatusBadge } from "./editor/localization-status-badge";
import { LoginRequiredState, PageFeedback } from "./page-feedback";
import { MarkdownRenderer } from "./markdown-renderer";
import { CatalogResourceCreateEditor } from "./catalog-manual-editors";

const pageSize = 36;

export function CatalogResourceCatalog({ basePath = "/admin/global-resources" }: { basePath?: string }) {
  const searchParams = useSearchParams();
  const publicId = searchParams.get("publicId") ?? "";
  const { ready, user, token } = useAuthSnapshot();
  const { t } = useI18n();
  const editor = searchParams.get("editor");
  if (editor === "create") return <CatalogResourceCreateEditor basePath={basePath} />;
  if (publicId)
    return (
      <CatalogResourceDetail
        key={`${publicId}:${user?.id || "guest"}:${token || "guest"}`}
        basePath={basePath}
        publicId={publicId}
      />
    );
  if (!ready) return <PageFeedback title={t("common.loading")} />;
  if (!user || !token) return <LoginRequiredState nextPath={basePath} />;
  if (!hasPermission(user, "global_resource.list"))
    return <PageFeedback title={t("admin.permissionDeniedBody")} tone="danger" />;
  return (
    <CatalogResourceList
      key={JSON.stringify([
        user.id,
        token,
        user.permissionVersion,
        user.rbacVersion,
        user.projectAclVersion,
        searchParams.toString(),
      ])}
      basePath={basePath}
      token={token}
      canCreate={hasPermission(user, "content.write")}
    />
  );
}

function CatalogResourceDetail({ basePath, publicId }: { basePath: string; publicId: string }) {
  const { locale, t } = useI18n();
  const { token, user, ready } = useAuthSnapshot();
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof loadCatalogResource>>>();
  const [resolvedLocalization, setResolvedLocalization] = useState<LocalizationVersion<LocalizedContentFields>>();
  const [error, setError] = useState<ReadFailure>();
  const canViewBindings = hasPermission(user, "global_resource.binding.view");
  const search = useSearchParams();
  const listQuery = new URLSearchParams(search.toString());
  listQuery.delete("publicId");
  const back = basePath + (listQuery.size ? "?" + listQuery : "") + "#resource-" + encodeURIComponent(publicId);
  const [bindingPage, setBindingPage] = useState<{
    key: string;
    items: GlobalResourceBinding[];
    total: number;
    error?: ReadFailure;
  }>();
  const [attempt, setAttempt] = useState(0);
  const [copyStatus, setCopyStatus] = useState("");
  const [bindingQueryInput, setBindingQueryInput] = useState("");
  const [bindingQuery, setBindingQuery] = useState("");
  const [bindingStatus, setBindingStatus] = useState("");
  const [bindingOffset, setBindingOffset] = useState(0);
  const key = JSON.stringify([publicId, token, bindingStatus, bindingQuery, bindingOffset, attempt]);
  const current = bindingPage?.key === key ? bindingPage : undefined;
  const bindingError = current?.error;
  const bindingTotal = current?.total || 0;
  const bindings = current?.items ?? [];
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    loadCatalogResource(publicId, token, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          setDetail(value);
          setError(undefined);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(readFailure(reason));
      });
    return () => controller.abort();
  }, [ready, publicId, token, detailAttempt]);
  useEffect(() => {
    if (!token || !canViewBindings) return;
    const controller = new AbortController();
    loadGlobalResourceBindings(
      publicId,
      token,
      { query: bindingQuery, status: bindingStatus, limit: 50, offset: bindingOffset },
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted) setBindingPage({ ...value, key });
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setBindingPage({ items: [], total: 0, error: readFailure(reason), key });
      });
    return () => controller.abort();
  }, [bindingOffset, bindingQuery, bindingStatus, canViewBindings, publicId, token, key]);
  if (!detail)
    return (
      <CatalogResourceFrame>
        <Link href={back} className="target-link text-[var(--accent)]">{t("common.back")}</Link>
        {error ? <ReadError error={error} retry={() => { setError(undefined); setDetailAttempt(n => n + 1); }} /> : <div role="status" className="grid min-h-72 place-items-center">{t("common.loading")}</div>}
      </CatalogResourceFrame>
    );
  const fallback = resolveAvailableLocalization(detail.localizations, locale, "", detail.defaultLocale);
  const localization = resolvedLocalization ?? fallback;
  const iconURL = catalogResourceIconURL(detail.iconUrl);
  const renderURL = catalogResourceIconURL(detail.renderUrl);
  return (
    <CatalogResourceFrame>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-3">
        <Link className="font-bold text-[var(--accent)] hover:underline" href={back}>
          {t("resourceEditor.back")}
        </Link>
      </div>
      <article className="mt-5 grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-4">
            <div className="relative grid h-20 w-20 place-items-center overflow-hidden rounded-lg bg-[var(--panel-subtle)]">
              {iconURL ? (
                <Image
                  unoptimized
                  alt=""
                  className="object-contain [image-rendering:pixelated]"
                  fill
                  sizes="80px"
                  src={iconURL}
                />
              ) : (
                <strong className="text-xs text-[var(--muted)]">{detail.kindCode.slice(0, 3).toUpperCase()}</strong>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="break-all text-3xl font-black">{localization?.fields.name || detail.canonicalId}</h1>
                {localization ? <LocalizationStatusBadge version={localization} /> : null}
              </div>
              <code className="mt-1 block break-all text-sm text-[var(--muted)]">{detail.canonicalId}</code>
              <span className="mt-2 block text-xs font-bold text-[var(--muted)]">{detail.kindCode}</span>
            </div>
          </div>
          <ContentTranslationControl publicId={publicId} onResolved={setResolvedLocalization} />
          {localization?.fields.summary ? (
            <p className="mt-5 text-base leading-7 text-[var(--muted)]">{localization.fields.summary}</p>
          ) : null}
          {localization?.fields.contentMarkdown ? (
            <div className="markdown-preview mt-5">
              <MarkdownRenderer emptyText="" markdown={localization.fields.contentMarkdown} />
            </div>
          ) : null}
          <section className="mt-7">
            <h2 className="text-xl font-black">{t("catalogEditor.resourceDefinition")}</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">{t("resourceEditor.versionedDefinition")}</p>
            <details className="mt-3 rounded border border-[var(--line)] p-3">
              <summary className="focus-ring cursor-pointer">{t("catalogEditor.resourceDefinition")}</summary>
              <button
                className="button-secondary focus-ring my-2"
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(JSON.stringify(detail.definition, null, 2));
                    setCopyStatus(t("editorFlow.copied"));
                  } catch {
                    setCopyStatus(t("common.copyFailed"));
                  }
                }}
              >
                {t("editorFlow.copy")}
              </button>{" "}
              <span role="status">{copyStatus}</span>
              <pre className="whitespace-pre-wrap text-xs [overflow-wrap:anywhere]">
                {JSON.stringify(detail.definition, null, 2)}
              </pre>
            </details>
          </section>
          {canViewBindings ? (
            <section className="mt-7">
              {bindingError && <ReadError error={bindingError} retry={() => setAttempt(n => n + 1)} />}
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="text-xl font-black">{t("resourceEditor.bindingsTitle")}</h2>
                  <p className="mt-1 text-sm text-[var(--muted)]">
                    {current && !bindingError && t("resourceEditor.bindingsVisibility", { count: bindingTotal })}
                  </p>
                </div>
              </div>
              <form
                className="mt-3 flex flex-wrap gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setBindingOffset(0);
                  setBindingQuery(bindingQueryInput.trim());
                }}
              >
                <input aria-label={t("resourceEditor.bindingsSearch")}
                  className="field min-w-56 flex-1"
                  placeholder={t("resourceEditor.bindingsSearch")}
                  type="search"
                  value={bindingQueryInput}
                  onChange={(event) => setBindingQueryInput(event.target.value)}
                />
                <select aria-label={t("admin.ai.allStatuses")}
                  className="field min-w-36"
                  value={bindingStatus}
                  onChange={(event) => {
                    setBindingStatus(event.target.value);
                    setBindingOffset(0);
                  }}
                >
                  <option value="">{t("admin.ai.allStatuses")}</option>
                  <option value="active">{t("resourceEditor.bindingActive")}</option>
                  <option value="pending">{t("user.pending")}</option>
                  <option value="archived">{t("mods.statuses.archived")}</option>
                </select>
                <button className="button-secondary" type="submit">
                  {t("globalCatalog.searchAction")}
                </button>
              </form>
              {!current ? (
                <p role="status">{t("common.loading")}</p>
              ) : bindingError ? null : bindings.length ? (
                <div className="mt-3 overflow-x-auto rounded-lg border border-[var(--line)]">
                  <table className="block w-full text-left text-sm [overflow-wrap:anywhere] md:table">
                    <thead className="hidden bg-[var(--panel-subtle)] md:table-header-group">
                      <tr>
                        <th className="p-3">{t("resourceEditor.catalogShort")}</th>
                        <th className="p-3">{t("resourceEditor.bindingMod")}</th>
                        <th className="p-3">{t("mods.detail.dataVersion")}</th>
                        <th className="p-3">{t("mods.detail.minecraftVersion")}</th>
                        <th className="p-3">{t("admin.status")}</th>
                      </tr>
                    </thead>
                    <tbody className="block md:table-row-group">
                      {bindings.map((binding) => {
                        const projectName = binding.projectName || binding.projectId;
                        const projectHref =
                          binding.projectType === "mod" && binding.projectSiteId
                            ? `/mods/${encodeURIComponent(binding.projectSiteId)}`
                            : "";
                        const versionHref =
                          projectHref && binding.versionId && binding.status === "active"
                            ? `${projectHref}/resources/${encodeURIComponent(publicId)}?version=${encodeURIComponent(binding.versionId)}`
                            : "";
                        const versionLabel = binding.versionLabel || binding.versionId;
                        return (
                          <tr
                            className="grid gap-1 border-t border-[var(--line)] p-3 md:table-row"
                            key={`${binding.projectId}:${binding.versionId}`}
                          >
                            <td className="md:p-3 font-bold">
                              <span className="mr-2 font-semibold md:hidden">{t("resourceEditor.catalogShort")}</span>
                              {binding.resourceName || detail.canonicalId}
                            </td>
                            <td className="md:p-3">
                              <span className="mr-2 font-semibold md:hidden">{t("resourceEditor.bindingMod")}</span>
                              {projectHref ? (
                                <Link className="text-[var(--accent)] hover:underline" href={projectHref}>
                                  {projectName}
                                </Link>
                              ) : (
                                projectName
                              )}
                            </td>
                            <td className="md:p-3">
                              <span className="mr-2 font-semibold md:hidden">{t("mods.detail.dataVersion")}</span>
                              {versionHref ? (
                                <Link className="focus-ring text-[var(--accent)] underline" href={versionHref}>
                                  {versionLabel}
                                </Link>
                              ) : (
                                versionLabel
                              )}
                            </td>
                            <td className="md:p-3">
                              <span className="mr-2 font-semibold md:hidden">{t("mods.detail.minecraftVersion")}</span>
                              {binding.minecraftVersions.join(" / ") || "-"}
                            </td>
                            <td className="md:p-3">
                              <span className="mr-2 font-semibold md:hidden">{t("admin.status")}</span>
                              {binding.status === "active"
                                ? t("resourceEditor.bindingActive")
                                : binding.status === "pending"
                                  ? t("user.pending")
                                  : binding.status === "archived"
                                    ? t("mods.statuses.archived")
                                    : binding.status}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-3 rounded-lg border border-dashed border-[var(--line)] p-6 text-center text-sm text-[var(--muted)]">
                  {t("resourceEditor.bindingsEmpty")}
                </p>
              )}
              {bindingTotal > 50 ? (
                <div className="mt-3 flex items-center justify-end gap-2">
                  <button
                    className="button-secondary"
                    disabled={bindingOffset === 0}
                    type="button"
                    onClick={() => setBindingOffset(Math.max(0, bindingOffset - 50))}
                  >
                    {t("globalCatalog.previous")}
                  </button>
                  <span className="text-sm font-bold text-[var(--muted)]">
                    {Math.floor(bindingOffset / 50) + 1} / {Math.ceil(bindingTotal / 50)}
                  </span>
                  <button
                    className="button-secondary"
                    disabled={bindingOffset + 50 >= bindingTotal}
                    type="button"
                    onClick={() => setBindingOffset(bindingOffset + 50)}
                  >
                    {t("globalCatalog.next")}
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
        <aside>
          {renderURL ? (
            <div className="relative aspect-square overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel-subtle)]">
              <Image
                unoptimized
                alt=""
                className="object-contain [image-rendering:pixelated]"
                fill
                sizes="360px"
                src={renderURL}
              />
            </div>
          ) : null}
        </aside>
      </article>
    </CatalogResourceFrame>
  );
}

function CatalogResourceList({ basePath, token, canCreate }: { basePath: string; token: string; canCreate: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { locale, t } = useI18n();
  const page = positivePage(searchParams.get("page"));
  const [query, setQuery] = useState(searchParams.get("q") ?? "");
  const [kind, setKind] = useState(searchParams.get("kind") ?? "");
  const [namespace, setNamespace] = useState(searchParams.get("namespace") ?? "");
  const [status, setStatus] = useState<"active" | "archived">(resourceStatus(searchParams.get("status")));
  const [hasBindings, setHasBindings] = useState<"" | "true" | "false">(bindingFilter(searchParams.get("hasBindings")));
  const [result, setResult] = useState<CatalogResourcePage>({ items: [], total: 0, limit: pageSize, offset: 0 });
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<ReadFailure>();

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    loadCatalogResources(
      {
        query: searchParams.get("q") ?? "",
        kind: searchParams.get("kind") ?? "",
        namespace: searchParams.get("namespace") ?? "",
        status: resourceStatus(searchParams.get("status")),
        hasBindings: bindingFilter(searchParams.get("hasBindings")),
        admin: true,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      },
      token,
      controller.signal,
    )
      .then((value) => {
        if (!cancelled) {
          const last = Math.max(1, Math.ceil(value.total / pageSize));
          if (page > last || searchParams.getAll("page").length > 1 || (searchParams.has("page") && searchParams.get("page") !== String(page))) {
            const next = new URLSearchParams(searchParams);
            if (Math.min(page, last) === 1) next.delete("page");
            else next.set("page", String(Math.min(page, last)));
            router.replace(basePath + (next.size ? "?" + next : ""), { scroll: false });
            return;
          }
          setResult(value);
          setError(undefined);
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled && !(reason instanceof DOMException && reason.name === "AbortError"))
          setError(readFailure(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [page, basePath, router, searchParams, token, attempt]);
  useEffect(() => {
    if (!loading && location.hash.startsWith("#resource-"))
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [loading]);

  function search(event: FormEvent) {
    event.preventDefault();
    const next = new URLSearchParams();
    if (query.trim()) next.set("q", query.trim());
    if (kind.trim()) next.set("kind", kind.trim());
    if (namespace.trim()) next.set("namespace", namespace.trim());
    if (status !== "active") next.set("status", status);
    if (hasBindings) next.set("hasBindings", hasBindings);
    router.push(`${basePath}${next.size ? `?${next}` : ""}`);
  }

  return (
    <CatalogResourceFrame>
      <div className="mt-5 flex flex-wrap items-end gap-3">
        {canCreate ? (
          <Link className="button-secondary" href={`${basePath}?editor=create`}>
            {t("catalogEditor.resourceCreate")}
          </Link>
        ) : null}
        <form
          className="grid min-w-0 flex-1 gap-3 md:grid-cols-2 xl:grid-cols-[minmax(220px,1fr)_180px_160px_140px_150px_auto]"
          onSubmit={search}
        >
          <label className="grid gap-1.5 text-sm font-bold">
            <span>{t("resourceEditor.search")}</span>
            <input
              className="field"
              placeholder={t("resourceEditor.searchPlaceholder")}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label className="grid gap-1.5 text-sm font-bold">
            <span>{t("admin.status")}</span>
            <select
              className="field"
              value={status}
              onChange={(event) => setStatus(resourceStatus(event.target.value))}
            >
              <option value="active">{t("resourceEditor.bindingActive")}</option>
              <option value="archived">{t("mods.statuses.archived")}</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-bold">
            <span>{t("resourceEditor.bindingFilter")}</span>
            <select
              className="field"
              value={hasBindings}
              onChange={(event) => setHasBindings(bindingFilter(event.target.value))}
            >
              <option value="">{t("common.all")}</option>
              <option value="true">{t("resourceEditor.hasBindings")}</option>
              <option value="false">{t("resourceEditor.noBindings")}</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-bold">
            <span>{t("resourceEditor.kind")}</span>
            <input
              className="field font-mono"
              list="catalog-directory-kinds"
              placeholder={t("resourceEditor.allKinds")}
              value={kind}
              onChange={(event) => setKind(event.target.value)}
            />
            <datalist id="catalog-directory-kinds">
              {catalogResourceKindCodes.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          </label>
          <label className="grid gap-1.5 text-sm font-bold">
            <span>{t("mods.exportImport.entry.namespace")}</span>
            <input
              className="field font-mono"
              placeholder="minecraft"
              value={namespace}
              onChange={(event) => setNamespace(event.target.value)}
            />
          </label>
          <button className="button-primary focus-ring h-11 self-end" type="submit">
            {t("globalCatalog.searchAction")}
          </button>
        </form>
      </div>
      {error && <ReadError error={error} retry={() => { setError(undefined); setLoading(true); setAttempt(n => n + 1); }} />}
      {loading ? (
        <div className="grid min-h-72 place-items-center font-bold text-[var(--muted)]">{t("common.loading")}</div>
      ) : result.items.length ? (
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {result.items.map((resource) => (
            <ResourceCard basePath={basePath} key={resource.publicId} locale={locale} resource={resource} />
          ))}
        </div>
      ) : !error ? (
        <div className="mt-5 rounded-lg border border-dashed border-[var(--line)] p-12 text-center text-[var(--muted)]">
          {t("resourceEditor.empty")}
        </div>
      ) : null}
      <Pagination basePath={basePath} page={page} searchParams={searchParams} total={result.total} />
    </CatalogResourceFrame>
  );
}

function ResourceCard({
  basePath,
  resource,
  locale,
}: {
  basePath: string;
  resource: CatalogResourceRef;
  locale: string;
}) {
  const { t } = useI18n();
  const query = new URLSearchParams(useSearchParams().toString());
  query.set("publicId", resource.publicId);
  const name = localizedCatalogResourceName(resource, locale);
  const iconURL = catalogResourceIconURL(resource.iconUrl);
  return (
    <article
      id={"resource-" + resource.publicId}
      className="flex min-h-28 items-center gap-4 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4"
    >
      <Link className="contents" href={basePath + "?" + query}>
        <div className="relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--panel-subtle)]">
          {iconURL ? (
            <Image
              unoptimized
              alt=""
              className="object-contain [image-rendering:pixelated]"
              fill
              sizes="64px"
              src={iconURL}
            />
          ) : (
            <strong className="text-xs text-[var(--muted)]">{resource.kind.slice(0, 3).toUpperCase()}</strong>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-lg">{name}</strong>
          <code className="mt-1 block truncate text-xs text-[var(--muted)]">{resource.id}</code>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-bold text-[var(--muted)]">
            <span>{resource.kind}</span>
            {resource.source?.siteId ? (
              <span>{resource.source.name || resource.source.siteId}</span>
            ) : (
              <span>{t("resourceEditor.globalResource")}</span>
            )}
            <span>{t("resourceEditor.bindingCount", { count: resource.bindingCount ?? 0 })}</span>
          </div>
        </div>
      </Link>
    </article>
  );
}

function CatalogResourceFrame({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-7 text-[var(--foreground)]">
      <div className="mx-auto max-w-[1600px]">
        <header className="border-b border-[var(--line)] pb-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-[var(--accent)]">{t("globalCatalog.kicker")}</p>
              <h1 className="mt-1 text-3xl font-black">{t("resourceEditor.catalogTitle")}</h1>
              <p className="mt-2 max-w-3xl text-[var(--muted)]">{t("resourceEditor.catalogDescription")}</p>
            </div>
            <nav className="flex flex-wrap rounded-lg border border-[var(--line)] bg-[var(--panel)] p-1">
              <Link className="rounded-md px-4 py-2 font-bold" href="/mods-tag">
                {t("globalCatalog.tags.short")}
              </Link>
              <Link className="rounded-md px-4 py-2 font-bold" href="/recipe-types">
                {t("globalCatalog.recipeTypes.short")}
              </Link>
              <Link
                className="rounded-md bg-[var(--accent)] px-4 py-2 font-bold text-[var(--on-accent)]"
                href="/admin/global-resources"
              >
                {t("resourceEditor.catalogShort")}
              </Link>
            </nav>
          </div>
        </header>
        {children}
      </div>
    </main>
  );
}

function Pagination({
  basePath,
  page,
  total,
  searchParams,
}: {
  basePath: string;
  page: number;
  total: number;
  searchParams: { toString: () => string };
}) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const href = (nextPage: number) => {
    const next = new URLSearchParams(searchParams.toString());
    next.set("page", String(nextPage));
    return `${basePath}?${next}`;
  };
  return (
    <nav aria-label={t("common.pagination")} className="mt-7 flex flex-wrap items-center justify-center gap-3 tabular-nums">
      {page <= 1 ? <button type="button" className="button-secondary" disabled>{t("globalCatalog.previous")}</button>
        : <Link className="button-secondary" href={href(page - 1)}>{t("globalCatalog.previous")}</Link>}
      <span aria-current="page">{page} / {pages}</span>
      {page >= pages ? <button type="button" className="button-secondary" disabled>{t("globalCatalog.next")}</button>
        : <Link className="button-secondary" href={href(page + 1)}>{t("globalCatalog.next")}</Link>}
    </nav>
  );
}

function positivePage(value: string | null) {
  const parsed = value && /^[1-9]\d*$/.test(value) ? Number(value) : 1;
  return Number.isSafeInteger(parsed) && (parsed - 1) * pageSize <= 2147483647 ? parsed : 1;
}

function resourceStatus(value: string | null): "active" | "archived" {
  return value === "archived" ? value : "active";
}

function bindingFilter(value: string | null): "" | "true" | "false" {
  return value === "true" || value === "false" ? value : "";
}
