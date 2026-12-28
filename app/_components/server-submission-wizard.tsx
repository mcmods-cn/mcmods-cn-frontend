"use client";

import { IconButton } from "./ui/icon-button";
import { PickerDialog } from "./picker-dialog";

/* eslint-disable @next/next/no-img-element */
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { createOSSUploadBatchTasks, processOSSUploadBatch, type OSSUploadBatchTask } from "../_lib/oss-upload-batch.mts";
import { invalidServerLink, maxProofTextBytes, probeChanges, serverTextBytes } from "../_lib/server-submission.mts";
import { ApiError, apiErrorMessage } from "../_lib/api-error.mts";
import type { CatalogResourceRef } from "../_lib/editor-types";
import { useOwnedFileUpload } from "./use-owned-file-upload";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes, OSSFileRecord } from "../_lib/oss-upload";
import {
  CreateServerRequest,
  loadServerSettings,
  probeServer,
  serverPrimaryTags,
  ServerDetail,
  ServerLink,
  ServerMod,
  ServerModDeclaration,
  ServerPrimaryTag,
  ServerProbeResult,
  ServerSubmissionSettings,
  submitServer,
  suggestedMinecraftVersionFromProbe,
  updateServer,
} from "../_lib/server-api";
import {
  modIdentifierFromResource,
  ModResourceSelectionField,
  unresolvedModResource,
  validModIdentifier,
} from "./editor/mod-resource-picker";
import { MinecraftLanguagePicker } from "./minecraft-language-picker";
import { MinecraftVersionPicker } from "./minecraft-version-picker";
import { ToolsPlayground } from "./tools-playground";
import { useAutoDraft } from "../_lib/use-auto-draft";
import { DraftAutosaveStatus } from "./draft-autosave-status";

type Props = {
  token: string;
  initialServer?: ServerDetail;
  presentation?: "dialog" | "page";
  onClose: () => void;
  onSubmitted: (id: string, published: boolean) => void;
};

type Draft = Omit<CreateServerRequest, "address" | "declaredMods" | "proofFileIds">;

const maxBodyBytes = 100_000;
type ProofTask = OSSUploadBatchTask<File, OSSFileRecord>;
type Issue = { field: string; message: string };

const emptyDraft: Draft = {
  name: "",
  shortDescription: "",
  bodyMarkdown: "",
  minecraftVersions: [],
  dedicatedClient: false,
  languages: ["zh-CN"],
  primaryTag: "survival",
  hasWhitelist: false,
  onlineMode: true,
  links: [],
  proofText: "",
};

