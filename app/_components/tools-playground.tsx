"use client";

import { useDraftWarning } from "./use-draft-warning";
import { FullscreenDialog } from "./ui/dialog";
import { IconButton } from "./ui/icon-button";
import type { IconName } from "./ui/icon";
import { Button, Select } from "./ui/controls";
import { createPortal } from "react-dom";
import { useId, memo, useMemo, ChangeEvent, ClipboardEvent, DragEvent, FormEvent, RefObject, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import Image from "next/image";
import { PickerDialog, dialogBody, dialogFooter } from "./picker-dialog";
import { useToolPreview } from "./use-tool-preview";
import { ApiError, apiRequest } from "../_lib/api";
import { readBrowserStorage, writeBrowserStorage } from "../_lib/browser-storage.mts";
import { useAuthSnapshot } from "../_lib/auth";
import { DRAWIO_ORIGIN, parseDrawioMessage, type DrawioEditorMessage } from "../_lib/drawio";
import { type Locale, useI18n } from "../_lib/i18n-provider";
import {
  applyMarkdownDraftSaveResult,
  createMarkdownDraftSaveCoordinator,
  issueMarkdownDraftSave,
  parseMarkdownDraftConflict,
  rebaseMarkdownDraftSaveCoordinator,
  type MarkdownDraftConflict,
} from "../_lib/markdown-draft-save.mts";
import { createMarkdownEditorSession, editMarkdownEditorSession, synchronizeMarkdownEditorSession } from "../_lib/markdown-editor-session.mts";
import { blueprintAccept, blueprintUploadError, isBlueprintFile, uploadBlueprintAsset } from "../_lib/blueprint-upload";
import { markdownForUploadedFile, uploadUserFileToOSS } from "../_lib/oss-upload";
import { MarkdownRenderer } from "./markdown-renderer";
import { StickerPicker } from "./sticker-picker";
import { previewBlocks, indexMarkdownPreview, previewTargetForLine, markdownLineStarts, markdownLineAtOffset } from "../_lib/markdown-preview-position.mts";
import { useTextareaSelection } from "../_lib/use-textarea-selection";

type ViewMode = "edit" | "preview";
type DrawioEditSession = {
  open: boolean;
  xml: string;
  replaceStart: number;
  replaceEnd: number;
};
type MediaField = "bilibili" | "youtube" | "geogebra";
type MediaPreset = {
  fields: MediaField[];
  id: string;
  labelKey: string;
  template: string;
};
type MediaInsertSession = {
  end: number;
  initialValue: string;
  preset: MediaPreset;
  start: number;
};
type MarkdownCommand =
  | "bold"
  | "italic"
  | "strike"
  | "quote"
  | "unorderedList"
  | "orderedList"
  | "inlineCode"
  | "codeBlock"
  | "table"
  | "divider";

type ToolsPlaygroundSharedProps = {
  describedBy?: string;
  labelledBy?: string;
  editorTitle?: string;
  onBusyChange?: (busy: boolean) => void;
  uploadSource?: string;
};

type ToolsPlaygroundProps = ToolsPlaygroundSharedProps & (
  | { embedded: true; documentId: string; onChange: (markdown: string) => void; value: string }
  | { embedded?: false; documentId?: never; onChange?: never; value?: never }
);

const defaultDrawioXml =
  '<mxfile host="embed.diagrams.net"><diagram id="mcmods-markdown-diagram" name="Page 1"><mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169" math="0" shadow="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>';
const iconPresets = {
  adaptive: [
    { labelKey: "tools.playground.iconHealth", preview: ["health-full", "health-half"], template: "[icon:health={{value}},{{unit}}]" },
    { labelKey: "tools.playground.iconHealthEx", preview: ["health-full-ex", "health-half-ex"], template: "[icon:health-ex={{value}},{{unit}}]" },
    { labelKey: "tools.playground.iconHunger", preview: ["food-full-hunger-level", "food-half-hunger-level"], template: "[icon:hunger-level={{value}},{{unit}}]" },
    { labelKey: "tools.playground.iconSaturation", preview: ["food-empty-saturation-level-100", "food-empty-saturation-level-50"], template: "[icon:saturation-level={{value}},{{unit}}]" },
    { labelKey: "tools.playground.iconArmor", preview: ["armor-full", "armor-half"], template: "[icon:armor={{value}},{{unit}}]" },
    { labelKey: "tools.playground.iconToughness", preview: ["toughness-full", "toughness-half"], template: "[icon:toughness={{value}},{{unit}}]" },
    { labelKey: "tools.playground.iconToughnessDiamond", preview: ["toughness-diamond-full", "toughness-diamond-half"], template: "[icon:toughness-diamond={{value}},{{unit}}]" },
    { labelKey: "tools.playground.iconRegeneration", preview: ["health-full-buff-regeneration", "health-half-buff-regeneration"], template: "[icon:health-buff-regeneration={{value}},{{unit}}]" },
    { labelKey: "tools.playground.iconPoison", preview: ["health-full-buff-poison", "health-half-buff-poison"], template: "[icon:health-buff-poison={{value}},{{unit}}]" },
    { labelKey: "tools.playground.iconWither", preview: ["health-full-buff-wither", "health-half-buff-wither"], template: "[icon:health-buff-wither={{value}},{{unit}}]" },
    { labelKey: "tools.playground.iconJockey", preview: ["health-full-jockey", "health-half-jockey"], template: "[icon:health-jockey={{value}},{{unit}}]" },
  ],
  single: [
    { labelKey: "tools.playground.iconOxygenFull", preview: ["oxygen-full"], template: "[icon:oxygen-full]" },
    { labelKey: "tools.playground.iconOxygenEmpty", preview: ["oxygen-empty"], template: "[icon:oxygen-empty]" },
    { labelKey: "tools.playground.iconExp", preview: ["exp"], template: "[icon:exp]" },
    { labelKey: "tools.playground.iconArmorEmpty", preview: ["armor-empty"], template: "[icon:armor-empty]" },
    { labelKey: "tools.playground.iconHealthEmpty", preview: ["health-empty"], template: "[icon:health-empty]" },
    { labelKey: "tools.playground.iconHungerBuff", preview: ["food-buff-hunger"], template: "[icon:food-buff-hunger]" },
    { labelKey: "tools.playground.iconSaturationBuff", preview: ["food-buff-saturation"], template: "[icon:food-buff-saturation]" },
  ],
};
const mediaPresets: MediaPreset[] = [
  { fields: ["bilibili", "youtube"], id: "bilibili-youtube", labelKey: "tools.playground.mediaBilibiliYoutube", template: "[vedio:bilibili:{{bilibili}};youtube:{{youtube}}]" },
  { fields: ["bilibili"], id: "bilibili", labelKey: "tools.playground.mediaBilibili", template: "[vedio:bilibili:{{bilibili}}]" },
  { fields: ["youtube"], id: "youtube", labelKey: "tools.playground.mediaYoutube", template: "[vedio:youtube:{{youtube}}]" },
  { fields: ["geogebra"], id: "geogebra", labelKey: "tools.playground.mediaGeogebra", template: "[GeoGebra:{{geogebra}}]" },
];

export function ToolsPlayground(props: ToolsPlaygroundProps = {}) {
  const { token, user } = useAuthSnapshot();
  return <ToolsPlaygroundSession key={`${user?.id || "guest"}:${token || "guest"}:${props.embedded ? props.documentId : "standalone"}`} {...props} />;
}

function usePlaygroundDraft(embedded: boolean, uploading: boolean, transfer: RefObject<AbortController | null>, markdown: string, markdownRef: RefObject<string>, replaceMarkdownState: (text: string) => void, setEditorMessage: (message: string) => void) {
  const { t } = useI18n();
  const { token, user, ready: authReady } = useAuthSnapshot();
  const key = "mcmods:recovery:playground:" + (user?.id || "guest");
  const dirty = useRef(false);
  const pendingFiles = useRef<string[]>([]);
  const [editedAt, setEditedAt] = useState("");
  const [unsaved, setUnsaved] = useState(false);
  const draftSaveSessionIDRef = useRef("");
  const draftSaveCoordinatorRef = useRef(createMarkdownDraftSaveCoordinator(0));
  const draftSaveAbortRef = useRef<AbortController | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  const failedMarkdown = useRef<string | null>(null);
  const lastPersistedMarkdownRef = useRef<string | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(embedded);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [draftConflict, setDraftConflict] = useState<MarkdownDraftConflict | null>(null);
  const [draftLoadFailed, setDraftLoadFailed] = useState(false);
  const [draftLoadRetry, setDraftLoadRetry] = useState(0);
  const showDraftLoadError = useEffectEvent((error: unknown) => {
    setEditorMessage(cleanPlaygroundError(error, t("tools.playground.operationFailed")));
  });

  const snapshot = useCallback((text: string, files?: string[]) => {
    if (embedded) return;
    if (files) pendingFiles.current = files;
    const at = new Date().toISOString();
    setEditedAt(at);
    dirty.current = true;
    setUnsaved(true);
    try {
      sessionStorage.setItem(key, JSON.stringify({ text, files: pendingFiles.current, at, revision: draftSaveCoordinatorRef.current.revision }));
    } catch { setEditorMessage(t("tools.playground.savedTemporary")); }
  }, [embedded, key, setEditorMessage, t]);

  const acknowledge = useCallback((text: string) => {
    if (markdownRef.current !== text || transfer.current) return;
    dirty.current = false;
    setUnsaved(false);
    try { sessionStorage.removeItem(key); } catch { /* Storage denied. */ }
  }, [key, markdownRef, transfer]);
  const restore = useEffectEvent((server: MarkdownDraftConflict) => {
    let draft;
    try { draft = JSON.parse(sessionStorage.getItem(key) || "null"); } catch { return; }
    if (typeof draft?.text !== "string" || !Array.isArray(draft.files) || typeof draft.at !== "string") return;
    const pending = draft.files.filter((name: unknown) => typeof name === "string");
    if (pending.length) setEditorMessage(t("interaction.pending", { files: pending.join(", ") }));
    if (draft.text === server.content && token) { acknowledge(server.content); return; }
    dirty.current = true;
    setUnsaved(true);
    setEditedAt(draft.at);
    replaceMarkdownState(draft.text);
    if (!token) lastPersistedMarkdownRef.current = null;
    if (token && draft.revision !== server.revision) setDraftConflict(server);
  });
  useDraftWarning(!embedded && unsaved);
  useEffect(() => {
    if (embedded || !authReady) return;
    let cancelled = false;
    const loadController = new AbortController();
    draftSaveAbortRef.current?.abort();
    draftSaveAbortRef.current = null;
    draftSaveCoordinatorRef.current = createMarkdownDraftSaveCoordinator(0);
    draftSaveSessionIDRef.current = globalThis.crypto?.randomUUID?.() ?? `markdown-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    lastPersistedMarkdownRef.current = null;
    failedMarkdown.current = null;
    queueMicrotask(() => {
      if (!cancelled) {
        setDraftConflict(null);
        setDraftLoadFailed(false);
        setSaving(false);
        setDraftLoaded(false);
      }
    });
    if (!token) {
      const localDraft = readBrowserStorage("mcmods-markdown-playground-draft");
      queueMicrotask(() => {
        if (cancelled) return;
        lastPersistedMarkdownRef.current = localDraft ?? markdownRef.current;
        if (localDraft !== null) {
          replaceMarkdownState(localDraft);
          lastPersistedMarkdownRef.current = localDraft;
        }
        restore({ content: localDraft ?? markdownRef.current, updatedAt: null, clientSequence: 1, revision: 0 });
        setDraftLoaded(true);
      });
      return () => {
        cancelled = true;
        loadController.abort();
      };
    }
    apiRequest<{ content: string; revision: number; updatedAt?: string | null }>("/api/v1/users/me/markdown-playground", { signal: loadController.signal }, token)
      .then((draft) => {
        if (cancelled) return;
        draftSaveCoordinatorRef.current = createMarkdownDraftSaveCoordinator(draft.revision);
        lastPersistedMarkdownRef.current = markdownRef.current;
        if (draft.revision > 0) {
          replaceMarkdownState(draft.content);
          lastPersistedMarkdownRef.current = draft.content;
        }
        restore({ ...draft, updatedAt: draft.updatedAt ?? null, clientSequence: 1 });
        if (draft.updatedAt) setSavedAt(draft.updatedAt);
        setDraftLoadFailed(false);
        setDraftLoaded(true);
      })
      .catch((error) => {
        if (!cancelled && !isRequestAbort(error)) {
          showDraftLoadError(error);
          setDraftLoadFailed(true);
          setDraftLoaded(false);
        }
      });
    return () => {
      cancelled = true;
      loadController.abort();
      draftSaveAbortRef.current?.abort();
    };
  }, [authReady, draftLoadRetry, embedded, markdownRef, replaceMarkdownState, token]);

  const saveDraft = useCallback(async (automatic = false) => {
    window.clearTimeout(saveTimer.current);
    if (embedded) return;
    if (!draftLoaded || transfer.current || uploading) return;
    const requestedMarkdown = markdownRef.current;
    if (requestedMarkdown === lastPersistedMarkdownRef.current && !draftSaveAbortRef.current) { acknowledge(requestedMarkdown); return; }
    if (draftSaveAbortRef.current
      || (automatic && requestedMarkdown === failedMarkdown.current)) return;
    failedMarkdown.current = null;
    if (!token) {
      const persisted = writeBrowserStorage("mcmods-markdown-playground-draft", requestedMarkdown);
      if (persisted) { lastPersistedMarkdownRef.current = requestedMarkdown; acknowledge(requestedMarkdown); }
      else failedMarkdown.current = requestedMarkdown;
      setEditorMessage(t(persisted ? "tools.playground.savedLocal" : "tools.playground.savedTemporary"));
      return;
    }
    const issued = issueMarkdownDraftSave(draftSaveCoordinatorRef.current, draftSaveSessionIDRef.current, requestedMarkdown);
    draftSaveCoordinatorRef.current = issued.coordinator;
    const saveController = new AbortController();
    draftSaveAbortRef.current = saveController;
    setSaving(true);
    try {
      const result = await apiRequest<{ clientSequence: number; revision: number; updatedAt: string }>(
        "/api/v1/users/me/markdown-playground",
        { method: "PUT", body: JSON.stringify(issued.request), signal: saveController.signal },
        token,
      );
      if (saveController.signal.aborted) return;
      const applied = applyMarkdownDraftSaveResult(draftSaveCoordinatorRef.current, result);
      draftSaveCoordinatorRef.current = applied.coordinator;
      if (!applied.isLatest) return;
      lastPersistedMarkdownRef.current = requestedMarkdown;
      if (markdownRef.current !== requestedMarkdown) return;
      acknowledge(requestedMarkdown);
      setSavedAt(result.updatedAt);
      setDraftConflict(null);
      setEditorMessage(t("tools.playground.saved"));
    } catch (error) {
      if (isRequestAbort(error)) return;
      if (issued.request.clientSequence !== draftSaveCoordinatorRef.current.latestIssuedSequence) return;
      failedMarkdown.current = requestedMarkdown;
      if (error instanceof ApiError && error.status === 409 && error.code === "MARKDOWN_DRAFT_CONFLICT") {
        const conflict = parseMarkdownDraftConflict(error.details);
        if (conflict && conflict.clientSequence === issued.request.clientSequence) {
          const applied = applyMarkdownDraftSaveResult(draftSaveCoordinatorRef.current, conflict);
          draftSaveCoordinatorRef.current = applied.coordinator;
          setDraftConflict(conflict);
          setEditorMessage(t("tools.playground.draftConflict"));
          return;
        }
      }
      setEditorMessage(cleanPlaygroundError(error, t("tools.playground.operationFailed")));
    } finally {
      if (draftSaveAbortRef.current === saveController && issued.request.clientSequence === draftSaveCoordinatorRef.current.latestIssuedSequence) {
        if (draftSaveAbortRef.current === saveController) draftSaveAbortRef.current = null;
        setSaving(false);
      }
    }
  }, [acknowledge, draftLoaded, embedded, markdownRef, setEditorMessage, t, token, transfer, uploading]);

  useEffect(() => {
    if (embedded) return;
    if (!draftLoaded || !dirty.current) return;
    if (draftConflict) return;
    if (saving || uploading || transfer.current || failedMarkdown.current === markdown) return;
    if (lastPersistedMarkdownRef.current === markdown) {
      if (dirty.current) queueMicrotask(() => acknowledge(markdown));
      return;
    }
    saveTimer.current = window.setTimeout(() => { void saveDraft(true); }, 1800);
    return () => window.clearTimeout(saveTimer.current);
  }, [draftConflict, draftLoaded, embedded, markdown, saveDraft, saving, uploading, transfer, acknowledge]);

  const keepLocalDraft = useCallback(() => {
    if (!draftConflict) return;
    draftSaveCoordinatorRef.current = rebaseMarkdownDraftSaveCoordinator(draftSaveCoordinatorRef.current, draftConflict.revision);
    lastPersistedMarkdownRef.current = draftConflict.content;
    setDraftConflict(null);
    void saveDraft();
  }, [draftConflict, saveDraft]);

  const selectServerDraft = useCallback(() => {
    if (!draftConflict) return;
    draftSaveAbortRef.current?.abort();
    draftSaveCoordinatorRef.current = rebaseMarkdownDraftSaveCoordinator(draftSaveCoordinatorRef.current, draftConflict.revision);
    replaceMarkdownState(draftConflict.content);
    acknowledge(draftConflict.content);
    lastPersistedMarkdownRef.current = draftConflict.content;
    if (draftConflict.updatedAt) setSavedAt(draftConflict.updatedAt);
    setDraftConflict(null);
    setSaving(false);
    setEditorMessage(t("tools.playground.serverDraftLoaded"));
  }, [acknowledge, draftConflict, replaceMarkdownState, setEditorMessage, t]);

  return { snapshot, unsaved, editedAt, draftLoaded, saving, savedAt, draftConflict, draftLoadFailed, setDraftLoadRetry, saveDraft, keepLocalDraft, selectServerDraft };
}

function selectionMarks(text: string, start: number, end: number) {
  const before = text.slice(Math.max(0, start - 3), start);
  const after = text.slice(end, end + 3);
  const pair = (mark: string) => before.endsWith(mark) && after.startsWith(mark);
  return {
    bold: pair("**"),
    italic: pair("*") && (!pair("**") || pair("***")),
    strike: pair("~~"),
    inlineCode: pair("`") && !pair("``"),
  };
}

function usePreviewPosition(setCursorPosition: (value: [number, number]) => void) {
  const previewRef = useRef<HTMLElement | null>(null);
  const previewIndex = useRef<ReturnType<typeof indexMarkdownPreview> | null>(null);
  const sourceIndex = useRef<{ text: string; starts: number[] } | null>(null);
  useEffect(() => {
    const preview = previewRef.current;
    if (!preview) return;
    const observer = new MutationObserver(() => { previewIndex.current = null; });
    observer.observe(preview, {
      subtree: true, childList: true, attributes: true,
      attributeFilter: ["data-source-start-line", "data-source-end-line"],
    });
    return () => observer.disconnect();
  }, []);
  const mirror = useRef<HTMLDivElement | null>(null);
  const previewPositionFrameRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (previewPositionFrameRef.current !== null) window.cancelAnimationFrame(previewPositionFrameRef.current);
    mirror.current?.remove();
    mirror.current = null;
  }, []);
  function revealPreviewAtCursor(editor: HTMLTextAreaElement, pointerViewportY?: number) {
    setCursorPosition([editor.selectionStart, editor.selectionEnd]);
    const preview = previewRef.current;
    if (!preview) return;
    if (previewPositionFrameRef.current !== null) window.cancelAnimationFrame(previewPositionFrameRef.current);
    previewPositionFrameRef.current = window.requestAnimationFrame(() => {
      previewPositionFrameRef.current = null;
      if (!preview.getClientRects().length) return;
      const text = editor.value;
      if (sourceIndex.current?.text !== text) sourceIndex.current = { text, starts: markdownLineStarts(text) };
      const sourceLine = markdownLineAtOffset(sourceIndex.current.starts, editor.selectionStart);
      const entries = previewIndex.current ??= indexMarkdownPreview(preview);
      const target = previewTargetForLine(entries, sourceLine);
      if (!target) return;

      const sync = (caret?: () => number) => {
        if (!editor.isConnected || !target.element.isConnected) return;
        const rect = editor.getBoundingClientRect();
        const targetRect = target.element.getBoundingClientRect();
        const lines = Math.max(1, target.end - target.start + 1);
        const progress = Math.min(1, Math.max(0, (sourceLine - target.start + 0.5) / lines));
        const y = Math.max(rect.top, Math.min(rect.bottom, caret ? rect.top + caret() : pointerViewportY!));
        const top = preview.scrollTop + targetRect.top + targetRect.height * progress - y;
        preview.scrollTo({ top: Math.max(0, top) });
      };
      if (typeof pointerViewportY === "number" && Number.isFinite(pointerViewportY)) sync();
      else {
        const readCaret = prepareCaret(editor, mirror.current ??= document.createElement("div"));
        // Let the browser lay out the contained mirror once before reading it.
        previewPositionFrameRef.current = requestAnimationFrame(() => sync(readCaret));
      }
    });
  }

  return { previewRef, revealPreviewAtCursor };
}

