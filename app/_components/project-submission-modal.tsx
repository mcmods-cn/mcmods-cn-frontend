"use client";

import { CatalogLoginLink } from "./catalog-list-ui";

import { canCreateMod, hasPermission, useAuthSnapshot } from "../_lib/auth";
import { ModCreateAccess } from "./mod-create-access";
import { Dialog } from "./ui/dialog";
import { Button } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
import { useRouter } from "next/navigation";
import { useEffect, useState, useRef } from "react";
import { apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import {
  canonicalImportURL,
  importSourceSpecs,
  type ImportProvider,
  type SubmissionMethod,
  type ProviderAvailability,
  type ImportableProjectType,
} from "../_lib/project-import-source.mts";

export function ProjectSubmissionAction({ projectType }: { projectType: ImportableProjectType }) {
  const { user, ready, loginRevision } = useAuthSnapshot();
  if (!user) return <CatalogLoginLink nextPath={importSourceSpecs[projectType].basePath + "/new"} />;
  return <SubmissionButton key={projectType + ":" + loginRevision} projectType={projectType}
    gated={projectType === "modpack" ? !hasPermission(user, "modpack.create") : projectType === "mod" && !canCreateMod(user)} disabled={!ready} />;
}

function SubmissionButton({ projectType, gated, disabled }: {
  projectType: ImportableProjectType;
  gated: boolean;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="primary" disabled={disabled} onClick={() => setOpen(true)}>
      {t(`largeProjects.create.${projectType}`)}
    </Button>
    {open && <Submission projectType={projectType} gated={gated} onClose={() => setOpen(false)} />}
  </>;
}

function Submission({ projectType, gated, onClose }: {
  projectType: ImportableProjectType;
  gated: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const [method, setMethod] = useState<ImportProvider | null>(null);
  const [url, setURL] = useState("");
  const [providers, setProviders] = useState<ProviderAvailability | null>(null);
  const spec = importSourceSpecs[projectType];
  const methods: SubmissionMethod[] = [...spec.providers, "manual"];

  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [tried, setTried] = useState(false);
  const [checking, setChecking] = useState(false);
  const active = useRef<AbortController | null>(null);
  function available(provider: ImportProvider, value = providers) {
    return !!(value?.[provider]?.enabled && value[provider].configured);
  }
  useEffect(() => {
    if (gated) return;
    const controller = new AbortController();
    active.current = controller;
    apiRequest<ProviderAvailability>("/api/v1/mod-imports/providers", { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setProviders(value);
          setFailed(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      active.current?.abort();
    };
  }, [gated, attempt]);

  function close() {
    setMethod(null);
    setURL("");
    onClose();
  }

  function choose(next: SubmissionMethod) {
    setTried(false);
    if (next === "manual") {
      close();
      router.push(`${spec.basePath}/new?method=manual`);
      return;
    }
    if (available(next)) setMethod(next);
  }

  const validURL = method ? canonicalImportURL(projectType, method, url) : "";
  async function continueImport() {
    if (!method || !available(method) || !validURL || checking) return;
    const controller = new AbortController();
    active.current = controller;
    setChecking(true);
    try {
      const latest = await apiRequest<ProviderAvailability>("/api/v1/mod-imports/providers", {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setProviders(latest);
      if (!available(method, latest)) {
        setMethod(null);
        return;
      }
      close();
      router.push(spec.basePath + "/new?" + new URLSearchParams({ method, url: validURL }));
    } catch {
      if (!controller.signal.aborted) {
        setProviders(null);
        setFailed(true);
        setMethod(null);
      }
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }
  const projectName =
    projectType === "mod"
      ? t("mods.title")
      : projectType === "modpack"
        ? t("modpacks.title")
        : t(`largeProjects.types.${projectType}`);

  return (
    <Dialog aria-labelledby="project-submission-title" className="project-import-dialog" onDismiss={close}>
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-[var(--line)] bg-[var(--panel)] px-5 py-4">
          <h2 id="project-submission-title" className="text-xl font-bold">
            {t("projectSubmission.title", { project: projectName })}
          </h2>
          <IconButton icon="close" label={t("common.close")} onClick={close} />
        </header>
        {gated ? <ModCreateAccess permission={projectType === "modpack" ? "modpack.create" : "project.create"} /> : !method ? (
          <div className="p-5">
            <p className="text-sm leading-6 text-[var(--muted)]">{t("projectSubmission.chooseMethod")}</p>
            {failed ? (
              <div role="alert">
                {t("common.loadFailed")}{" "}
                <button
                  className="button-secondary focus-ring"
                  type="button"
                  onClick={() => {
                    setFailed(false);
                    setAttempt(attempt + 1);
                  }}
                >
                  {t("common.retry")}
                </button>
              </div>
            ) : !providers ? (
              <p role="status">{t("common.loading")}</p>
            ) : null}
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {methods.map((item, index) => {
                const unavailable = item !== "manual" && !available(item);
                const recommended =
                  item === spec.providers.find((provider) => provider !== "github" && available(provider));
                return (
                  <button
                    key={item}
                    className="focus-ring min-h-32 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4 text-left enabled:hover:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55"
                    disabled={unavailable}
                    type="button"
                    onClick={() => choose(item)}
                  >
                    <span className="flex items-center justify-between gap-3">
                      <strong className="text-lg">
                        {index + 1}. {t(`mods.submission.methods.${item}.title`)}
                      </strong>
                      {recommended ? (
                        <span className="rounded bg-[var(--accent)] px-2 py-1 text-xs font-bold text-[var(--on-accent)]">
                          {t("mods.submission.recommended")}
                        </span>
                      ) : null}
                      {item === "github" ? (
                        <span className="rounded border border-[var(--warning)] px-2 py-1 text-xs font-bold text-[var(--warning)]">
                          {t("mods.submission.notRecommended")}
                        </span>
                      ) : null}
                      {unavailable ? (
                        <span className="text-xs font-bold text-[var(--red)]">{t("mods.submission.unavailable")}</span>
                      ) : null}
                    </span>
                    <span className="mt-3 block text-sm leading-6 text-[var(--muted)]">
                      {t(`mods.submission.methods.${item}.description`)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <form className="p-4 sm:p-5" onSubmit={event => {
            event.preventDefault();
            if (!validURL) {
              setTried(true);
              event.currentTarget.querySelector("input")?.focus();
              return;
            }
            void continueImport();
          }}>
            <label className="block">
              <span className="mb-2 block text-sm font-bold">
                {t("mods.submission.importURL", { source: providerName(method) })}
              </span>
              <input
                autoFocus
                className="field w-full"
                type="url" name="projectUrl" inputMode="url" autoComplete="off" spellCheck={false} required
                aria-invalid={tried && !validURL} aria-describedby={tried && !validURL ? "project-url-error" : undefined}
                disabled={checking}
                value={url}
                placeholder={providerPlaceholder(projectType, method)}
                onChange={(event) => setURL(event.target.value)}
              />
            </label>
            {tried && !validURL ? (
              <p id="project-url-error" role="alert" className="editor-error mt-2">{t("mods.submission.invalidProviderURL")}</p>
            ) : null}
            <p className="mt-3 text-sm text-[var(--muted)]">{t("mods.submission.autoPending")}</p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                className="button-secondary focus-ring"
                type="button"
                disabled={checking}
                onClick={() => setMethod(null)}
              >
                {t("mods.submission.actions.back")}
              </button>
              <Button variant="primary" busy={checking} disabled={!available(method)} type="submit">
                {t("mods.submission.parseAndContinue")}
              </Button>
            </div>
          </form>
        )}
    </Dialog>
  );
}

function providerPlaceholder(projectType: ImportableProjectType, provider: ImportProvider) {
  const spec = importSourceSpecs[projectType];
  if (provider === "modrinth") return `https://modrinth.com/${spec.modrinthSections?.[0] || "mod"}/…`;
  if (provider === "curseforge") return `https://www.curseforge.com/minecraft/${spec.curseforgeSections[0]}/…`;
  return "https://github.com/owner/repository";
}

function providerName(provider: ImportProvider) {
  if (provider === "modrinth") return "Modrinth";
  if (provider === "curseforge") return "CurseForge";
  return "GitHub";
}