export function ServerSubmissionWizard({
  token,
  initialServer,
  presentation = "dialog",
  onClose,
  onSubmitted,
}: Props) {
  const { t } = useI18n();
  const editing = Boolean(initialServer);
  const [requestedStep, setStep] = useState(editing ? 2 : 1);
  const [address, setAddress] = useState(initialServer?.address ?? "");
  const [probe, setProbe] = useState<ServerProbeResult | null>(null);
  const [settings, setSettings] = useState<ServerSubmissionSettings | null>(null);
  const [settingsError, setSettingsError] = useState<unknown>(null);
  const [settingsAttempt, setSettingsAttempt] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => initialServer ? draftFromServer(initialServer) : emptyDraft);
  const [selectedMods, setSelectedMods] = useState<CatalogResourceRef[]>(
    () => {
      const catalog = new Map(initialServer?.mods.map(mod => [mod.id.toLowerCase(), mod]));
      return (initialServer?.declaredMods ?? []).map(mod => {
        const known = catalog.get(mod.id.toLowerCase());
        return known ? serverModResource(known) : unresolvedModResource(mod.id);
      });
    },
  );
  const [manual, setManual] = useState({ name: false, versions: false });
  const [changes, setChanges] = useState<ReturnType<typeof probeChanges>>();
  const [declaredVersions, setDeclaredVersions] = useState<ServerModDeclaration[]>(initialServer?.declaredMods ?? []);
  const [baseProfileVersion, setBaseline] = useState(initialServer?.profileVersion);
  const [conflict, setConflict] = useState<{ profileVersion: number; current: unknown }>();
  const [tasks, setTasks] = useState<ProofTask[]>([]);
  const [progress, setProgress] = useState<{ key: string; percent: number }>();
  const [issue, setIssue] = useState<Issue>();
  const formRef = useRef<HTMLElement>(null);
  const [proofFiles, setProofFiles] = useState<OSSFileRecord[]>([]);
  const [operationBusy, setOperationBusy] = useState(false);
  const [editorBusy, setEditorBusy] = useState(false);
  const ownedFiles = useOwnedFileUpload(token);
  const operationInFlight = useRef(false);
  const editorInFlight = useRef(false);
  const mounted = useRef(false);
  const busy = operationBusy || editorBusy;
  const [message, setMessage] = useState("");
  const proofFileRef = useRef<HTMLInputElement | null>(null);
  const reviewRequired = !editing && settings?.reviewRequired === true;
  const step = editing || (requestedStep === 3 && settings?.reviewRequired === false) ? 2 : requestedStep;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const autoDraft = useAutoDraft({
    token,
    draftKey: `server:${initialServer?.id || "new"}`,
    projectKey: `server:${initialServer?.id || "new"}`,
    kind: "server",
    title: draft.name.trim() || address.trim() || t(editing ? "servers.wizard.editTitle" : "servers.wizard.title"),
    editUrl: initialServer ? `/servers/${initialServer.id}` : "/servers/new",
    enabled: true,
    value: { step, address, probe, draft, selectedMods, proofFiles, manual, declaredVersions, baseProfileVersion },
    onRestore: (restored) => {
      setManual(restored.manual ?? { name: true, versions: true });
      setBaseline(restored.baseProfileVersion ?? initialServer?.profileVersion);
      setDeclaredVersions(restored.declaredVersions ?? []);
      setTasks([]);
      setStep(restored.step);
      setAddress(restored.address);
      setProbe(restored.probe);
      setDraft(restored.draft);
      setSelectedMods(restored.selectedMods);
      setProofFiles(restored.proofFiles);
    },
  });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    loadServerSettings(token, signal)
      .then((next) => { if (!signal.aborted) setSettings(next); })
      .catch((error: unknown) => { if (!signal.aborted) setSettingsError(error); });
    return () => controller.abort();
  }, [settingsAttempt, token]);

  const proofTotal = useMemo(
    () => proofFiles.reduce((sum, file) => sum + Math.max(file.sizeBytes, file.sourceSizeBytes ?? 0), 0)
      + tasks.reduce((sum, task) => sum + task.file.size, 0),
    [proofFiles, tasks],
  );

  useEffect(() => {
    if (!issue || busy) return;
    const field = formRef.current?.querySelector<HTMLElement>(`[data-server-field="${issue.field}"]`);
    const target = field?.matches("input,textarea,button") ? field : field?.querySelector<HTMLElement>("textarea,input:not([type=hidden]),button,[contenteditable=true]");
    const description = target?.getAttribute("aria-describedby");
    target?.setAttribute("aria-invalid", "true");
    target?.setAttribute("aria-describedby", [description, "server-field-error"].filter(Boolean).join(" "));
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
    return () => {
      target?.removeAttribute("aria-invalid");
      if (description) target?.setAttribute("aria-describedby", description);
      else target?.removeAttribute("aria-describedby");
    };
  }, [issue, busy, step]);

  function inlineError(field: string) {
    return issue?.field === field ? <span className="col-span-full block text-sm font-bold text-[var(--red)]" id="server-field-error">{issue.message}</span> : null;
  }

  const detected = probe?.mods ?? initialServer?.detectedMods ?? [];
  const proofBytes = serverTextBytes(draft.proofText);
  function mergeDetections() {
    const current = new Set(selectedMods.map(modIdentifierFromResource));
    const extras = detected.filter(mod => validModIdentifier(mod.id) && !current.has(mod.id.toLowerCase()));
    setSelectedMods([...selectedMods, ...extras.map(mod => unresolvedModResource(mod.id))]);
    setDeclaredVersions([...declaredVersions.filter(mod => current.has(mod.id.toLowerCase())), ...extras.map(({ id, version }) => ({ id, version }))]);
    autoDraft.markEdited();
  }

  function close() {
    if (!operationInFlight.current && !editorInFlight.current) onClose();
  }

  async function runProbe() {
    if (!settings || operationInFlight.current || editorInFlight.current || !address.trim()) return;
    operationInFlight.current = true;
    setOperationBusy(true);
    setMessage("");
    try {
      const result = await probeServer(address.trim(), token);
      if (!mounted.current) return;
      const changed = !!probe && (result.normalizedAddress || result.address).toLowerCase() !== (probe.normalizedAddress || probe.address).toLowerCase();
      if (changed && !window.confirm(t("interaction.probeReset"))) return;
      setChanges(probe && !changed ? probeChanges(probe.mods, result.mods) : undefined);
      if (changed) {
        setSelectedMods([]);
        setDeclaredVersions([]);
        setProofFiles([]);
        setTasks([]);
        setManual({ name: false, versions: false });
        setMessage(t("interaction.newAddress"));
      }
      setProbe(result);
      setIssue(undefined);
      const version = suggestedMinecraftVersionFromProbe(result);
      setDraft(current => ({
        ...(changed ? emptyDraft : current),
        name: !changed && manual.name ? current.name : Array.from(result.motd).slice(0, settings.nameMaxLength).join(""),
        minecraftVersions: !changed && manual.versions ? current.minecraftVersions : version ? [version] : [],
      }));
      setStep(2);
    } catch (error) {
      setIssue({ field: "address", message: apiErrorMessage(error, t, t("servers.wizard.probeFailed")) });
    } finally {
      operationInFlight.current = false;
      setOperationBusy(false);
    }
  }

  function addLink() {
    setDraft((current) => ({
      ...current,
      links: [...current.links, { kind: "website", label: "", url: "" }],
    }));
  }

  function updateLink(index: number, link: ServerLink) {
    setDraft((current) => ({
      ...current,
      links: current.links.map((item, itemIndex) => itemIndex === index ? link : item),
    }));
  }

  function removeLink(index: number) {
    setDraft((current) => ({
      ...current,
      links: current.links.filter((_, itemIndex) => itemIndex !== index),
    }));
  }

  async function uploadProofFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!settings || !files.length || operationInFlight.current || editorInFlight.current) return;
    if (proofFiles.length + tasks.length + files.length > settings.maxProofFiles) {
      setIssue({ field: "proofFileIds", message: t("servers.wizard.proofCountError", { count: settings.maxProofFiles }) });
      return;
    }
    if (proofTotal + files.reduce((sum, file) => sum + file.size, 0) > settings.maxProofTotalBytes) {
      setIssue({ field: "proofFileIds", message: t("servers.wizard.proofSizeError", { size: formatBytes(settings.maxProofTotalBytes) }) });
      return;
    }
    const added = createOSSUploadBatchTasks<File, OSSFileRecord>(files, {
      capacity: files.length, capacityError: t("servers.wizard.proofCountError", { count: settings.maxProofFiles }),
      identity: () => crypto.randomUUID(), validate: () => "",
    });
    await processProof([...tasks, ...added]);
  }

  async function processProof(queue: ProofTask[], retryKey?: string) {
    if (operationInFlight.current || editorInFlight.current) return;
    operationInFlight.current = true;
    setOperationBusy(true);
    setIssue(undefined);
    setMessage("");
    try {
      await processOSSUploadBatch<File, OSSFileRecord>(queue, {
        signal: ownedFiles.signal(),
        shouldProcess: task => retryKey ? task.key === retryKey : task.stage === "pending",
        upload: (file, task) => {
          setProgress({ key: task.key, percent: 0 });
          return ownedFiles.upload(file, "server-proof", (loaded, total) => {
            if (mounted.current) setProgress({ key: task.key, percent: Math.round(100 * loaded / Math.max(total, 1)) });
          });
        },
        onChange: next => { if (mounted.current) setTasks(next.filter(task => task.stage !== "uploaded")); },
        onUploaded: (_, uploaded) => {
          if (mounted.current) setProofFiles(current => current.some(file => file.id === uploaded.id) ? current : [...current, uploaded]);
        },
      });
    } catch (error) {
      if (mounted.current) setMessage(apiErrorMessage(error, t, t("servers.wizard.uploadFailed")));
    } finally {
      operationInFlight.current = false;
      if (mounted.current) setOperationBusy(false);
    }
  }

  function validateStepTwo(): Issue | undefined {
    if (!settings || !draft.name.trim()) return { field: "name", message: t("servers.wizard.nameRequired") };
    if (Array.from(draft.name.trim()).length > settings.nameMaxLength) return { field: "name", message: t("servers.wizard.nameTooLong", { count: settings.nameMaxLength }) };
    if (Array.from(draft.shortDescription.trim()).length > settings.summaryMaxLength) return { field: "summary", message: t("servers.wizard.summaryTooLong", { count: settings.summaryMaxLength }) };
    if (!draft.minecraftVersions.length || draft.minecraftVersions.length > 32) return { field: "versions", message: t(draft.minecraftVersions.length ? "interaction.serverVersions" : "servers.wizard.versionRequired") };
    if (!draft.languages.length || draft.languages.length > 16) return { field: "languages", message: t(draft.languages.length ? "interaction.serverLanguages" : "servers.wizard.languageRequired") };
    const invalid = invalidServerLink(draft.links);
    if (invalid) return { field: invalid.field, message: t(invalid.key) };
    if (selectedMods.length > 4096 || selectedMods.some(mod => !validModIdentifier(modIdentifierFromResource(mod)))) return { field: "mods", message: t("interaction.serverMods") };
    if (serverTextBytes(draft.bodyMarkdown) > maxBodyBytes) return { field: "body", message: t("servers.wizard.bodyTooLarge", { count: maxBodyBytes }) };
  }

  function goToProof() {
    if (operationInFlight.current || editorInFlight.current) return;
    const error = validateStepTwo();
    setIssue(error);
    if (error) return;
    setMessage("");
    setStep(3);
  }

  async function submit() {
    if (!autoDraft.canSubmit || !settings || operationInFlight.current || editorInFlight.current || (!editing && !probe)) return;
    const validationError = validateStepTwo();
    setIssue(validationError);
    if (validationError) { setStep(2); return; }
    if (reviewRequired && proofBytes > maxProofTextBytes) {
      setIssue({ field: "proofText", message: t("servers.wizard.proofTooLarge", { count: maxProofTextBytes }) });
      return;
    }
    if (reviewRequired && (!draft.proofText.trim() || !proofFiles.length || tasks.length)) {
      setIssue({ field: !draft.proofText.trim() ? "proofText" : "proofFileIds", message: t(tasks.length ? "interaction.proofPending" : "servers.wizard.proofRequired") });
      return;
    }
    if (conflict) return;
    operationInFlight.current = true;
    setOperationBusy(true);
    setMessage("");
    try {
      const declaredMods = serverModsFromResources(selectedMods, declaredVersions);
      const metadata = {
        name: draft.name.trim(),
        shortDescription: draft.shortDescription.trim(),
        bodyMarkdown: draft.bodyMarkdown.trim(),
        minecraftVersions: draft.minecraftVersions,
        dedicatedClient: draft.dedicatedClient,
        languages: draft.languages,
        primaryTag: draft.primaryTag,
        hasWhitelist: draft.hasWhitelist,
        onlineMode: draft.onlineMode,
        links: draft.links.map((link) => ({ ...link, label: link.label.trim(), url: link.url.trim() })),
        declaredMods,
      };
      const result = initialServer
        ? await updateServer(initialServer.id, { ...metadata, baseProfileVersion: baseProfileVersion! }, token).then(() => ({
          id: initialServer.id,
          published: initialServer.reviewStatus === "approved",
        }))
        : await submitServer({
          address: address.trim(),
          ...metadata,
          proofText: reviewRequired ? draft.proofText.trim() : "",
          proofFileIds: reviewRequired ? proofFiles.map((file) => file.id) : [],
        }, token);
      if (!mounted.current) return;
      await autoDraft.completeDraft({
        projectKey: `server:${result.id}`,
        projectTitle: draft.name.trim(),
        targetUrl: `/servers/${result.id}`,
        reviewTargetType: "server",
        reviewTargetPublicId: result.id,
      }).catch(() => { if (mounted.current) window.alert(t("drafts.completionFailed")); });
      if (mounted.current) onSubmitted(result.id, result.published);
    } catch (error) {
      const details = error instanceof ApiError ? error.details as { profileVersion?: number; current?: unknown; field?: string } | undefined : undefined;
      if (error instanceof ApiError && error.code === "SERVER_PROFILE_CHANGED" && details?.profileVersion) {
        setConflict({ profileVersion: details.profileVersion, current: details.current });
      }
      if (error instanceof ApiError && error.code === "INVALID_SERVER_PROOF") {
        setIssue({ field: details?.field === "proofText" ? "proofText" : "proofFileIds", message: error.message });
        return;
      }
      setMessage(error instanceof Error ? error.message : t(editing ? "servers.wizard.updateFailed" : "servers.wizard.submitFailed"));
    } finally {
      operationInFlight.current = false;
      setOperationBusy(false);
    }
  }

  const Heading = presentation === "page" ? "h1" : "h2";
  const form = (
    <section
      ref={formRef}
      onInput={() => { autoDraft.markEdited(); setIssue(undefined); }}
      aria-labelledby="server-submission-title"
      className={`surface flex w-full max-w-5xl flex-col rounded-xl ${presentation === "dialog" ? "max-h-[96dvh]" : ""}`}
      role="region"
      onMouseDown={(event) => event.stopPropagation()}
    >
        <header className="border-b border-[var(--line)] px-4 py-4 sm:px-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Heading className="text-xl font-semibold" id="server-submission-title">{t(editing ? "servers.wizard.editTitle" : "servers.wizard.title")}</Heading>
              {settings ? <p className="mt-1 text-sm text-[var(--muted)]">{t(editing ? "servers.wizard.editHint" : `servers.wizard.step${step}Hint`)}</p> : null}
              <DraftAutosaveStatus delay={autoDraft.delay} retry={autoDraft.retry} error={autoDraft.error} savedAt={autoDraft.savedAt} status={autoDraft.status} restoreChoice={autoDraft.restoreChoice} />
              {autoDraft.recovery === "failed" && <button type="button" className="button-secondary focus-ring" onClick={autoDraft.continuePublished}>
                {t("editorFlow.continuePublished")}
              </button>}
            </div>
            <IconButton icon="close" disabled={busy} onClick={close} label={t(presentation === "page" ? "common.cancel" : "common.close")} />
          </div>
          {settings && !editing ? <ol className={`mt-4 grid gap-2 ${reviewRequired ? "grid-cols-3" : "grid-cols-2"}`} aria-label={t("servers.wizard.progress")}>
            {(reviewRequired ? [1, 2, 3] : [1, 2]).map((value) => (
              <li key={value} className={`rounded-md px-3 py-2 text-center text-xs font-semibold sm:text-sm ${step === value ? "bg-[var(--accent)] text-[var(--on-accent)]" : step > value ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--panel-subtle)] text-[var(--muted)]"}`}>
                {t(`servers.wizard.step${value}`)}
              </li>
            ))}
          </ol> : null}
        </header>

        {conflict && <section className="max-h-48 overflow-auto p-3" role="alert">
          <strong>{t("interaction.remote")}</strong>
          <pre className="whitespace-pre-wrap break-all text-xs">{JSON.stringify(conflict.current, null, 2)}</pre>
          <button className="button-secondary focus-ring" type="button" onClick={() => { setBaseline(conflict.profileVersion); setConflict(undefined); setMessage(""); }}>{t("interaction.confirmProfile")}</button>
        </section>}
        {settings ? <fieldset className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6" disabled={busy}>
          {step === 1 ? (
            <div className="mx-auto max-w-2xl">
              <label className="text-sm font-semibold" htmlFor="server-address">{t("servers.wizard.address")}</label>
              <p className="mt-1 text-sm leading-6 text-[var(--muted)]">{t("servers.wizard.addressHint")}</p>
              <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                <input
                  autoFocus
                  className="field flex-1"
                  id="server-address" data-server-field="address"
                  placeholder="play.example.net:25565"
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") void runProbe(); }}
                />
                <button className="button-primary focus-ring" disabled={busy || !address.trim()} type="button" onClick={() => void runProbe()}>
                  {busy ? t("servers.wizard.connecting") : t("servers.wizard.connect")}
                </button>
              </div>
              {inlineError("address")}
            </div>
          ) : null}

          {step === 2 && (probe || initialServer) ? (
            <div className="grid gap-6">
              {probe ? <ProbeSummary probe={probe} /> : null}
              <div className="grid gap-5 lg:grid-cols-2">
                <Field label={t("servers.wizard.name")}>
                  <input data-server-field="name" aria-label={t("servers.wizard.name")} className="field w-full" value={draft.name} onChange={(event) => { setManual({ ...manual, name: true }); setDraft({ ...draft, name: event.target.value }); }} />
                  {inlineError("name")}
                </Field>
                <Field label={t("servers.wizard.primaryTag")}>
                  <select className="field w-full" value={draft.primaryTag} onChange={(event) => setDraft({ ...draft, primaryTag: event.target.value as ServerPrimaryTag })}>
                    {serverPrimaryTags.map((tag) => <option key={tag} value={tag}>{t(`servers.tags.${tag}`)}</option>)}
                  </select>
                </Field>
                <Field className="lg:col-span-2" label={t("servers.wizard.summary")}>
                  <textarea data-server-field="summary" aria-label={t("servers.wizard.summary")} className="field min-h-24 w-full resize-y" value={draft.shortDescription} onChange={(event) => setDraft({ ...draft, shortDescription: event.target.value })} />
                  {inlineError("summary")}
                  <p className="mt-1 text-right text-xs text-[var(--muted)]">{Array.from(draft.shortDescription).length}/{settings.summaryMaxLength}</p>
                </Field>
                <Field label={t("servers.wizard.versions")}>
                  <div data-server-field="versions"><MinecraftVersionPicker className="w-full" values={draft.minecraftVersions} onChange={(minecraftVersions) => { setManual({ ...manual, versions: true }); setDraft({ ...draft, minecraftVersions }); }} /></div>
                  {inlineError("versions")}
                </Field>
                <Field label={t("servers.wizard.languages")}>
                  <div data-server-field="languages"><MinecraftLanguagePicker
                    maxSelections={16}
                    title={t("servers.wizard.selectLanguages")}
                    values={draft.languages}
                    onChange={(languages) => setDraft({ ...draft, languages })}
                  /></div>
                  {inlineError("languages")}
                </Field>
              </div>

              <fieldset>
                <legend className="text-sm font-semibold">{t("servers.wizard.accessRules")}</legend>
                <div className="mt-2 grid gap-3 sm:grid-cols-3">
                  <BooleanCard checked={draft.dedicatedClient} label={t("servers.wizard.dedicatedClient")} onChange={(dedicatedClient) => setDraft({ ...draft, dedicatedClient })} />
                  <BooleanCard checked={draft.hasWhitelist} label={t("servers.wizard.whitelist")} onChange={(hasWhitelist) => setDraft({ ...draft, hasWhitelist })} />
                  <BooleanCard checked={draft.onlineMode} label={t("servers.wizard.onlineMode")} onChange={(onlineMode) => setDraft({ ...draft, onlineMode })} />
                </div>
              </fieldset>

              <section>
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold">{t("servers.wizard.links")}</h3>
                    <p className="mt-1 text-xs text-[var(--muted)]">{t("servers.wizard.linksHint")}</p>
                  </div>
                  <button className="button-secondary focus-ring" type="button" disabled={draft.links.length >= 12} onClick={addLink}>+ {t("common.add")}</button>
                </div>
                <div className="mt-3 grid gap-3">
                  {draft.links.map((link, index) => (
                    <div key={index} className="grid gap-2 rounded-lg border border-[var(--line)] p-3 sm:grid-cols-[150px_180px_minmax(0,1fr)_auto]">
                      <select aria-label={t("creators.linkType") + " " + (index + 1)} className="field" value={link.kind} onChange={(event) => updateLink(index, { ...link, kind: event.target.value as ServerLink["kind"] })}>
                        {["website", "forum", "discord", "qq", "bilibili", "other"].map((kind) => <option key={kind} value={kind}>{t(`servers.linkKinds.${kind}`)}</option>)}
                      </select>
                      <input data-server-field={"label-" + index} aria-label={t("servers.wizard.linkLabel") + " " + (index + 1)} className="field" placeholder={t("servers.wizard.linkLabel") + "…"} value={link.label} onChange={(event) => updateLink(index, { ...link, label: event.target.value })} />
                      <input data-server-field={"url-" + index} type="url" name="linkUrl" autoComplete="off" spellCheck={false} aria-label={"URL " + (index + 1)} className="field" placeholder="https://…" value={link.url} onChange={(event) => updateLink(index, { ...link, url: event.target.value })} />
                      <button className="button-secondary focus-ring text-[var(--danger)]" type="button" onClick={() => removeLink(index)}>{t("common.delete")}</button>
                      {inlineError("label-" + index)}{inlineError("url-" + index)}
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h3 className="text-sm font-semibold">{t("servers.wizard.mods")}</h3>
                <p className="mt-1 text-xs leading-5 text-[var(--muted)]">{probe?.detectionDiagnostic || t("servers.wizard.modsHint")}</p>
                {changes && <p role="status" className="mt-2 break-all text-sm">{t("interaction.probeDiff", {
                  added: changes.added.map(item => item.id).join(", ") || "—",
                  removed: changes.removed.map(item => item.id).join(", ") || "—",
                })}</p>}
                {detected.length > 0 && <details className="my-2">
                  <summary className="focus-ring cursor-pointer py-2">{t("interaction.probeMods")} ({detected.length})</summary>
                  <p className="max-h-40 overflow-auto break-all text-sm">{detected.map(mod => [mod.id, mod.version].filter(Boolean).join("@")).join(", ")}</p>
                  <button type="button" className="button-secondary focus-ring" onClick={mergeDetections}>{t("interaction.useDetected")}</button>
                </details>}
                <div className="mt-3" data-server-field="mods">
                  <h4 className="font-bold">{t("interaction.declarations")}</h4>
                  {inlineError("mods")}
                  <ModResourceSelectionField
                    allowUnresolved
                    buttonLabel={t("servers.wizard.selectMods")}
                    emptyLabel={t("servers.wizard.noSelectedMods")}
                    token={token}
                    value={selectedMods}
                    onChange={setSelectedMods}
                  />
                </div>
              </section>

              <section>
                <h3 id="server-submission-wizard-heading" className="mb-2">{t("servers.wizard.body")}</h3>
                <div data-server-field="body">{inlineError("body")}<ToolsPlayground
                  embedded
                  documentId={`server:${initialServer?.id || "draft"}:body`}
                  labelledBy="server-submission-wizard-heading"
                  uploadSource="server-content"
                  value={draft.bodyMarkdown}
                  onBusyChange={(value) => { editorInFlight.current = value; setEditorBusy(value); }}
                  onChange={(bodyMarkdown) => setDraft((current) => ({ ...current, bodyMarkdown }))}
                /></div>
              </section>
            </div>
          ) : null}

          {step === 3 && reviewRequired ? (
            <div className="mx-auto grid max-w-3xl gap-6">
              <div className="rounded-lg border border-[var(--warning)] bg-[var(--warning-soft)] p-4 text-sm leading-6">
                {t("servers.wizard.proofHint", { count: settings.maxProofFiles, size: formatBytes(settings.maxProofTotalBytes) })}
              </div>
              <Field label={t("servers.wizard.proofText")}>
                <textarea className="field min-h-36 w-full resize-y" data-server-field="proofText" aria-label={t("servers.wizard.proofText")} value={draft.proofText} onChange={(event) => setDraft({ ...draft, proofText: event.target.value })} />
                <span className={proofBytes > maxProofTextBytes ? "text-[var(--red)]" : "text-sm"}>{proofBytes}/{maxProofTextBytes} UTF-8 B</span>{inlineError("proofText")}
              </Field>
              <section>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold">{t("servers.wizard.proofFiles")}</h3>
                    <p className="mt-1 text-xs text-[var(--muted)]">{proofFiles.length}/{settings.maxProofFiles} · {formatBytes(proofTotal)}/{formatBytes(settings.maxProofTotalBytes)}</p>
                  </div>
                  <input aria-label={t("servers.wizard.proofFiles")} ref={proofFileRef} className="hidden" multiple type="file" onChange={(event) => void uploadProofFiles(event)} />
                  <button className="button-secondary focus-ring" data-server-field="proofFileIds" disabled={busy} type="button" onClick={() => proofFileRef.current?.click()}>{t("servers.wizard.uploadProof")}</button>
                </div>
                <ul className="mt-3 grid gap-2">
                  {tasks.map(task => <li key={task.key} className="flex flex-wrap items-center gap-2 break-all" aria-live="polite">
                    <span>{task.name} · {task.error || t(task.stage === "uploading" ? "common.loading" : "interaction.queue", { count: 1 })}</span>
                    {task.stage === "uploading" && progress?.key === task.key && <progress aria-label={task.name} max={100} value={progress.percent}>{progress.percent}%</progress>}
                    {task.stage === "failed" && <>
                      <button type="button" className="button-secondary focus-ring" onClick={() => void processProof(tasks, task.key)}>{t("common.retry")}</button>
                      <button type="button" className="button-secondary focus-ring" onClick={() => setTasks(tasks.filter(item => item.key !== task.key))}>{t("common.delete")}</button>
                    </>}
                  </li>)}
                  {proofFiles.map((file) => (
                    <li key={file.id} className="flex items-center justify-between gap-3 rounded-md border border-[var(--line)] p-3">
                      <span className="min-w-0 truncate text-sm font-bold">{file.originalName}</span>
                      <span className="flex shrink-0 items-center gap-3 text-xs text-[var(--muted)]">
                        {formatBytes(Math.max(file.sizeBytes, file.sourceSizeBytes ?? 0))}
                        <button className="font-bold text-[var(--danger)]" type="button" onClick={() => setProofFiles((current) => current.filter((item) => item.id !== file.id))}>{t("common.delete")}</button>
                      </span>
                    </li>
                  ))}
                </ul>{inlineError("proofFileIds")}
              </section>
            </div>
          ) : null}

        </fieldset> : <div className="p-4 sm:p-6">
          {settingsError ? <div className="flex flex-wrap items-center gap-3" role="alert">
            <p className="text-sm font-bold text-[var(--danger)]">{apiErrorMessage(settingsError, t, t("common.loadFailed"))}</p>
            <button className="button-secondary focus-ring" type="button" onClick={() => {
              setSettingsError(null);
              setSettingsAttempt((value) => value + 1);
            }}>{t("common.retry")}</button>
          </div> : <p className="text-sm text-[var(--muted)]" role="status">{t("common.loading")}</p>}
        </div>}

        {settings ? <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] px-4 py-4 sm:px-6">
          {(message || issue) && <p className="max-h-16 w-full overflow-auto text-sm font-bold text-[var(--red)]" role="alert">{issue ? t("interaction.checkField") : message}</p>}
          <button className="button-secondary focus-ring" disabled={busy || step === 1 || editing} type="button" onClick={() => { setIssue(undefined); setMessage(""); setStep((current) => Math.max(1, current - 1)); }}>{t("common.previous")}</button>
          {step === 2 && !editing && reviewRequired ? <button className="button-primary focus-ring" disabled={busy} type="button" onClick={goToProof}>{t("common.next")}</button> : null}
          {step === 2 && !editing && !reviewRequired ? <button className="button-primary focus-ring" disabled={busy || !autoDraft.canSubmit} type="button" onClick={() => void submit()}>{busy ? t("servers.wizard.submitting") : t("common.submit")}</button> : null}
          {step === 2 && editing ? <button className="button-primary focus-ring" disabled={busy || !autoDraft.canSubmit} type="button" onClick={() => void submit()}>{busy ? t("servers.wizard.saving") : t("servers.wizard.save")}</button> : null}
          {step === 3 ? <button className="button-primary focus-ring" disabled={busy || !autoDraft.canSubmit} type="button" onClick={() => void submit()}>{busy ? t("servers.wizard.submitting") : t("servers.wizard.submit")}</button> : null}
          {step === 1 ? <span /> : null}
        </footer> : null}
    </section>
  );

  if (presentation === "page") {
    return (
      <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)] sm:px-6 lg:px-8">
        <div className="mx-auto max-w-5xl">{form}</div>
      </main>
    );
  }

  return (
    <PickerDialog aria-labelledby="server-submission-title" className="bg-black/55 p-2 sm:p-5" onDismiss={close}>
      {form}
    </PickerDialog>
  );
}