function prepareCaret(editor: HTMLTextAreaElement, mirror: HTMLDivElement) {
  const style = getComputedStyle(editor);
  const width = editor.clientWidth + "px";
  const text = editor.value;
  const start = editor.selectionStart;
  const lineEnd = text.indexOf("\n", start);
  const prefix = text.slice(0, lineEnd < 0 ? text.length : lineEnd);
  const metrics = ["font", "letter-spacing", "word-spacing", "line-height", "white-space", "overflow-wrap", "word-break", "tab-size", "padding", "text-indent", "direction"];
  const signature = width + metrics.map(name => style.getPropertyValue(name)).join(";");
  if (mirror.dataset.metrics !== signature) {
    for (const name of metrics) mirror.style.setProperty(name, style.getPropertyValue(name));
    Object.assign(mirror.style, { position: "fixed", top: "0", left: "0", visibility: "hidden", contain: "layout style paint", boxSizing: "border-box", width });
    mirror.dataset.metrics = signature;
  }
  if (!mirror.isConnected) document.body.append(mirror);
  // Adjacent keyboard selections on the same line reuse a single text node.
  const content = prefix + "\u200b";
  if (mirror.textContent !== content) mirror.textContent = content;
  const height = parseFloat(style.lineHeight) || 24;
  return () => {
    const range = document.createRange();
    range.setStart(mirror.firstChild!, start);
    range.collapse(true);
    const top = range.getClientRects()[0]?.top ?? 0;
    return editor.clientTop + top + height / 2 - editor.scrollTop;
  };
}

