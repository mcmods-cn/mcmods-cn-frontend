"use client";
import { localizedSectionName } from "../_lib/mod-content-catalog.mts";


import Link from "next/link";
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useId, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { readBrowserStorage, writeBrowserStorage } from "../_lib/browser-storage.mts";
import { normalizeContentLanguage } from "../_lib/content-language";
import { CompactLocaleTabs } from "./ui/compact-locale-tabs";
import { Dialog } from "./ui/dialog";
import { IconButton } from "./ui/icon-button";
import { Button, Input, Select, Textarea } from "./ui/controls";
import { normalizeUILocale } from "../_lib/ui-locale.mts";
import { supportedLocales, useI18n, type Locale } from "../_lib/i18n-provider";
import type { BackendModCompatibility, BackendModRecord, MinecraftVersionConfig } from "../_lib/mod-api";
import { loadMinecraftVersionConfig } from "../_lib/minecraft-version-api";
import { MinecraftVersionPicker, summarizeMinecraftVersions } from "./minecraft-version-picker";
import {
  archiveModContentSection,
  createModContentSection,
  createModContentTemplate,
  createModContentVersion,
  loadModContentLayoutSnapshot,
  loadModContentSections,
  loadModContentTemplates,
  loadModContentVersions,
  type ModContentLocalization,
  type ModContentMutationResult,
  type ModContentSection,
  type ModContentTemplate,
  type ModContentVersion,
  patchModContentLayout,
  updateModContentVersion,
} from "../_lib/mod-content-api";
import { CustomContentTemplateSettings } from "./custom-content-template-settings";
import {
  EmbeddedIconImportPanel,
  ExporterImportPanel,
  importSourceLabel,
  type ImportSource,
} from "./mod-workspace-imports";

const importSources = ["exporter", "icon", "iconrenderer", "letmeseesee", "irr"] as const;
type VersionDraft = { minecraftVersions: string[]; loaders: string[]; modVersion: string; reason: string };

type CustomSectionInput = {
  displayMode: "compact" | "large";
  defaultLocale: string;
  localizations: ModContentLocalization[];
};
type SectionReceipt = { templateId: string; input: CustomSectionInput };

function readSectionReceipt(key: string): SectionReceipt | undefined {
  try {
    const value = JSON.parse(readBrowserStorage(key, true) || "null") as SectionReceipt | null;
    const input = value?.input;
    if (
      typeof value?.templateId !== "string" ||
      !value.templateId ||
      !input ||
      !["compact", "large"].includes(input.displayMode) ||
      typeof input.defaultLocale !== "string" ||
      !Array.isArray(input.localizations) ||
      !input.localizations.every(
        (row) =>
          row &&
          typeof row.locale === "string" &&
          typeof row.name === "string" &&
          typeof row.summary === "string" &&
          typeof row.contentMarkdown === "string",
      )
    )
      return;
    return value;
  } catch {
    return undefined;
  }
}

const emptyVersion = (): VersionDraft => ({ minecraftVersions: [], loaders: [], modVersion: "", reason: "" });
const emptyLocalization = (locale: string): ModContentLocalization => ({
  locale,
  name: "",
  summary: "",
  contentMarkdown: "",
});