function ProbeSummary({ probe }: { probe: ServerProbeResult }) {
  const { t } = useI18n();
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-lg border border-[var(--success)] bg-[var(--success-soft)] p-4">
      <ServerIcon icon={probe.iconDataUri} name={probe.motd || probe.address} />
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold">{t("servers.wizard.connected")}</h3>
        <p className="mt-1 truncate text-sm text-[var(--muted)]">{probe.motd || probe.address}</p>
      </div>
      <div className="grid grid-cols-3 gap-4 text-center text-sm">
        <span><strong className="block">{probe.latencyMs} ms</strong>{t("servers.latency")}</span>
        {probe.discoveryPartial && <span role="status">{t("servers.detail.modListInferred")}</span>}
        <span><strong className="block">{probe.playersKnown ? `${probe.playersOnline}/${probe.playersMax}` : t("interaction.unknownPlayers")}</strong>{t("servers.players")}</span>
        <span><strong className="block">{probe.detectedMinecraftVersion || probe.minecraftVersion || "?"}</strong>{t("servers.version")}</span>
      </div>
    </section>
  );
}

function ServerIcon({ icon, name }: { icon?: string; name: string }) {
  return icon
    ? <img alt="" className="h-14 w-14 rounded-md border border-[var(--line)] object-cover [image-rendering:pixelated]" height={56} src={icon} width={56} />
    : <span aria-label={name} className="grid h-14 w-14 place-items-center rounded-md bg-[var(--panel-subtle)] text-2xl font-semibold text-[var(--muted)]">?</span>;
}

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return <label className={className}><span className="mb-2 block text-sm font-semibold">{label}</span>{children}</label>;
}