type Commit = (next: string | ((previous: string) => string)) => void;
function useEditorUploads({ token, uploadSource, textareaRef, markdownRef, fileTransferRef, sessionActive, onBusyChangeRef, commitMarkdown, setUploading, setEditorMessage, snapshot }: {
  token: string; uploadSource: string; textareaRef: RefObject<HTMLTextAreaElement | null>; markdownRef: RefObject<string>;
  fileTransferRef: RefObject<AbortController | null>; sessionActive: RefObject<boolean>;
  onBusyChangeRef: RefObject<ToolsPlaygroundSharedProps["onBusyChange"]>;
  commitMarkdown: Commit; setUploading: (busy: boolean) => void; setEditorMessage: (value: string) => void;
  snapshot: (text: string, files?: string[]) => void;
}) {
  const { t } = useI18n();
  const [loose, setLoose] = useState<{ name: string; snippet: string }[]>([]);
  async function uploadFiles(files: File[]) {
    if (!files.length || fileTransferRef.current) return;
    if (!token) { setEditorMessage(t("tools.playground.loginBeforeUpload")); return; }
    const controller = new AbortController();
    fileTransferRef.current = controller;
    setUploading(true);
    onBusyChangeRef.current?.(true);
    setEditorMessage(t("tools.playground.uploadingFiles", { count: files.length }));
    // A range is meaningful only for its captured document. Never persist a marker.
    const original = markdownRef.current;
    const start = textareaRef.current?.selectionStart ?? original.length;
    const end = textareaRef.current?.selectionEnd ?? start;
    const inserts: { name: string; snippet: string }[] = [];
    let uploadFailure = "";
    snapshot(original, files.map(file => file.name));
    try {
      for (const file of files) {
        if (controller.signal.aborted) return;
        try {
          const blueprint = isBlueprintFile(file);
          const record = blueprint ? await uploadBlueprintAsset(file, token, controller.signal)
            : await uploadUserFileToOSS(file, token, uploadSource, undefined, controller.signal);
          const id = blueprint ? record.blueprintId || record.blueprint?.id : record.id;
          if (!id) throw new Error(t(blueprint ? "tools.playground.blueprintMissingId" : "tools.playground.uploadMissingUrl"));
          const snippet = blueprint ? `[Bluemap:${id}]` : markdownForUploadedFile(file, `/api/v1/oss/files/${encodeURIComponent(id)}/content`);
          inserts.push({ name: file.name, snippet });
        } catch (error) {
          if (!controller.signal.aborted) uploadFailure = isBlueprintFile(file) ? blueprintUploadError(error, t)
            : cleanPlaygroundError(error, t("tools.playground.operationFailed"));
        }
      }
      if (!sessionActive.current || controller.signal.aborted) return;
      const failed = files.length - inserts.length;
      if (original !== markdownRef.current && inserts.length) {
        setLoose(current => [...current, ...inserts]);
        setEditorMessage(t("interaction.loose"));
      } else {
        if (inserts.length) commitMarkdown(original.slice(0, start) + "\n" + inserts.map(item => item.snippet).join("\n\n") + "\n" + original.slice(end));
        setEditorMessage(failed ? [t("tools.playground.uploadFailedCount", { count: failed }), uploadFailure].filter(Boolean).join(" ") : t("tools.playground.uploadInserted"));
      }
      snapshot(markdownRef.current, []);
    } finally {
      fileTransferRef.current = null;
      if (sessionActive.current) { setUploading(false); onBusyChangeRef.current?.(false); }
    }
  }
  return { uploadFiles, loose, setLoose };
}