export function ModContentWorkspace({
  siteId,
  subjectId,
  token,
  initialMod,
  initialImportSource = "",
  initialVersionId = "",
  createNew = false,
}: {
  initialMod: BackendModRecord;
  siteId: string;
  subjectId: string;
  token: string;
  initialImportSource?: ImportSource;
  initialVersionId?: string;
  createNew?: boolean;
}) {
  const { locale, t } = useI18n();
  const [initialLocale] = useState(locale);
  const [versions, setVersions] = useState<ModContentVersion[]>([]);
  const [templates, setTemplates] = useState<ModContentTemplate[]>([]);
  const [sections, setSections] = useState<ModContentSection[]>([]);
  const [compatibilities, setCompatibilities] = useState<BackendModCompatibility[]>([]);
  const [minecraftConfig, setMinecraftConfig] = useState<MinecraftVersionConfig>({ versions: [], loaders: [] });
  const [usingGlobalCompatibility, setUsingGlobalCompatibility] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState(initialVersionId);
  const [importSource, setImportSource] = useState<ImportSource>(initialImportSource);
  const [addingVersion, setAddingVersion] = useState(createNew);
  const [editingVersion, setEditingVersion] = useState(false);
  const [versionDraft, setVersionDraft] = useState<VersionDraft>(emptyVersion);
  const [typeDialogOpen, setTypeDialogOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const saveVersionInFlight = useRef(false);
  const sectionMutationInFlight = useRef(false);
  const receiptKey = `mcmods:section-template:${subjectId}:${initialMod.uniqueId || siteId}:${selectedVersionId}`;
  const [sectionReceipt, setSectionReceipt] = useState<SectionReceipt>();
  const sectionScope = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    sectionScope.current = controller;
    return () => controller.abort();
  }, [receiptKey]);
  const [activeImportSource, setActiveImportSource] = useState<ImportSource | null>(null);
  const [message, setMessage] = useState("");
  const activeImportRef = useRef<ImportSource | null>(null);
  const importBusy = activeImportSource !== null;
  const updateImportBusy = useCallback((source: ImportSource, active: boolean, hasOperation = active) => {
    activeImportRef.current =
      active && hasOperation ? source : activeImportRef.current === source ? null : activeImportRef.current;
    setActiveImportSource(activeImportRef.current);
  }, []);

  const [receipt, setReceipt] = useState<ModContentMutationResult>();
  const [readState, setReadState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const read = useRef<AbortController | null>(null);
  const drafts = useRef(new Map<string, VersionDraft>());
  const [draftBase, setDraftBase] = useState(emptyVersion);
  const changed = (editingVersion || addingVersion) && JSON.stringify(versionDraft) !== JSON.stringify(draftBase);
  const [hasDrafts, setHasDrafts] = useState(false);
  function keepVersion() {
    if (!editingVersion && !addingVersion) return;
    const key = editingVersion ? selectedVersionId : "new";
    if (!changed) {
      drafts.current.delete(key);
      setHasDrafts(drafts.current.size > 0);
      return;
    }
    if (window.confirm(t("editorFlow.keepDraft"))) drafts.current.set(key, versionDraft);
    else drafts.current.delete(key);
    setHasDrafts(drafts.current.size > 0);
  }
  const reload = useCallback(
    async (loadedMod?: BackendModRecord) => {
      read.current?.abort();
      const controller = new AbortController();
      read.current = controller;
      const { signal } = controller;
      setLoadError("");
      try {
        const [nextVersions, nextTemplates, nextSections, mod, nextMinecraftConfig] = await Promise.all([
          loadModContentVersions(siteId, token, signal),
          loadModContentTemplates(siteId, token, signal),
          loadModContentSections(siteId, token, signal, initialLocale),
          loadedMod ??
            apiRequest<BackendModRecord>(`/api/v1/mods/${encodeURIComponent(siteId)}/editor`, { signal }, token),
          loadMinecraftVersionConfig(),
        ]);
        if (signal.aborted) return [];
        setReadState("ready");
        setVersions(nextVersions);
        setTemplates(nextTemplates);
        setSections(nextSections);
        setMinecraftConfig(nextMinecraftConfig);
        const hasModCompatibility = Boolean(mod.compatibilities?.length);
        setCompatibilities(
          hasModCompatibility
            ? mod.compatibilities
            : nextMinecraftConfig.loaders.map((loader) => ({ loader: loader.code, versions: [...loader.versions] })),
        );
        setUsingGlobalCompatibility(!hasModCompatibility);
        setSelectedVersionId((current) =>
          nextVersions.some((item) => item.publicId === current)
            ? current
            : nextVersions.find((item) => item.status === "active")?.publicId || nextVersions[0]?.publicId || "",
        );
        if (!nextVersions.length) setAddingVersion(true);
        else if (!loadedMod) setAddingVersion(false);
        return nextVersions;
      } catch (cause) {
        if (!signal.aborted) {
          setReadState("error");
          setLoadError(errorText(cause));
        }
        return [];
      }
    },
    [initialLocale, siteId, token],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void reload(initialMod).catch((reason) => setMessage(errorText(reason)));
    }, 0);
    return () => {
      window.clearTimeout(timer);
      read.current?.abort();
    };
  }, [initialMod, reload]);
  useEffect(() => {
    if (!importBusy && !changed && !hasDrafts) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [importBusy, changed, hasDrafts]);

  const selectedVersion = versions.find((item) => item.publicId === selectedVersionId);
  const currentSections = useMemo(
    () => sections.filter((item) => item.versionPublicId === selectedVersionId && !(item.parentPublicId || item.parentId)),
    [sections, selectedVersionId],
  );

  function selectVersion(publicId: string, persisted = false) {
    if (activeImportRef.current !== null || (busy && !persisted)) return;
    if (!persisted) keepVersion();
    setSelectedVersionId(publicId);
    setAddingVersion(false);
    setEditingVersion(false);
    setMessage("");
    const query = new URLSearchParams({ version: publicId });
    if (importSource) query.set("import", importSource);
    window.history.replaceState(null, "", `/mods/${encodeURIComponent(siteId)}/data/edit?${query}`);
  }

  function startNewVersion() {
    if (activeImportRef.current !== null || busy) return;
    keepVersion();
    setAddingVersion(true);
    setEditingVersion(false);
    setDraftBase(emptyVersion());
    setVersionDraft(drafts.current.get("new") ?? emptyVersion());
    setMessage("");
    const query = new URLSearchParams({ new: "1" });
    if (importSource) query.set("import", importSource);
    window.history.replaceState(null, "", `/mods/${encodeURIComponent(siteId)}/data/edit?${query}`);
  }

  function startVersionEdit() {
    if (!selectedVersion || activeImportRef.current !== null || busy) return;
    keepVersion();
    setAddingVersion(false);
    setEditingVersion(true);
    setImportSource("");
    setTypeDialogOpen(false);
    const original = {
      minecraftVersions: selectedVersion.minecraftVersions,
      loaders: selectedVersion.loaders,
      modVersion: selectedVersion.modVersion,
      reason: "",
    };
    setDraftBase(original);
    setVersionDraft(drafts.current.get(selectedVersion.publicId) ?? original);
    window.history.replaceState(
      null,
      "",
      `/mods/${encodeURIComponent(siteId)}/data/edit?version=${encodeURIComponent(selectedVersion.publicId)}`,
    );
  }

  function selectWorkspaceMode(source: ImportSource) {
    if (!selectedVersion || busy) return;
    if (activeImportRef.current !== null && source !== activeImportRef.current) return;
    keepVersion();
    setAddingVersion(false);
    setEditingVersion(false);
    setImportSource(source);
    setTypeDialogOpen(false);
    const query = new URLSearchParams({ version: selectedVersion.publicId });
    if (source) query.set("import", source);
    window.history.replaceState(null, "", `/mods/${encodeURIComponent(siteId)}/data/edit?${query}`);
  }

  async function saveVersion() {
    if (saveVersionInFlight.current || sectionMutationInFlight.current || activeImportRef.current !== null) return;
    saveVersionInFlight.current = true;
    setBusy(true);
    setMessage("");
    try {
      const payload = {
        label: versionLabel(versionDraft.minecraftVersions, versionDraft.loaders),
        minecraftVersions: versionDraft.minecraftVersions,
        loaders: versionDraft.loaders,
        modVersion: versionDraft.modVersion,
        reason: versionDraft.reason,
      };
      const result =
        editingVersion && selectedVersion
          ? await updateModContentVersion(
              siteId,
              selectedVersion.publicId,
              { ...payload, baseRevisionId: selectedVersion.publishedRevisionId },
              token,
            )
          : await createModContentVersion(siteId, payload, token);
      setReceipt(result);
      setAddingVersion(false);
      setEditingVersion(false);
      drafts.current.delete(editingVersion ? selectedVersionId : "new");
      setHasDrafts(drafts.current.size > 0);
      if (result.reviewStatus === "approved") setSelectedVersionId(result.publicId);
      setVersionDraft(emptyVersion());
      const nextVersions = await reload();
      if (result.reviewStatus === "approved") {
        const next = nextVersions.find((item) => item.publicId === result.publicId);
        if (next) selectVersion(next.publicId, true);
      }
    } catch (reason) {
      setMessage(errorText(reason));
    } finally {
      saveVersionInFlight.current = false;
      setBusy(false);
    }
  }

  function rememberSection(receipt?: SectionReceipt) {
    writeBrowserStorage(receiptKey, receipt ? JSON.stringify(receipt) : "", true);
    setSectionReceipt(receipt);
  }

  async function openTypeDialog() {
    const signal = sectionScope.current?.signal;
    if (!signal || signal.aborted || sectionMutationInFlight.current) return;
    sectionMutationInFlight.current = true;
    setBusy(true);
    setMessage("");
    try {
      const activeTemplates = await loadModContentTemplates(siteId, token, signal);
      if (signal.aborted) return;
      setTemplates(activeTemplates);
      setSectionReceipt(readSectionReceipt(receiptKey));
      setTypeDialogOpen(true);
    } catch (reason) {
      if (signal.aborted) return;
      setMessage(errorText(reason));
    } finally {
      sectionMutationInFlight.current = false;
      setBusy(false);
    }
  }

  async function persistSection(template: ModContentTemplate, displayMode: "compact" | "large", signal: AbortSignal) {
    if (!selectedVersion) return;
    const result = await createModContentSection(
      siteId,
      {
        versionPublicId: selectedVersion.publicId,
        templatePublicId: template.publicId,
        parentPublicId: "",
        defaultLocale: locale,
        displayMode,
        ordinal: currentSections.length,
        localizations: [],
        resources: [],
        reason: t("modContent.versionEditor.addTypeReason"),
      },
      token,
      signal,
    );
    if (signal.aborted) return;
    // The section has already persisted. A subsequent reload failure must not
    // keep the creation form open and invite a duplicate section.
    if (readSectionReceipt(receiptKey)?.templateId === template.publicId) rememberSection();
    setReceipt(result);
    setTypeDialogOpen(false);
    await reload();
  }

  async function createSection(template: ModContentTemplate, displayMode: "compact" | "large") {
    const signal = sectionScope.current?.signal;
    if (!selectedVersion || !signal || signal.aborted || sectionMutationInFlight.current) return;
    sectionMutationInFlight.current = true;
    setBusy(true);
    setMessage("");
    try {
      await persistSection(template, displayMode, signal);
    } catch (reason) {
      if (signal.aborted) return;
      setMessage(errorText(reason));
    } finally {
      sectionMutationInFlight.current = false;
      setBusy(false);
    }
  }

  async function createCustomSection(input: CustomSectionInput) {
    const signal = sectionScope.current?.signal;
    if (!selectedVersion || !signal || signal.aborted || sectionMutationInFlight.current) return;
    sectionMutationInFlight.current = true;
    setBusy(true);
    setMessage("");
    const previous = readSectionReceipt(receiptKey);
    let templateId = previous && JSON.stringify(previous.input) === JSON.stringify(input) ? previous.templateId : "";
    try {
      const typeNames = Object.fromEntries(
        input.localizations.filter((item) => item.name.trim()).map((item) => [item.locale, item.name.trim()]),
      );
      if (!templateId) {
        const result = await createModContentTemplate(
          siteId,
          {
            code: `custom_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`,
            defaultLocale: input.defaultLocale,
            defaultDisplayMode: input.displayMode,
            definition: {
              resourceKinds: ["import.document"],
              entryTypes: [{ code: "default", kindCodes: ["import.document"], names: typeNames, groups: [] }],
            },
            localizations: input.localizations.filter((item) => item.name.trim()),
            reason: t("modContent.versionEditor.addCustomTypeReason"),
          },
          token,
          signal,
        );
        if (signal.aborted) return;
        setReceipt(result);
        templateId = result.publicId;
        rememberSection({ templateId, input });
      }
      const availableTemplates = await loadModContentTemplates(siteId, token, signal);
      if (signal.aborted) return;
      setTemplates(availableTemplates);
      const template = availableTemplates.find((item) => item.publicId === templateId);
      if (!template) {
        setMessage(t("modContent.versionEditor.templateAwaitingPublication"));
        setTypeDialogOpen(false);
        return;
      }
      await persistSection(template, input.displayMode, signal);
    } catch (reason) {
      if (signal.aborted) return;
      setMessage(
        templateId
          ? `${t("modContent.versionEditor.customTemplateSavedRetry")} ${errorText(reason)}`
          : errorText(reason),
      );
    } finally {
      sectionMutationInFlight.current = false;
      setBusy(false);
    }
  }

  const confirmation = receipt && (
    <p role="status" className="mb-4 break-all rounded border border-[var(--accent)] p-3">
      {t(receipt.reviewStatus === "pending" ? "modContent.reviewPending" : "modContent.saved")}{" "}
      {receipt.changeRequestId}
    </p>
  );
  if (readState === "loading") return <p role="status">{t("common.loading")}</p>;
  if (readState === "error")
    return (
      <section>
        {confirmation}
        <p role="alert">
          {receipt ? t("editorFlow.refreshFailed") : t("editorFlow.loadFailed")} {loadError}
        </p>
        <button
          type="button"
          className="button-secondary focus-ring"
          onClick={() => {
            setReadState("loading");
            void reload(receipt ? undefined : initialMod);
          }}
        >
          {t("common.retry")}
        </button>
      </section>
    );
  return (
    <section className="grid min-h-[680px] min-w-0 overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel)] lg:grid-cols-[270px_minmax(0,1fr)]">
      <aside className="min-w-0 max-w-full overflow-hidden border-b border-[var(--line)] bg-[var(--panel-subtle)] p-4 lg:border-b-0 lg:border-r">
        <h2 className="font-black">{t("modContent.versionEditor.versionList")}</h2>
        <div className="mt-4 grid min-w-0 gap-2">
          {versions.map((version) => {
            const fullCompatibility = [version.minecraftVersions.join(", "), version.loaders.join(", ")]
              .filter(Boolean)
              .join(" · ");
            const summary = [
              summarizeMinecraftVersions(version.minecraftVersions, 2),
              summarizeList(version.loaders, 1),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <button
                className={`focus-ring min-w-0 max-w-full overflow-hidden rounded-lg border p-3 text-left disabled:cursor-not-allowed disabled:opacity-60 ${version.publicId === selectedVersionId && !addingVersion ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)] bg-[var(--panel)]"}`}
                disabled={importBusy || busy}
                key={version.publicId}
                title={fullCompatibility}
                type="button"
                onClick={() => selectVersion(version.publicId)}
              >
                <strong className="block min-w-0 truncate">{version.label}</strong>
                {summary && <small className="mt-1 block min-w-0 truncate text-[var(--muted)]">{summary}</small>}
                {version.status !== "active" ? (
                  <span className="mt-2 inline-block rounded bg-[var(--warning-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--warning)]">
                    {version.status}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <button
          aria-label={t("modContent.entry.addVersion")}
          className={`focus-ring mt-3 grid h-11 w-full place-items-center rounded-lg border border-dashed text-2xl font-black disabled:cursor-not-allowed disabled:opacity-60 ${addingVersion ? "border-[var(--accent)] text-[var(--accent)]" : "border-[var(--line)] text-[var(--muted)] hover:border-[var(--accent)]"}`}
          disabled={importBusy || busy}
          type="button"
          onClick={startNewVersion}
        >
          +
        </button>
      </aside>
      <div className="min-w-0 p-5 lg:p-7">
        {confirmation}
        {message ? (
          <p className="mb-5 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 text-sm font-bold">
            {message}
          </p>
        ) : null}
        {addingVersion || !selectedVersion ? (
          <VersionForm
            busy={busy}
            compatibilities={compatibilities}
            draft={versionDraft}
            editing={false}
            minecraftConfig={minecraftConfig}
            usingGlobalCompatibility={usingGlobalCompatibility}
            onCancel={
              selectedVersion
                ? () => {
                    keepVersion();
                    setAddingVersion(false);
                  }
                : undefined
            }
            onChange={setVersionDraft}
            onSave={() => void saveVersion()}
          />
        ) : (
          <>
            <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5">
              <div className="min-w-0">
                <h2 className="text-2xl font-black">{selectedVersion.label}</h2>
                <p className="mt-2 max-w-full break-words text-sm text-[var(--muted)] [overflow-wrap:anywhere]">
                  {[
                    selectedVersion.minecraftVersions.join(", "),
                    selectedVersion.loaders.join(", "),
                    selectedVersion.modVersion,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  className={workspaceModeButton(editingVersion)}
                  style={workspaceModeStyle(editingVersion)}
                  disabled={importBusy || busy}
                  type="button"
                  onClick={startVersionEdit}
                >
                  {t("modContent.versionEditor.editVersion")}
                </button>
                <button
                  className={workspaceModeButton(!editingVersion && importSource === "")}
                  style={workspaceModeStyle(!editingVersion && importSource === "")}
                  disabled={selectedVersion.status !== "active" || importBusy || busy}
                  type="button"
                  onClick={() => selectWorkspaceMode("")}
                >
                  {t("modContent.versionEditor.manualAdd")}
                </button>
                {importSources.map((source) => {
                  const active = !editingVersion && importSource === source;
                  return (
                    <button
                      key={source}
                      className={workspaceModeButton(active)}
                      style={workspaceModeStyle(active)}
                      disabled={
                        busy || selectedVersion.status !== "active" || (importBusy && activeImportSource !== source)
                      }
                      type="button"
                      aria-pressed={active}
                      onClick={() => selectWorkspaceMode(source)}
                    >
                      {importSourceLabel(source)}
                    </button>
                  );
                })}
              </div>
            </header>
            {importBusy ? (
              <p className="mt-4 rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] p-3 text-sm font-bold">
                {t("modContent.catalogImport.continuesInBackground", {
                  importer: importSourceLabel(activeImportSource),
                })}
              </p>
            ) : null}
            <div hidden={!editingVersion}>
              <VersionForm
                busy={busy || importBusy}
                compatibilities={compatibilities}
                draft={versionDraft}
                editing
                minecraftConfig={minecraftConfig}
                usingGlobalCompatibility={usingGlobalCompatibility}
                onCancel={() => {
                  keepVersion();
                  setEditingVersion(false);
                }}
                onChange={setVersionDraft}
                onSave={() => void saveVersion()}
              />
            </div>
            <div className="mt-6" hidden={editingVersion || importSource !== ""}>
              <div className="mb-4">
                <h3 className="text-lg font-black">{t("modContent.versionEditor.contentTypes")}</h3>
                <p className="mt-1 text-sm text-[var(--muted)]">{t("modContent.versionEditor.contentTypesHint")}</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {currentSections.map((section) => (
                  <ContentTypeCard
                    busy={busy}
                    key={section.publicId}
                    locale={locale}
                    section={section}
                    siteId={siteId}
                    templates={templates}
                    token={token}
                    onDelete={() => void archiveSection(section)}
                    onDisplayModeChange={(displayMode) => void changeSectionDisplayMode(section, displayMode)}
                    onTemplateSaved={async (result) => {
                      setReceipt(result);
                      await reload();
                    }}
                  />
                ))}
                <AddContentPageCard
                  disabled={selectedVersion.status !== "active" || importBusy || busy}
                  onClick={() => void openTypeDialog()}
                />
              </div>
            </div>
            {!editingVersion && importSource === "exporter" && (
              <ExporterImportPanel
                key={selectedVersion.publicId}
                blocked={busy}
                onBusyChange={updateImportBusy}
                onImported={reload}
                siteId={siteId}
                subjectId={subjectId}
                token={token}
                version={selectedVersion}
              />
            )}
            {!editingVersion && importSource && importSource !== "exporter" && (
              <EmbeddedIconImportPanel
                key={importSource + selectedVersion.publicId}
                subjectId={subjectId}
                blocked={busy}
                onBusyChange={updateImportBusy}
                onImported={reload}
                siteId={siteId}
                source={importSource === "icon" ? "iconexporter" : importSource}
                token={token}
                version={selectedVersion}
              />
            )}
          </>
        )}
      </div>
      {typeDialogOpen && selectedVersion ? (
        <AddContentTypeDialog
          receipt={sectionReceipt}
          onRestart={() => rememberSection()}
          busy={busy}
          message={message}
          locale={locale}
          templates={templates}
          onClose={() => {
            if (!busy && !sectionMutationInFlight.current) setTypeDialogOpen(false);
          }}
          onPreset={(template, displayMode) => void createSection(template, displayMode)}
          onCustom={(input) => void createCustomSection(input)}
        />
      ) : null}
    </section>
  );

  async function archiveSection(section: ModContentSection) {
    if (
      busy ||
      sectionMutationInFlight.current ||
      saveVersionInFlight.current ||
      activeImportRef.current !== null ||
      !window.confirm(
        t("editorFlow.archiveSection", {
          version: selectedVersion?.label || section.versionPublicId,
          name: localizedSectionName(section, locale, t, templates.find(item => item.publicId === section.templatePublicId)),
          count: section.subtreeCount ?? section.resourceCount,
        }),
      )
    )
      return;
    sectionMutationInFlight.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await archiveModContentSection(siteId, section.publicId, token);
      setReceipt(result);
      await reload();
    } catch (reason) {
      setMessage(errorText(reason));
    } finally {
      sectionMutationInFlight.current = false;
      setBusy(false);
    }
  }

  async function changeSectionDisplayMode(section: ModContentSection, displayMode: "compact" | "large") {
    if (
      busy ||
      sectionMutationInFlight.current ||
      saveVersionInFlight.current ||
      activeImportRef.current !== null ||
      section.templateCode === "advancement" ||
      section.displayMode === displayMode
    )
      return;
    const signal = sectionScope.current?.signal;
    sectionMutationInFlight.current = true;
    setBusy(true);
    setMessage("");
    setReceipt(undefined);
    const replace = (next: ModContentSection) => setSections(items => items.map(item =>
      item.publicId === section.publicId && item.versionPublicId === section.versionPublicId ? next : item));
    const snapshot = async () => {
      const { section: root } = await loadModContentLayoutSnapshot(
        siteId, section.publicId, { locale, limit: 1, categoryLimit: 1 }, token, signal,
      );
      if (root.publicId !== section.publicId || root.versionPublicId !== section.versionPublicId ||
          !Number.isSafeInteger(root.layoutGeneration)) throw new Error(t("common.loadFailed"));
      return root;
    };
    let confirmed = section;
    replace({ ...section, displayMode });
    try {
      confirmed = await snapshot();
      if (confirmed.displayMode === displayMode) {
        replace(confirmed);
        return;
      }
      const result = await patchModContentLayout(siteId, confirmed.publicId, {
        versionPublicId: confirmed.versionPublicId,
        rootSectionPublicId: confirmed.publicId,
        displayMode,
        reason: t("modContent.versionEditor.changeDisplayModeReason"),
        baseRevisionId: confirmed.publishedRevisionId ?? null,
        baseLayoutGeneration: confirmed.layoutGeneration,
      }, token, signal);
      if (signal?.aborted) return;
      setReceipt(result);
      if (result.reviewStatus === "approved") {
        confirmed = { ...confirmed, displayMode, publishedRevisionId: result.revisionId };
        const refreshed = await snapshot();
        // A delayed read replica must not undo an acknowledged publication.
        if (refreshed.publishedRevisionId === result.revisionId || refreshed.layoutGeneration! > confirmed.layoutGeneration!)
          confirmed = refreshed;
      }
      replace(confirmed);
    } catch (reason) {
      if (signal?.aborted) return;
      replace(confirmed);
      setMessage(errorText(reason));
      if (reason instanceof ApiError && reason.status === 409) await reload();
    } finally {
      sectionMutationInFlight.current = false;
      setBusy(false);
    }
  }
}

function workspaceModeButton(active: boolean) {
  return `button-secondary focus-ring ${active ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : ""}`;
}

function workspaceModeStyle(active: boolean): CSSProperties | undefined {
  return active
    ? { borderColor: "var(--accent)", backgroundColor: "var(--accent-soft)", color: "var(--accent)" }
    : undefined;
}

function VersionForm({
  draft,
  editing,
  busy,
  compatibilities,
  minecraftConfig,
  usingGlobalCompatibility,
  onChange,
  onSave,
  onCancel,
}: {
  draft: VersionDraft;
  editing: boolean;
  busy: boolean;
  compatibilities: BackendModCompatibility[];
  minecraftConfig: MinecraftVersionConfig;
  usingGlobalCompatibility: boolean;
  onChange: (draft: VersionDraft) => void;
  onSave: () => void;
  onCancel?: () => void;
}) {
  const { t } = useI18n();
  const loaderVersions = new Map(compatibilities.map((item) => [item.loader, new Set(item.versions)]));
  const allVersions = uniqueValues([...compatibilities.flatMap((item) => item.versions), ...draft.minecraftVersions]);
  const allLoaders = uniqueValues([...compatibilities.map((item) => item.loader), ...draft.loaders]);
  const availableVersions = new Set(
    allVersions.filter(
      (version) => !draft.loaders.length || draft.loaders.every((loader) => loaderVersions.get(loader)?.has(version)),
    ),
  );
  const availableLoaders = new Set(
    allLoaders.filter(
      (loader) =>
        !draft.minecraftVersions.length ||
        draft.minecraftVersions.every((version) => loaderVersions.get(loader)?.has(version)),
    ),
  );
  return (
    <section className="mx-auto max-w-2xl">
      <h2 className="text-2xl font-black">
        {t(editing ? "modContent.versionEditor.editVersion" : "modContent.versionEditor.newVersion")}
      </h2>
      <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("modContent.versionEditor.newVersionHint")}</p>
      <fieldset disabled={busy} className="mt-6 grid gap-5">
        {compatibilities.length ? (
          <>
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-bold">{t("modContent.minecraftVersions")}</legend>
              <MinecraftVersionPicker
                className="w-full"
                config={minecraftConfig}
                optionCodes={[...availableVersions]}
                values={draft.minecraftVersions}
                onChange={(minecraftVersions) => onChange({ ...draft, minecraftVersions })}
              />
            </fieldset>
            <ChoiceGrid
              label={t("modContent.loaders")}
              options={allLoaders}
              selected={draft.loaders}
              available={availableLoaders}
              onToggle={(loader) => onChange({ ...draft, loaders: toggleValue(draft.loaders, loader) })}
            />
            <p className="-mt-2 text-xs leading-5 text-[var(--muted)]">
              {t(
                usingGlobalCompatibility
                  ? "modContent.versionEditor.globalCompatibilityHint"
                  : "modContent.versionEditor.compatibilityHint",
              )}
            </p>
          </>
        ) : (
          <p className="rounded-lg border border-[var(--warning)] bg-[var(--warning-soft)] p-4 text-sm font-bold text-[var(--warning)]">
            {t("modContent.versionEditor.noCompatibility")}
          </p>
        )}
        <input aria-label={t("modContent.modVersion")}
          className="field"
          placeholder={t("modContent.modVersion")}
          value={draft.modVersion}
          onChange={(event) => onChange({ ...draft, modVersion: event.target.value })}
        />
        <input aria-label={t("modContent.reason")}
          className="field"
          placeholder={t("modContent.reason")}
          value={draft.reason}
          onChange={(event) => onChange({ ...draft, reason: event.target.value })}
        />
        <div className="flex gap-2">
          <button
            className="button-primary focus-ring flex-1"
            disabled={busy || !draft.minecraftVersions.length || !draft.loaders.length}
            type="button"
            onClick={onSave}
          >
            {t(editing ? "common.save" : "modContent.addVersion")}
          </button>
          {onCancel ? (
            <button className="button-secondary focus-ring" type="button" onClick={onCancel}>
              {t("common.cancel")}
            </button>
          ) : null}
        </div>
      </fieldset>
    </section>
  );
}

function ChoiceGrid({
  label,
  options,
  selected,
  available,
  onToggle,
}: {
  label: string;
  options: string[];
  selected: string[];
  available: Set<string>;
  onToggle: (value: string) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-bold">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const checked = selected.includes(option);
          const enabled = checked || available.has(option);
          return (
            <button
              aria-pressed={checked}
              className={`focus-ring rounded-lg border px-3 py-2 text-sm font-bold ${checked ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-[var(--line)] bg-[var(--panel)]"} disabled:cursor-not-allowed disabled:opacity-40`}
              disabled={!enabled}
              key={option}
              type="button"
              onClick={() => onToggle(option)}
            >
              {option}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function ContentTypeCard({
  siteId,
  section,
  templates,
  locale,
  token,
  busy,
  onDelete,
  onDisplayModeChange,
  onTemplateSaved,
}: {
  siteId: string;
  section: ModContentSection;
  templates: ModContentTemplate[];
  locale: string;
  token: string;
  busy: boolean;
  onDelete: () => void;
  onDisplayModeChange: (displayMode: "compact" | "large") => void;
  onTemplateSaved: (result: ModContentMutationResult) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const template = templates.find((item) => item.publicId === section.templatePublicId);
  const name = localizedSectionName(section, locale, t, template);
  const href = `/mods/${encodeURIComponent(siteId)}/data/sections/${encodeURIComponent(section.publicId)}`;
  const presentationLabel =
    section.templateCode === "advancement"
      ? t("modContent.versionEditor.advancementTitle")
      : t(section.displayMode === "compact" ? "modContent.compact" : "modContent.large");
  return (
    <article className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 hover:border-[var(--accent)]">
      <div className="flex items-start justify-between gap-3">
        <div>
          <Link
            className="focus-ring text-lg font-black hover:text-[var(--accent)]"
            href={href}
            rel="noopener noreferrer"
            target="_blank"
          >
            {name}
          </Link>
          <p className="mt-2 text-xs font-bold text-[var(--muted)]">{presentationLabel}</p>
        </div>
        <IconButton icon="trash" tone="danger" label={t("common.delete")} disabled={busy} onClick={onDelete} />
      </div>
      {section.templateCode !== "advancement" ? (
        <div
          className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-[var(--panel-subtle)] p-1"
          aria-label={t("modContent.versionEditor.displayMode")}
        >
          <button
            aria-pressed={section.displayMode === "compact"}
            className={`focus-ring rounded-md px-2 py-1.5 text-xs font-bold ${section.displayMode === "compact" ? "bg-[var(--panel)] text-[var(--accent)]" : "text-[var(--muted)]"}`}
            disabled={busy}
            type="button"
            onClick={() => onDisplayModeChange("compact")}
          >
            {t("modContent.compact")}
          </button>
          <button
            aria-pressed={section.displayMode === "large"}
            className={`focus-ring rounded-md px-2 py-1.5 text-xs font-bold ${section.displayMode === "large" ? "bg-[var(--panel)] text-[var(--accent)]" : "text-[var(--muted)]"}`}
            disabled={busy}
            type="button"
            onClick={() => onDisplayModeChange("large")}
          >
            {t("modContent.large")}
          </button>
        </div>
      ) : null}
      {template && !template.builtin ? (
        <div className="mt-4">
          <CustomContentTemplateSettings siteId={siteId} template={template} token={token} onSaved={onTemplateSaved} />
        </div>
      ) : null}
      <Link
        className="focus-ring mt-5 block rounded-lg border border-dashed border-[var(--line)] p-4 text-center text-sm text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
        href={href}
        rel="noopener noreferrer"
        target="_blank"
      >
        {t("modContent.versionEditor.openType", { count: section.resourceCount })}
      </Link>
    </article>
  );
}

function AddContentPageCard({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button
      className="focus-ring grid min-h-60 place-items-center rounded-xl border border-dashed border-[var(--line)] bg-[var(--panel-subtle)] p-6 text-center hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
      disabled={disabled}
      type="button"
      onClick={onClick}
    >
      <span>
        <span
          aria-hidden="true"
          className="mx-auto grid h-12 w-12 place-items-center rounded-full border border-current text-2xl font-black"
        >
          +
        </span>
        <strong className="mt-4 block text-lg">{t("modContent.versionEditor.addPage")}</strong>
        <small className="mt-2 block leading-5 text-[var(--muted)]">{t("modContent.versionEditor.addPageHint")}</small>
      </span>
    </button>
  );
}

function AddContentTypeDialog({
  templates,
  receipt,
  onRestart,
  locale,
  busy,
  message,
  onClose,
  onPreset,
  onCustom,
}: {
  receipt?: SectionReceipt;
  onRestart: () => void;
  templates: ModContentTemplate[];
  locale: Locale;
  busy: boolean;
  message: string;
  onClose: () => void;
  onPreset: (template: ModContentTemplate, mode: "compact" | "large") => void;
  onCustom: (input: {
    displayMode: "compact" | "large";
    defaultLocale: string;
    localizations: ModContentLocalization[];
  }) => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [dirty, setDirty] = useState(false);
  const [attempted, setAttempted] = useState(false);
  function dismiss() {
    if (!busy && (!dirty || window.confirm(t("common.discardChangesConfirm")))) onClose();
  }
  const resumed = templates.find((item) => item.publicId === receipt?.templateId);
  const [selected, setSelected] = useState<ModContentTemplate | undefined>(resumed);
  const [custom, setCustom] = useState(false);
  const [displayMode, setDisplayMode] = useState<"compact" | "large">(receipt?.input.displayMode ?? "compact");
  const [activeLocale, setActiveLocale] = useState<Locale>(locale);
  const [defaultLocale, setDefaultLocale] = useState(normalizeUILocale(receipt?.input.defaultLocale) ?? locale);
  const [localizations, setLocalizations] = useState<ModContentLocalization[]>(
    receipt?.input.localizations ?? [emptyLocalization(locale)],
  );
  const value = localizations.find((item) => item.locale === activeLocale) || emptyLocalization(activeLocale);
  const lockedPresentation = selected?.code === "advancement";
  const tabs = supportedLocales.map(item => ({
    ...item, complete: Boolean(localizations.find(entry => entry.locale === item.code)?.name.trim()),
  }));
  const primary = tabs.find(item => item.code === defaultLocale)!;
  const missingName = attempted && !primary.complete ? t("editorFlow.missingName", { language: primary.label }) : undefined;

  function submit() {
    if (!custom) {
      if (selected) onPreset(selected, lockedPresentation ? selected.defaultDisplayMode : displayMode);
      return;
    }
    if (!primary.complete) {
      setAttempted(true);
      setActiveLocale(defaultLocale);
      nameInput.current?.focus();
      return;
    }
    onCustom({ displayMode, defaultLocale, localizations });
  }

  function updateLocalization(change: Partial<ModContentLocalization>) {
    setDirty(true);
    const next = { ...value, ...change };
    setLocalizations((items) =>
      items.some((item) => item.locale === activeLocale)
        ? items.map((item) => (item.locale === activeLocale ? next : item))
        : [...items, next],
    );
  }

  function chooseTemplate(template: ModContentTemplate) {
    setSelected(template);
    setCustom(false);
    setDisplayMode(template.defaultDisplayMode);
  }

  return (
    <Dialog aria-labelledby={titleId} onDismiss={dismiss} className="max-w-2xl overflow-y-auto p-5">
      <fieldset disabled={busy}>
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 id={titleId} className="text-xl font-black">
              {t("modContent.versionEditor.addType")}
            </h2>
            <p className="mt-1 text-sm text-[var(--muted)]">{t("modContent.versionEditor.addTypeHint")}</p>
          </div>
          <IconButton icon="close" label={t("common.close")} onClick={dismiss} />
        </header>
        {message ? (
          <p role="alert" className="mt-4 text-sm font-bold text-[var(--red)]">
            {message}
          </p>
        ) : null}
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {templates.map((template) => (
            <button
              className={`focus-ring min-h-20 rounded-lg border p-3 text-left font-bold ${selected?.publicId === template.publicId && !custom ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)] bg-[var(--panel)]"}`}
              key={template.publicId}
              type="button"
              onClick={() => chooseTemplate(template)}
            >
              {template.builtin
                ? t(`modContent.templates.${template.code}`)
                : localizedName(template.localizations, locale) || template.code}
            </button>
          ))}
          <button
            className={`focus-ring min-h-20 rounded-lg border p-3 text-left font-bold ${custom ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)] bg-[var(--panel)]"}`}
            type="button"
            onClick={() => {
              if (receipt) onRestart();
              setCustom(true);
              setSelected(undefined);
            }}
          >
            {t(receipt ? "modContent.versionEditor.reviseCustomTemplate" : "modContent.versionEditor.customType")}
          </button>
        </div>
        {receipt && !resumed && !custom ? (
          <p className="mt-3" role="status">
            {t("modContent.versionEditor.templateAwaitingPublication")}
          </p>
        ) : null}
        {selected || custom ? (
          <div className="mt-5 grid gap-3 border-t border-[var(--line)] pt-5">
            <label className="text-sm font-bold">{t("modContent.versionEditor.displayMode")}</label>
            {lockedPresentation ? (
              <div className="rounded-lg border border-[var(--accent)] bg-[var(--accent-soft)] p-4">
                <strong>{t("modContent.versionEditor.advancementTitle")}</strong>
                <small className="mt-1 block leading-5 text-[var(--muted)]">
                  {t("modContent.versionEditor.advancementHint")}
                </small>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  className={`focus-ring rounded-lg border p-3 text-left ${displayMode === "compact" ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}
                  type="button"
                  onClick={() => setDisplayMode("compact")}
                >
                  <strong>{t("modContent.versionEditor.compactTitle")}</strong>
                  <small className="mt-1 block text-[var(--muted)]">{t("modContent.versionEditor.compactHint")}</small>
                </button>
                <button
                  className={`focus-ring rounded-lg border p-3 text-left ${displayMode === "large" ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}
                  type="button"
                  onClick={() => setDisplayMode("large")}
                >
                  <strong>{t("modContent.versionEditor.largeTitle")}</strong>
                  <small className="mt-1 block text-[var(--muted)]">{t("modContent.versionEditor.largeHint")}</small>
                </button>
              </div>
            )}
            {custom && <div className="grid min-w-0 gap-3">
              <label className="text-sm font-semibold">
                {t("modContent.versionEditor.defaultLocale")}
                <Select value={defaultLocale} name="defaultLocale" onChange={event => {
                  setDefaultLocale(event.target.value as Locale);
                  setDirty(true);
                }}>
                  {supportedLocales.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
                </Select>
              </label>
              <CompactLocaleTabs panelId={titleId + "-names"} value={activeLocale} onChange={setActiveLocale}
                defaultLocale={defaultLocale} locales={tabs.map(tab => tab.code === defaultLocale ? { ...tab, error: missingName } : tab)}>
                <div className="grid gap-3">
                  <label>{t("modContent.localizedName")}
                    <Input ref={nameInput} name="localizedName" lang={activeLocale} value={value.name}
                      aria-invalid={Boolean(missingName && activeLocale === defaultLocale)}
                      aria-describedby={missingName && activeLocale === defaultLocale ? titleId + "-error" : undefined}
                      onChange={event => updateLocalization({ name: event.target.value })} />
                  </label>
                  {missingName && activeLocale === defaultLocale &&
                    <p id={titleId + "-error"} role="alert" className="editor-error">{missingName}</p>}
                  <label>{t("modContent.localizedDescription")}
                    <Textarea name="summary" lang={activeLocale} value={value.summary}
                      onChange={event => updateLocalization({ summary: event.target.value })} />
                  </label>
                </div>
              </CompactLocaleTabs>
            </div>}
            <Button variant="primary" busy={busy} onClick={submit}>
              {t("modContent.versionEditor.confirmAdd")}
            </Button>
          </div>
        ) : null}
      </fieldset>
    </Dialog>
  );
}

function localizedName(values: ModContentLocalization[], locale: string) {
  return (
    values.find((item) => item.locale === locale)?.name ||
    values.find((item) => normalizeContentLanguage(item.locale) === "en-US")?.name ||
    values[0]?.name ||
    ""
  );
}
function uniqueValues(values: string[]) {
  return [...new Set(values.map((item) => item.trim()).filter(Boolean))];
}
function summarizeList(values: readonly string[], visibleCount: number) {
  return values.length <= visibleCount
    ? values.join(", ")
    : `${values.slice(0, visibleCount).join(", ")} +${values.length - visibleCount}`;
}
function toggleValue(values: string[], value: string) {
  return values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
}
function versionLabel(versions: string[], loaders: string[]) {
  return versions.length && loaders.length ? `${versions.join(", ")} / ${loaders.join(", ")}` : "";
}
function errorText(value: unknown) {
  return value instanceof Error ? value.message : String(value);
}