function BooleanCard({ checked, label, onChange }: { checked: boolean; label: string; onChange: (value: boolean) => void }) {
  return (
    <label className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 font-bold ${checked ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}>
      <input checked={checked} className="h-4 w-4 accent-[var(--accent)]" type="checkbox" onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

function serverModsFromResources(resources: readonly CatalogResourceRef[], declared: readonly ServerModDeclaration[]) {
  const result = new Map<string, ServerModDeclaration>();
  const versions = new Map(declared.map((mod) => [mod.id.toLowerCase(), mod]));
  for (const resource of resources) {
    const id = modIdentifierFromResource(resource);
    if (!validModIdentifier(id) || result.has(id)) continue;
    const declaration = versions.get(id);
    result.set(id, { id, ...(declaration?.version ? { version: declaration.version } : {}) });
  }
  return [...result.values()];
}

function serverModResource(mod: ServerMod): CatalogResourceRef {
  if (!mod.resolved) return unresolvedModResource(mod.id);
  return {
    publicId: mod.modPublicId || `server-mod:${mod.id.toLowerCase()}`,
    id: mod.id,
    registry: "mods",
    kind: "mod",
    names: {},
    resolvedName: mod.modName || mod.id,
    iconUrl: mod.iconUrl,
    source: { publicId: mod.modPublicId, siteId: mod.modSlug, name: mod.modName },
  };
}

function draftFromServer(server: ServerDetail): Draft {
  return {
    name: server.name,
    shortDescription: server.shortDescription,
    bodyMarkdown: server.bodyMarkdown,
    minecraftVersions: server.minecraftVersions,
    dedicatedClient: server.dedicatedClient,
    languages: server.languages,
    primaryTag: server.primaryTag,
    hasWhitelist: server.hasWhitelist,
    onlineMode: server.onlineMode,
    links: server.links,
    proofText: "",
  };
}