function useDiagramEditor(markdown: string, replaceSelection: (text: string, start: number, end?: number) => void, setEditorMessage: (message: string) => void) {
  const { t } = useI18n();
  const initialized = useRef<Window | null>(null);
  const drawioFrameRef = useRef<HTMLIFrameElement | null>(null);
  const [drawioSession, setDrawioSession] = useState<DrawioEditSession | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const closeDrawioEditor = useCallback(() => {
    initialized.current = null;
    setDrawioSession(null);
    setAuthorized(false);
    setFailed(false);
  }, []);
  useEffect(() => {
    if (!drawioSession?.open || !authorized || failed) return;
    const timer = initialized.current && initialized.current === drawioFrameRef.current?.contentWindow
      ? undefined : window.setTimeout(() => setFailed(true), 15000);
    // Capture the validated session for the asynchronous message handler.
    const activeSession = drawioSession;

    function receiveMessage(event: MessageEvent<unknown>) {
      if (event.origin !== DRAWIO_ORIGIN || event.source !== drawioFrameRef.current?.contentWindow) return;
      const message = parseDrawioMessage<DrawioEditorMessage>(event.data);
      if (!message) return;
      if (message.error || message.event === "error") { setFailed(true); return; }
      if (message.event === "init") {
        clearTimeout(timer);
        initialized.current = drawioFrameRef.current?.contentWindow ?? null;
        drawioFrameRef.current?.contentWindow?.postMessage(
          JSON.stringify({
            action: "load",
            autosave: 0,
            modified: 0,
            saveAndExit: 1,
            noExitBtn: 0,
            title: t("tools.playground.drawioModalTitle"),
            xml: activeSession.xml || defaultDrawioXml,
          }),
          DRAWIO_ORIGIN,
        );
        return;
      }
      if (message.event === "save" && message.xml) {
        const block = `\n\`\`\`drawio\n${message.xml.trim()}\n\`\`\`\n`;
        const nextMarkdown = markdown.slice(0, activeSession.replaceStart) + block + markdown.slice(activeSession.replaceEnd);
        const cursor = activeSession.replaceStart + block.length;
        replaceSelection(nextMarkdown, cursor, cursor);
        setEditorMessage(t("tools.playground.drawioSavedBack"));
        if (message.exit) closeDrawioEditor();
        else setDrawioSession({ ...activeSession, xml: message.xml, replaceEnd: activeSession.replaceStart + block.length });
      }
      if (message.event === "exit") {
        closeDrawioEditor();
      }

    }

    window.addEventListener("message", receiveMessage);
    return () => { clearTimeout(timer); window.removeEventListener("message", receiveMessage); };
  }, [attempt, authorized, closeDrawioEditor, drawioSession, failed, markdown, replaceSelection, setEditorMessage, t]);

  return { drawioFrameRef, drawioSession, setDrawioSession, closeDrawioEditor, authorized, setAuthorized, attempt, failed, setFailed, retry: () => { setFailed(false); setAttempt(x => x + 1); } };
}

const MemoMarkdown = memo(MarkdownRenderer);
function PlaygroundPreview({ text }: { text: string }) {
  const { t } = useI18n();
  const blocks = useMemo(() => previewBlocks(text), [text]);
  return blocks.map(({ markdown, offset }, index) => <div data-line-offset={offset} key={index}><MemoMarkdown markdown={markdown} emptyText={t("tools.playground.empty")} /></div>);
}

function ToolsPlaygroundSession({ documentId, embedded = false, describedBy, labelledBy, editorTitle, onBusyChange, onChange, uploadSource = "playground", value }: ToolsPlaygroundProps = {}) {
  const { locale, t } = useI18n();
  const { token } = useAuthSnapshot();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const selectAfterChange = useTextareaSelection(textareaRef);
  const blueprintInputRef = useRef<HTMLInputElement | null>(null);
  const onChangeRef = useRef(onChange);
  const onBusyChangeRef = useRef(onBusyChange);
  const fileTransferRef = useRef<AbortController | null>(null);
  const sessionActive = useRef(true);
  useEffect(() => {
    sessionActive.current = true;
    return () => {
      sessionActive.current = false;
      const transfer = fileTransferRef.current;
      if (transfer) {
        transfer.abort();
        fileTransferRef.current = null;
        onBusyChangeRef.current?.(false);
      }
    };
  }, []);
  const [markdown, setMarkdown] = useState(() => value ?? t("tools.playground.defaultMarkdown"));
  const markdownRef = useRef(markdown);
  const controlledSessionRef = useRef(createMarkdownEditorSession(documentId ?? "", markdown));
  const [viewMode, setViewMode] = useState<ViewMode>("edit");
  const [editorMessage, setEditorMessage] = useState("");
  const [mediaInsertSession, setMediaInsertSession] = useState<MediaInsertSession | null>(null);
  const [uploading, setUploading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [[cursorPosition, selectionEnd], setCursorPosition] = useState<[number, number]>([0, 0]);
  const activeDrawioFence = findDrawioFence(markdown, cursorPosition, cursorPosition);
  const replaceMarkdownState = useCallback((nextMarkdown: string) => {
    markdownRef.current = nextMarkdown;
    setMarkdown(nextMarkdown);
  }, []);


  const { snapshot, unsaved, editedAt, draftLoaded, saving, savedAt, draftConflict, draftLoadFailed, setDraftLoadRetry, saveDraft, keepLocalDraft, selectServerDraft } = usePlaygroundDraft(embedded, uploading, fileTransferRef, markdown, markdownRef, replaceMarkdownState, setEditorMessage);
  const { previewRef, revealPreviewAtCursor } = usePreviewPosition(setCursorPosition);
  const preview = useToolPreview(viewMode, markdown, 220);
  const commitMarkdown = useCallback((nextValue: string | ((current: string) => string)) => {
    if (!sessionActive.current || !draftLoaded) return;
    const nextMarkdown = typeof nextValue === "function" ? nextValue(markdownRef.current) : nextValue;
    snapshot(nextMarkdown);
    markdownRef.current = nextMarkdown;
    if (embedded) controlledSessionRef.current = editMarkdownEditorSession(controlledSessionRef.current, nextMarkdown);
    setMarkdown(nextMarkdown);
    if (embedded) onChangeRef.current?.(nextMarkdown);
  }, [draftLoaded, embedded, snapshot]);
  const replaceSelection = useCallback((nextValue: string, selectionStart: number, selectionEnd = selectionStart) => {
    selectAfterChange(nextValue, selectionStart, selectionEnd);
    commitMarkdown(nextValue);
    setCursorPosition([selectionStart, selectionEnd]);
  }, [commitMarkdown, selectAfterChange]);

  const diagram = useDiagramEditor(markdown, replaceSelection, setEditorMessage);
  const { drawioSession, setDrawioSession } = diagram;
  const { loose, setLoose, uploadFiles } = useEditorUploads({ token, uploadSource, textareaRef, markdownRef, fileTransferRef, sessionActive, onBusyChangeRef, commitMarkdown, setUploading, setEditorMessage, snapshot });
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onBusyChangeRef.current = onBusyChange;
  }, [onBusyChange]);

  useEffect(() => {
    if (!embedded) return;
    const previousSession = controlledSessionRef.current;
    const nextSession = synchronizeMarkdownEditorSession(previousSession, documentId ?? "", value ?? "");
    const documentChanged = previousSession.documentId !== nextSession.documentId;
    controlledSessionRef.current = nextSession;
    if (markdownRef.current !== nextSession.markdown) replaceMarkdownState(nextSession.markdown);
    if (documentChanged) {
      setCursorPosition([0, 0]);
      setDrawioSession(null);
      setMediaInsertSession(null);
    }
  }, [documentId, embedded, replaceMarkdownState, setDrawioSession, value]);
  const expand = useRef<HTMLButtonElement>(null);
  const [fullscreenTitle, setFullscreenTitle] = useState("");
  const selection = useRef<[number, number]>([0, 0]);
  function toggleFullscreen() {
    const field = textareaRef.current;
    if (field) selection.current = [field.selectionStart, field.selectionEnd];
    if (!isFullscreen) setFullscreenTitle((labelledBy && document.getElementById(labelledBy)?.textContent) ||
      editorTitle || t("tools.playground.title"));
    setIsFullscreen(!isFullscreen);
    requestAnimationFrame(() => {
      textareaRef.current?.setSelectionRange(...selection.current);
      expand.current?.focus({ preventScroll: true });
    });
  }

  function applyCommand(command: MarkdownCommand) {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = markdown.slice(start, end);
    const before = markdown.slice(0, start);
    const after = markdown.slice(end);
    const lineStart = markdown.slice(0, start).lastIndexOf("\n") + 1;
    const nextBreak = markdown.indexOf("\n", end > start ? end - 1 : end);
    const lineEnd = nextBreak === -1 ? markdown.length : nextBreak;
    const selectedLines = markdown.slice(lineStart, lineEnd);

    if (command === "bold") return wrapSelection("**", "**", t("tools.playground.sampleBold"));
    if (command === "italic") return wrapSelection("*", "*", t("tools.playground.sampleItalic"));
    if (command === "strike") return wrapSelection("~~", "~~", t("tools.playground.sampleStrike"));
    if (command === "inlineCode") return wrapSelection("`", "`", t("tools.playground.sampleCode"));
    if (command === "quote") return insertLinePrefix("> ");
    if (command === "unorderedList") return insertLinePrefix("- ");
    if (command === "orderedList") {
      const lines = selectedLines.split("\n");
      const replacement = lines.map((line, index) => `${index + 1}. ${line.replace(/^\d+\.\s+/, "")}`).join("\n");
      return replaceSelection(markdown.slice(0, lineStart) + replacement + markdown.slice(lineEnd), lineStart, lineStart + replacement.length);
    }
    if (command === "codeBlock") {
      const fallback = selected || "console.log(\"mcmods\");";
      const insertion = `\n\`\`\`js\n${fallback}\n\`\`\`\n`;
      return replaceSelection(before + insertion + after, start + 7, start + 7 + fallback.length);
    }
    if (command === "table") {
      const insertion = `\n| ${t("tools.playground.tableName")} | ${t("tools.playground.tableDescription")} |\n| --- | --- |\n| ${t("tools.playground.tableExample")} | ${t("tools.playground.tableContent")} |\n`;
      return replaceSelection(before + insertion + after, start + insertion.length, start + insertion.length);
    }
    if (command === "divider") {
      const insertion = "\n---\n";
      return replaceSelection(before + insertion + after, start + insertion.length, start + insertion.length);
    }

    function wrapSelection(left: string, right: string, fallback: string) {
      const marks = selectionMarks(markdown, start, end);
      if (Object.hasOwn(marks, command) && marks[command as keyof typeof marks]) {
        replaceSelection(before.slice(0, -left.length) + selected + after.slice(right.length), start - left.length, end - left.length);
        return;
      }
      const text = selected || fallback;
      const insertion = `${left}${text}${right}`;
      replaceSelection(before + insertion + after, start + left.length, start + left.length + text.length);
    }

    function insertLinePrefix(prefix: string) {
      const lines = selectedLines.split("\n");
      const replacement = lines.map((line) => `${prefix}${line.replace(/^(\s*>|- )/, "")}`).join("\n");
      replaceSelection(markdown.slice(0, lineStart) + replacement + markdown.slice(lineEnd), lineStart, lineStart + replacement.length);
    }
  }

  function applyHeading(event: ChangeEvent<HTMLSelectElement>) {
    const level = Number(event.target.value);
    event.target.value = "";
    if (!level) return;
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const lineStart = markdown.slice(0, start).lastIndexOf("\n") + 1;
    const lineEnd = markdown.indexOf("\n", start);
    const end = lineEnd === -1 ? markdown.length : lineEnd;
    const line = markdown.slice(lineStart, end).replace(/^#{1,6}\s+/, "");
    const replacement = `${"#".repeat(level)} ${line || t("tools.playground.headingPlaceholder")}`;
    replaceSelection(markdown.slice(0, lineStart) + replacement + markdown.slice(end), lineStart + level + 1, lineStart + replacement.length);
  }

  function openDrawioEditor() {
    if (uploading) { setEditorMessage(t("interaction.waitUpload")); return; }
    const textarea = textareaRef.current;
    if (!textarea) return;
    const range = findDrawioFence(markdown, textarea.selectionStart, textarea.selectionEnd);
    setDrawioSession({
      open: true,
      xml: range?.xml || defaultDrawioXml,
      replaceStart: range?.start ?? textarea.selectionStart,
      replaceEnd: range?.end ?? textarea.selectionEnd,
    });
    setEditorMessage(t(range ? "tools.playground.drawioEditing" : "tools.playground.drawioCreating"));
  }

  function editDrawioFence(range: { start: number; end: number; xml: string }) {
    if (uploading) { setEditorMessage(t("interaction.waitUpload")); return; }
    setDrawioSession({ open: true, xml: range.xml, replaceStart: range.start, replaceEnd: range.end });
    setEditorMessage(t("tools.playground.drawioEditing"));
  }

  function insertIconSyntax(template: string) {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? markdown.length;
    const end = textarea?.selectionEnd ?? markdown.length;
    const selected = markdown.slice(start, end).trim();
    const selectedValue = /^-?\d+(?:\.\d+)?$/.test(selected) ? selected : "";
    const value = selectedValue || "3";
    const snippet = template.replace("{{value}}", value).replace("{{unit}}", t("tools.playground.pointsUnit"));
    const nextMarkdown = markdown.slice(0, start) + snippet + markdown.slice(end);
    const valueStartInSnippet = snippet.indexOf(value);
    if (template.includes("{{value}}") && !selectedValue && valueStartInSnippet >= 0) {
      const selectionStart = start + valueStartInSnippet;
      replaceSelection(nextMarkdown, selectionStart, selectionStart + value.length);
      return;
    }
    replaceSelection(nextMarkdown, start + snippet.length, start + snippet.length);
  }

  function openMediaDialog(preset: MediaPreset) {
    if (uploading) { setEditorMessage(t("interaction.waitUpload")); return; }
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? markdown.length;
    const end = textarea?.selectionEnd ?? markdown.length;
    setMediaInsertSession({ end, initialValue: markdown.slice(start, end).trim(), preset, start });
  }

  function insertMediaSyntax(values: Record<MediaField, string>) {
    if (!mediaInsertSession) return;
    const snippet = mediaInsertSession.preset.fields.reduce(
      (result, field) => result.replace(`{{${field}}}`, values[field].trim()),
      mediaInsertSession.preset.template,
    );
    const nextMarkdown = markdown.slice(0, mediaInsertSession.start) + snippet + markdown.slice(mediaInsertSession.end);
    const cursor = mediaInsertSession.start + snippet.length;
    setMediaInsertSession(null);
    replaceSelection(nextMarkdown, cursor, cursor);
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.files);
    if (files.length === 0) return;
    void uploadFiles(files);
  }

  function handleDrop(event: DragEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    event.preventDefault();
    void uploadFiles(files);
  }

  const viewModeSwitch = (
    <div className="grid grid-cols-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-1 md:hidden">
      {(["edit", "preview"] as const).map((mode) => (
        <button
          key={mode}
          className={`focus-ring rounded-md px-4 py-2 text-sm font-bold ${
            viewMode === mode ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--muted)]"
          }`}
          type="button"
          onClick={() => setViewMode(mode)}
        >
          {t(mode === "edit" ? "tools.playground.edit" : "tools.playground.preview")}
        </button>
      ))}
    </div>
  );

  const Root = embedded ? "div" : "main";
  const Subheading = embedded ? "h3" : "h2";
  const content = (
    <Root className={isFullscreen ? "h-full min-h-0"
        : embedded ? "markdown-editor min-w-0" : "min-h-screen md:h-[calc(100dvh-4.5rem)]"}>
      <section className={`mx-auto flex h-full flex-col ${isFullscreen ? "max-w-none p-3 md:p-4" : embedded ? "max-w-none" : "max-w-7xl px-4 py-6"}`}>
        <div className={`flex shrink-0 flex-wrap justify-between gap-3 ${isFullscreen ? "mb-3 items-center" : "mb-4 items-end"}`}>
          <div className={isFullscreen ? "min-w-0" : undefined}>
            {!isFullscreen && !embedded ? <p className="text-sm font-semibold text-[var(--accent)]">{t("tools.playground.kicker")}</p> : null}
            {isFullscreen ? <h2 className="truncate text-lg font-bold">{fullscreenTitle}</h2>
              : !embedded && <h1>{editorTitle || t("tools.playground.title")}</h1>}
            {!isFullscreen && !embedded ? (
              <>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("tools.playground.description")}</p>
                <p className="mt-1 text-xs font-semibold text-[var(--muted)]">{t("tools.playground.uploadHint")}</p>
                {savedAt ? <p className="mt-1 text-xs text-[var(--muted)]">{t("tools.playground.lastSavedAt", { time: new Date(savedAt).toLocaleString(locale) })}</p> : null}
              </>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!embedded && <Button variant="primary" disabled={!draftLoaded || saving || uploading || Boolean(draftConflict)}
              busy={saving} onClick={() => void saveDraft()}>{t("common.save")}</Button>}
            <IconButton ref={expand} icon={isFullscreen ? "collapse" : "expand"} pressed={isFullscreen}
              label={t(isFullscreen ? "tools.playground.exitFullscreen" : "tools.playground.enterFullscreen")}
              onClick={toggleFullscreen} />
          </div>
          <div className="w-full md:hidden">{viewModeSwitch}</div>
        </div>

        {unsaved && <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
          <span role="status">{t("interaction.unsaved")}</span>
          <button type="button" className="focus-ring underline" onClick={() => {
            const link = document.createElement("a");
            link.href = URL.createObjectURL(new Blob([markdown], { type: "text/markdown" }));
            link.download = "draft.md";
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          }}>{t("interaction.export")}</button>
        </div>}
        {!embedded && draftConflict ? <section className="mb-4 flex max-h-[38dvh] shrink-0 overflow-y-auto flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--warning)] bg-[var(--panel)] p-3" role="alert">
          <p className="text-sm font-bold">{t("tools.playground.draftConflict")}</p>
          <DraftComparison local={markdown} localTime={editedAt} server={draftConflict} />
          <div className="flex flex-wrap gap-2">
            <button className="button-secondary focus-ring" disabled={uploading} type="button" onClick={() => { if (window.confirm(t("interaction.replaceLocal"))) selectServerDraft(); }}>{t("tools.playground.useServerDraft")}</button>
            <button className="button-primary focus-ring" disabled={uploading} type="button" onClick={keepLocalDraft}>{t("tools.playground.keepLocalDraft")}</button>
          </div>
        </section> : null}

        {!embedded && token && draftLoadFailed ? <section className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--red)] bg-[var(--panel)] p-3" role="alert">
          <p className="text-sm font-bold">{t("tools.playground.draftLoadFailed")}</p>
          <button className="button-secondary focus-ring" type="button" onClick={() => setDraftLoadRetry((current) => current + 1)}>{t("tools.playground.retryDraftLoad")}</button>
        </section> : null}

        <div className={`grid min-w-0 grid-cols-1 gap-4 md:min-h-0 md:flex-1 md:grid-cols-2 ${isFullscreen ? "min-h-0 flex-1" : "min-h-[28rem]"}`}>
          <section
            className={`${viewMode === "preview" ? "hidden md:flex" : "flex"} surface min-w-0 flex-col rounded-lg md:min-h-0 ${isFullscreen ? "min-h-0" : "min-h-[28rem]"}`}
          >
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
              <Subheading className="text-sm font-semibold">{t("tools.playground.editorTitle")}</Subheading>
              <span className="text-xs font-semibold text-[var(--muted)]">
                {t("tools.playground.charCount", { count: markdown.length })}
              </span>
            </div>
            <fieldset className="flex min-h-0 min-w-0 flex-1 flex-col border-0 p-0" disabled={!draftLoaded}>
            <MarkdownToolbar
              message={editorMessage}
              marks={selectionMarks(markdown, cursorPosition, selectionEnd)}
              onCommand={applyCommand}
              onHeading={applyHeading}
              onInsertDrawio={openDrawioEditor}
              onInsertIcon={insertIconSyntax}
              onInsertMedia={openMediaDialog}
              onUploadBlueprint={() => blueprintInputRef.current?.click()}
            />
            <div className="flex items-center border-b border-[var(--line)] px-3 py-2">
              <StickerPicker inputRef={textareaRef} value={markdown} onInsert={replaceSelection} />
            </div>
            <input aria-label={t("tools.playground.toolbarBlueprint")}
              ref={blueprintInputRef}
              className="hidden"
              type="file"
              accept={blueprintAccept}
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                void uploadFiles(files);
              }}
            />
            {loose.length > 0 && <div className="max-h-28 overflow-auto">
              {loose.map((entry, index) => <button key={index} className="button-secondary focus-ring" type="button" onClick={() => {
                const start = textareaRef.current?.selectionStart ?? markdown.length;
                replaceSelection(markdown.slice(0, start) + entry.snippet + markdown.slice(start), start + entry.snippet.length);
                setLoose(current => current.filter(item => item !== entry));
              }}>{t("interaction.insert", { name: entry.name })}</button>)}
            </div>}
            {activeDrawioFence ? (
              <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] bg-[var(--panel-subtle)] px-4 py-2 text-sm">
                <span className="truncate font-mono text-xs text-[var(--muted)]">
                  {t("tools.playground.drawioSourceLine", { line: markdown.slice(0, activeDrawioFence.start).split("\n").length })}
                </span>
                <button className="button-secondary focus-ring shrink-0" type="button" onClick={() => editDrawioFence(activeDrawioFence)}>
                  {t("tools.playground.editDiagram")}
                </button>
              </div>
            ) : null}
            <textarea
              ref={textareaRef}
              aria-labelledby={labelledBy} aria-describedby={describedBy}
              aria-label={labelledBy ? undefined : editorTitle || t("tools.playground.editorTitle")}
              onKeyDown={event => {
                if (!(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing || event.altKey || event.shiftKey) return;
                const key = event.key.toLowerCase();
                if (key !== "b" && key !== "i") return;
                event.preventDefault();
                applyCommand(key === "b" ? "bold" : "italic");
              }}
              className="m-2 min-h-32 flex-1 resize-none bg-transparent p-3 font-mono text-sm leading-6"
              spellCheck={false}
              value={markdown}
              onChange={(event) => { commitMarkdown(event.target.value); revealPreviewAtCursor(event.currentTarget); }}
              onClick={(event) => revealPreviewAtCursor(event.currentTarget, event.clientY)}
              onKeyUp={(event) => revealPreviewAtCursor(event.currentTarget)}
              onSelect={(event) => revealPreviewAtCursor(event.currentTarget)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={handleDrop}
              onPaste={handlePaste}
            />
            </fieldset>
          </section>

          <section
            className={`${viewMode === "edit" ? "hidden md:flex" : "flex"} surface min-w-0 flex-col rounded-lg md:min-h-0 ${isFullscreen ? "min-h-0" : "min-h-[28rem]"}`}
          >
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
              <Subheading className="text-sm font-semibold">{t("tools.playground.previewTitle")}</Subheading>
              <span className="text-xs font-semibold text-[var(--muted)]">{t("tools.playground.safeRender")}</span>
            </div>
            <article ref={previewRef} className="markdown-preview min-h-0 flex-1 overflow-auto p-4">
              {preview !== undefined && <PlaygroundPreview text={preview} />}
            </article>
          </section>
        </div>
      </section>
      {drawioSession?.open ? (
        <DrawioModal
          diagram={diagram}
          src={drawioEditorUrl(locale)}
          title={t("tools.playground.drawioModalTitle")}
        />
      ) : null}
      {mediaInsertSession ? createPortal(
        <MediaInsertModal
          key={mediaInsertSession.preset.id}
          initialValue={mediaInsertSession.initialValue}
          preset={mediaInsertSession.preset}
          onCancel={() => setMediaInsertSession(null)}
          onInsert={insertMediaSyntax}
        />, document.body
      ) : null}
    </Root>
  );
  return <FullscreenDialog open={isFullscreen} className="markdown-fullscreen" aria-label={fullscreenTitle}
    onDismiss={toggleFullscreen}>{content}</FullscreenDialog>;
}


function MarkdownToolbar({
  marks,
  message,
  onCommand,
  onHeading,
  onInsertDrawio,
  onInsertIcon,
  onInsertMedia,
  onUploadBlueprint,
}: {
  message: string;
  marks: Partial<Record<MarkdownCommand, boolean>>;
  onCommand: (command: MarkdownCommand) => void;
  onHeading: (event: ChangeEvent<HTMLSelectElement>) => void;
  onInsertDrawio: () => void;
  onInsertIcon: (template: string) => void;
  onInsertMedia: (preset: MediaPreset) => void;
  onUploadBlueprint: () => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(0);
  const more = useRef<HTMLButtonElement>(null);
  const extraId = useId();
  const actions: [MarkdownCommand, IconName, string, string?][] = [
    ["bold", "bold", "toolbarBold", "B"], ["italic", "italic", "toolbarItalic", "I"],
    ["strike", "strike", "toolbarStrike"], ["quote", "quote", "toolbarQuote"],
    ["unorderedList", "list", "toolbarList"], ["orderedList", "orderedList", "toolbarOrderedList"],
    ["inlineCode", "code", "toolbarInlineCode"], ["codeBlock", "codeBlock", "toolbarCodeBlock"],
    ["table", "grid", "toolbarTable"], ["divider", "divider", "toolbarDivider"],
  ];
  function move(event: React.KeyboardEvent<HTMLDivElement>) {
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    if (current < 0) return;
    const next = { ArrowLeft: (current + buttons.length - 1) % buttons.length,
      ArrowRight: (current + 1) % buttons.length, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
    buttons[next]?.focus();
  }
  return <div className="markdown-toolbar" onKeyDown={event => {
    if (event.key !== "Escape" || !expanded || event.defaultPrevented) return;
    event.preventDefault();
    setExpanded(false);
    more.current?.focus();
  }}>
    <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label={t("editorFlow.formatTools")} onKeyDown={move}>
      {actions.map(([command, icon, name, key], index) => <IconButton key={command} icon={icon}
        pressed={marks[command]} label={t("tools.playground." + name)} tabIndex={active === index ? 0 : -1}
        tooltip={key && "Ctrl / ⌘ + " + key} aria-keyshortcuts={key && `Control+${key} Meta+${key}`}
        onMouseDown={event => event.preventDefault()} onClick={() => { setActive(index); onCommand(command); }} />)}
    </div>
    <Select aria-label={t("tools.playground.toolbarHeading")} density="compact" className="markdown-heading-select"
      defaultValue="" onChange={onHeading}>
      <option value="">H#</option>
      {[1, 2, 3, 4, 5, 6].map(level => <option key={level} value={level}>
        H{level} {t(`tools.playground.heading${level}`)}
      </option>)}
    </Select>
    <IconButton icon="more" ref={more} controls={extraId} expanded={expanded} label={t("editorFlow.moreTools")}
      onClick={() => setExpanded(value => !value)} />
    <div hidden={!expanded} id={extraId} className="markdown-extras">
      <IconSyntaxSelect onInsertIcon={onInsertIcon} />
      <MediaSyntaxSelect onInsertMedia={onInsertMedia} />
      <IconButton icon="diagram" label={t("tools.playground.toolbarDrawio")} onClick={onInsertDrawio} />
      <IconButton icon="cube" label={t("tools.playground.toolbarBlueprint")} onClick={onUploadBlueprint} />
    </div>
    {message && <span className="text-xs font-semibold" role="status">{message}</span>}
  </div>;
}

function MediaSyntaxSelect({ onInsertMedia }: { onInsertMedia: (preset: MediaPreset) => void }) {
  const { t } = useI18n();
  return (
    <select
      aria-label={t("tools.playground.toolbarMedia")}
      className="field max-w-full flex-1"
      defaultValue=""
      title={t("tools.playground.toolbarMedia")}
      onChange={(event) => {
        const preset = mediaPresets.find((item) => item.id === event.target.value);
        event.target.value = "";
        if (preset) onInsertMedia(preset);
      }}
    >
      <option value="">
        {t("tools.playground.mediaMenu")}
      </option>
      {mediaPresets.map((preset) => (
        <option key={preset.id} value={preset.id}>
          {t(preset.labelKey)}
        </option>
      ))}
    </select>
  );
}

function IconSyntaxSelect({ onInsertIcon }: { onInsertIcon: (template: string) => void }) {
  const { t } = useI18n();
  const detailsRef = useRef<HTMLDetailsElement | null>(null);

  useEffect(() => {
    function closeOnOutsideClick(event: MouseEvent) {
      if (detailsRef.current?.open && !detailsRef.current.contains(event.target as Node)) detailsRef.current.open = false;
    }
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, []);

  function insert(template: string) {
    if (detailsRef.current) detailsRef.current.open = false;
    onInsertIcon(template);
  }

  return (
    <details ref={detailsRef} className="relative" onKeyDown={event => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.preventDefault();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary
        className="button-secondary list-none"
        title={t("tools.playground.toolbarIcon")}
      >
        {t("tools.playground.iconMenu")}
      </summary>
      <div className="absolute left-0 top-full z-40 max-h-[min(32rem,70vh)] w-64 max-w-[70vw] overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--floating)] p-2 text-[var(--foreground)] shadow-[var(--shadow-floating)]">
        <IconPresetGroup label={t("tools.playground.adaptiveIcons")} presets={iconPresets.adaptive} onInsert={insert} />
        <IconPresetGroup label={t("tools.playground.singleIcons")} presets={iconPresets.single} onInsert={insert} />
      </div>
    </details>
  );
}

function IconPresetGroup({
  label,
  onInsert,
  presets,
}: {
  label: string;
  onInsert: (template: string) => void;
  presets: Array<{ labelKey: string; preview: string[]; template: string }>;
}) {
  const { t } = useI18n();
  return (
    <section className="mb-2 last:mb-0">
      <h3 className="px-2 py-1.5 text-xs font-bold text-[var(--muted)]">{label}</h3>
      {presets.map((preset) => (
        <button
          key={preset.template}
          className="focus-ring flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-[var(--panel-subtle)]"
          type="button"
          onClick={() => onInsert(preset.template)}
        >
          <span className="flex w-14 shrink-0 items-center justify-center gap-0.5" aria-hidden="true">
            {preset.preview.map((name) => (
              <Image key={name} unoptimized alt="" className="[image-rendering:pixelated]" height={22} src={`/mc-icons/icon-${name}.svg`} width={22} />
            ))}
          </span>
          <span>{t(preset.labelKey)}</span>
        </button>
      ))}
    </section>
  );
}

function MediaInsertModal({
  initialValue,
  onCancel,
  onInsert,
  preset,
}: {
  initialValue: string;
  onCancel: () => void;
  onInsert: (values: Record<MediaField, string>) => void;
  preset: MediaPreset;
}) {
  const { t } = useI18n();
  const [values, setValues] = useState<Record<MediaField, string>>(() => ({
    bilibili: preset.fields[0] === "bilibili" ? initialValue : "",
    geogebra: preset.fields[0] === "geogebra" ? initialValue : "",
    youtube: preset.fields[0] === "youtube" ? initialValue : "",
  }));
  const canInsert = preset.fields.every((field) => values[field].trim());

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (canInsert) onInsert(values);
  }


  return (
    <PickerDialog layout="form" aria-labelledby="media-insert-title" onDismiss={onCancel} className="max-w-xl">
      <form className="flex min-h-0 flex-col" onSubmit={submit}>
        <div className={dialogBody}>
        <h2 id="media-insert-title" className="text-lg font-bold">
          {t("tools.playground.mediaDialogTitle", { type: t(preset.labelKey) })}
        </h2>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("tools.playground.mediaDialogHint")}</p>
        <div className="mt-5 space-y-4">
          {preset.fields.map((field, index) => (
            <label key={field} className="block">
              <span className="mb-1.5 block text-sm font-bold">{t(`tools.playground.mediaField${capitalize(field)}`)}</span>
              <input
                autoFocus={index === 0}
                className="input focus-ring w-full"
                placeholder={t(`tools.playground.mediaPlaceholder${capitalize(field)}`)}
                value={values[field]}
                onChange={(event) => { const value = event.currentTarget.value; setValues(current => ({ ...current, [field]: value })); }}
              />
            </label>
          ))}
        </div>
        </div>
        <div className={dialogFooter}>
          <button className="button-secondary focus-ring" type="button" onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button className="button-primary focus-ring" disabled={!canInsert} type="submit">
            {t("tools.playground.insertMedia")}
          </button>
        </div>
      </form>
    </PickerDialog>
  );
}


function DrawioModal({ diagram, src, title }: { diagram: ReturnType<typeof useDiagramEditor>; src: string; title: string }) {
  const { t } = useI18n();
  const { closeDrawioEditor, drawioFrameRef, authorized, failed, attempt, setAuthorized, setFailed, retry } = diagram;
  return <PickerDialog layout="form" aria-label={title} className={authorized ? "h-[96dvh] max-w-none" : "max-w-lg"} dismissOnBackdrop={false} onDismiss={closeDrawioEditor}>
    <header className="flex flex-wrap items-center justify-between gap-2 p-3">
      <h2 className="font-bold">{title}</h2>
      <button className="button-secondary focus-ring" onClick={closeDrawioEditor} type="button">{t("common.close")}</button>
    </header>
    {!authorized ? <div className={dialogBody}>
      <p>{t("interaction.diagramConsent", { origin: DRAWIO_ORIGIN })}</p>
      <button type="button" className="button-primary focus-ring mt-4" onClick={() => setAuthorized(true)}>{t("interaction.continueDiagram")}</button>
    </div> : <>
      <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
        {failed && <p role="alert">{t("interaction.diagramError")}</p>}
        <button type="button" className="button-secondary focus-ring" onClick={retry}>{t("common.retry")}</button>
        <button type="button" className="button-secondary focus-ring" onClick={closeDrawioEditor}>{t("interaction.toSource")}</button>
      </div>
      {!failed && <iframe key={attempt} ref={drawioFrameRef} className="min-h-0 w-full flex-1 border-0 bg-white" onError={() => setFailed(true)}
        src={src}
        title={title}
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads"
      />}
    </>}
  </PickerDialog>;
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function drawioEditorUrl(locale: Locale) {
  // Closed mapping verified against draw.io Init.js mxLanguageMap.
  const languages: Record<Locale, string> = { "zh-CN": "zh", "zh-TW": "zh-tw", "en-US": "en", "de-DE": "de", "fr-FR": "fr", "es-ES": "es", "ja-JP": "ja", "ru-RU": "ru" };
  const params = new URLSearchParams({
    embed: "1",
    proto: "json",
    spin: "1",
    libraries: "1",
    saveAndExit: "1",
    noExitBtn: "0",
    ui: "atlas",
    lang: languages[locale],
  });
  return `${DRAWIO_ORIGIN}/?${params.toString()}`;
}

function findDrawioFence(markdown: string, selectionStart: number, selectionEnd: number) {
  const fencePattern = /```drawio\s*\n([\s\S]*?)\n```/g;
  let match: RegExpExecArray | null;
  while ((match = fencePattern.exec(markdown))) {
    const start = match.index;
    const end = match.index + match[0].length;
    const cursorInside = selectionStart >= start && selectionStart <= end;
    const selectionOverlaps = selectionStart <= end && selectionEnd >= start;
    if (cursorInside || selectionOverlaps) {
      return { start, end, xml: match[1].trim() };
    }
  }
  return null;
}

function cleanPlaygroundError(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message;
  return fallback;
}

function isRequestAbort(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";
}


function DraftComparison({ local, localTime, server }: { local: string; localTime: string; server: MarkdownDraftConflict }) {
  const { t, locale } = useI18n();
  const [notice, setNotice] = useState("");
  const rows = local.split("\n");
  const remote = server.content.split("\n");
  return <div className="min-w-0 w-full">
    <div className="grid grid-cols-2 gap-2 text-sm">
      {[[t("interaction.local"), localTime, rows, remote], [t("interaction.remote"), server.updatedAt, remote, rows]].map(([label, time, lines, other]) => (
        <section key={String(label)} className="min-w-0">
          <strong>{String(label)}</strong> · {time && new Date(String(time)).toLocaleString(locale)}
          <pre className="max-h-36 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{(lines as string[]).map((line, i) => line === other?.[i] ? line + "\n" : <mark key={i}>{line + "\n"}</mark>)}</pre>
        </section>
      ))}
    </div>
    <button className="focus-ring underline" type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(local); setNotice(t("interaction.copied")); }
      catch { setNotice(t("common.copyFailed")); }
    }}>{t("interaction.copyLocal")}</button> <span role="status">{notice}</span>
  </div>;
}
