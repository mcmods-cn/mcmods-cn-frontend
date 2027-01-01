"use client";

import { Select, Textarea } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
import { ChangeEvent, DragEvent, RefObject, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { exceedsCommentTextLimit, maxCommentCharacters, maxCommentDraftUnits } from "../_lib/comment-text-limit.mts";
import { useTextareaSelection } from "../_lib/use-textarea-selection";
import { formatBytes, uploadUserFileToOSS } from "../_lib/oss-upload";
import { MarkdownRenderer } from "./markdown-renderer";
import { StickerPicker } from "./sticker-picker";

export type CommentEditorAttachment = {
  id: string;
  name: string;
  contentType: string;
  sizeBytes: number;
};

export type FailedAttachment = { file: File; key: string; error: string };
type PendingUpload = {
  file: File;
  key: string;
  name: string;
  sizeBytes: number;
  progress: number;
  error?: string;
};

type CommentMarkdownEditorProps = {
  value: string;
  onChange: (value: string) => void;
  token: string;
  attachments: CommentEditorAttachment[];
  onAttachmentsChange: (attachments: CommentEditorAttachment[]) => void;
  failed?: FailedAttachment[];
  onFailuresChange?: (items: FailedAttachment[]) => void;
  onError: (message: string) => void;
  onUploadingChange?: (uploading: boolean) => void;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  placeholder?: string;
  disabled?: boolean;
};

const maxCommentAttachments = 5;

export function CommentMarkdownEditor({
  value,
  onChange,
  token,
  attachments,
  onAttachmentsChange,
  onError, failed, onFailuresChange,
  onUploadingChange,
  inputRef,
  placeholder,
  disabled = false,
}: CommentMarkdownEditorProps) {
  const { t } = useI18n();
  const localInputRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = inputRef ?? localInputRef;
  const selectAfterChange = useTextareaSelection(textareaRef);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeAttachments = useRef(attachments);
  const uploadInFlight = useRef<AbortController | null>(null);
  const resetUploadState = useEffectEvent(() => onUploadingChange?.(false));
  useEffect(() => {
    resetUploadState();
    return () => uploadInFlight.current?.abort();
  }, []);
  useLayoutEffect(() => { activeAttachments.current = attachments; }, [attachments]);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [rejectedInsertion, setRejectedInsertion] = useState(false);
  const lengthMessageID = useId();
  const hintId = useId();
  const previousSelection = useRef({ start: 0, end: 0 });
  const overLimit = exceedsCommentTextLimit(value);
  const showLengthMessage = overLimit || rejectedInsertion;
  const [dragging, setDragging] = useState(false);
  const [uploads, setUploads] = useState<PendingUpload[]>(() => (failed ?? []).map(item => ({ ...item, name: item.file.name, sizeBytes: item.file.size, progress: 0 })));
  const queue = useRef<PendingUpload[]>([]);
  const syncFailures = useEffectEvent(() => onFailuresChange?.(uploads.flatMap(({ file, key, error }) => error ? [{ file, key, error }] : [])));
  useEffect(() => { syncFailures(); }, [uploads]);
  const uploading = uploads.some((item) => !item.error && item.progress < 100);

  function updateText(next: string, selectionStart: number, selectionEnd = selectionStart) {
    if (next.length > maxCommentDraftUnits || exceedsCommentTextLimit(next)) {
      setRejectedInsertion(true);
      const input = textareaRef.current;
      if (input) selectAfterChange(value, input.selectionStart, input.selectionEnd);
      return;
    }
    setRejectedInsertion(false);
    selectAfterChange(next, selectionStart, selectionEnd);
    onChange(next);
  }

  function rememberSelection(input: HTMLTextAreaElement) {
    previousSelection.current = { start: input.selectionStart, end: input.selectionEnd };
  }

  function changeDraft(input: HTMLTextAreaElement) {
    if (input.value.length > maxCommentDraftUnits) {
      input.value = value;
      input.setSelectionRange(previousSelection.current.start, previousSelection.current.end);
      setRejectedInsertion(true);
      return;
    }
    setRejectedInsertion(false);
    onChange(input.value);
  }

  function wrapSelection(prefix: string, suffix: string, fallback: string) {
    const input = textareaRef.current;
    const start = input?.selectionStart ?? value.length;
    const end = input?.selectionEnd ?? start;
    const selected = value.slice(start, end) || fallback;
    const replacement = `${prefix}${selected}${suffix}`;
    const next = `${value.slice(0, start)}${replacement}${value.slice(end)}`;
    updateText(next, start + prefix.length, start + prefix.length + selected.length);
  }

  function applyTextSize(level: string) {
    const input = textareaRef.current;
    const selectionStart = input?.selectionStart ?? value.length;
    const selectionEnd = input?.selectionEnd ?? selectionStart;
    const lineStart = value.lastIndexOf("\n", Math.max(0, selectionStart - 1)) + 1;
    const nextBreak = value.indexOf("\n", selectionEnd);
    const lineEnd = nextBreak === -1 ? value.length : nextBreak;
    const selectedLines = value.slice(lineStart, lineEnd);
    const prefix = level === "large" ? "## " : level === "medium" ? "### " : level === "small" ? "#### " : "";
    const replacement = selectedLines.split("\n").map((line) => `${prefix}${line.replace(/^#{1,6}\s+/, "")}`).join("\n");
    updateText(`${value.slice(0, lineStart)}${replacement}${value.slice(lineEnd)}`, lineStart, lineStart + replacement.length);
  }

  async function uploadFiles(files: File[], retry?: PendingUpload) {
    if (!token || disabled || !files.length) return;
    const available = Math.max(0, maxCommentAttachments - activeAttachments.current.length - uploads.length + (retry ? 1 : 0));
    const accepted = files.slice(0, available).map(file => ({
      key: globalThis.crypto.randomUUID(), file, name: file.name, sizeBytes: file.size, progress: 0,
    }));
    if (accepted.length !== files.length) onError(t("mods.comments.editor.attachmentLimit", { count: maxCommentAttachments }));
    if (!accepted.length) return;
    queue.current.push(...accepted);
    setUploads(current => [...current.filter(item => item !== retry), ...accepted]);
    if (uploadInFlight.current) return;
    const request = new AbortController();
    uploadInFlight.current = request;
    onUploadingChange?.(true);
    try {
      while (queue.current.length && !request.signal.aborted) {
        const { key, file } = queue.current.shift()!;
        try {
          const result = await uploadUserFileToOSS(file, token, "comment", (loaded, total) => {
            const progress = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
            setUploads((current) => current.map((item) => item.key === key ? { ...item, progress } : item));
          }, request.signal);
          if (request.signal.aborted) break;
          const attachment: CommentEditorAttachment = {
            id: result.id,
            name: result.sourceOriginalName || result.originalName || file.name,
            contentType: result.contentType || file.type || "application/octet-stream",
            sizeBytes: result.sourceSizeBytes ?? result.sizeBytes ?? file.size,
          };
          const nextAttachments = activeAttachments.current.some((item) => item.id === attachment.id) ? activeAttachments.current : [...activeAttachments.current, attachment];
          activeAttachments.current = nextAttachments;
          onAttachmentsChange(nextAttachments);
          setUploads((current) => current.filter((item) => item.key !== key));
        } catch (error) {
          if (request.signal.aborted) break;
          const message = error instanceof Error ? error.message : t("mods.comments.editor.uploadFailed");
          setUploads((current) => current.map((item) => item.key === key ? { ...item, error: message, progress: 0 } : item));
          onError(`${file.name}: ${message}`);
        }
      }
    } finally {
      uploadInFlight.current = null;
      if (!request.signal.aborted) onUploadingChange?.(false);
    }
  }

  function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    void uploadFiles(Array.from(event.target.files ?? []));
    event.target.value = "";
  }

  function dropFiles(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    void uploadFiles(Array.from(event.dataTransfer.files));
  }

  return (
    <div
      className={`min-w-0 rounded-lg border bg-[var(--panel-subtle)] ${dragging ? "border-[var(--accent)]" : "border-[var(--line)]"}`}
      onDragEnter={(event) => { event.preventDefault(); if (!disabled) setDragging(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false); }}
      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }}
      onDrop={dropFiles}
    >
      <div className="focus-scroll flex min-w-0 items-center justify-between gap-2 overflow-x-auto overscroll-x-contain border-b border-[var(--line)] [scrollbar-width:thin]">
        <div className="flex shrink-0 items-center gap-1">
          <StickerPicker disabled={disabled || mode === "preview"} inputRef={textareaRef} value={value} onInsert={updateText} />
          <Select name="heading" density="compact"
            aria-label={t("mods.comments.editor.fontSize")}
            className="sort-select w-auto"
            defaultValue=""
            disabled={disabled || mode === "preview"}
            onChange={(event) => { applyTextSize(event.target.value); event.target.value = ""; }}
          >
            <option disabled value="">{t("mods.comments.editor.fontSize")}</option>
            <option value="body">{t("mods.comments.editor.bodyText")}</option>
            <option value="large">{t("mods.comments.editor.largeText")}</option>
            <option value="medium">{t("mods.comments.editor.mediumText")}</option>
            <option value="small">{t("mods.comments.editor.smallText")}</option>
          </Select>
          <IconButton icon="bold" label={t("mods.comments.editor.bold")} disabled={disabled || mode === "preview"} onClick={() => wrapSelection("**", "**", t("mods.comments.editor.selectedText"))} />
          <IconButton icon="italic" label={t("mods.comments.editor.italic")} disabled={disabled || mode === "preview"} onClick={() => wrapSelection("*", "*", t("mods.comments.editor.selectedText"))} />
          <IconButton icon="strike" label={t("mods.comments.editor.strike")} disabled={disabled || mode === "preview"} onClick={() => wrapSelection("~~", "~~", t("mods.comments.editor.selectedText"))} />
          <IconButton icon="code" label={t("mods.comments.editor.code")} disabled={disabled || mode === "preview"} onClick={() => wrapSelection("`", "`", t("mods.comments.editor.selectedText"))} />
          <IconButton icon="link" label={t("mods.comments.editor.link")} disabled={disabled || mode === "preview"} onClick={() => wrapSelection("[", "](https://)", t("mods.comments.editor.linkText"))} />
          <IconButton icon="attach" label={t("mods.comments.editor.attachFile")} disabled={disabled} onClick={() => fileInputRef.current?.click()} />
          <input hidden name="attachments" aria-label={t("mods.comments.editor.attachFile")} disabled={disabled} multiple ref={fileInputRef} type="file" onChange={chooseFiles} />
        </div>
        <div className="flex gap-1" role="group" aria-label={t("mods.comments.editor.mode")}>
          <IconButton icon="edit" label={t("mods.comments.editor.edit")} pressed={mode === "edit"} onClick={() => setMode("edit")} />
          <IconButton icon="eye" label={t("mods.comments.editor.preview")} pressed={mode === "preview"} disabled={overLimit} onClick={() => setMode("preview")} />
        </div>
      </div>

      {mode === "edit" ? (
        <div className="relative p-2">
          <Textarea name="comment" autoComplete="off" ref={textareaRef}
            aria-label={t("mods.comments.title")} disabled={disabled}
            aria-describedby={showLengthMessage ? `${hintId} ${lengthMessageID}` : hintId}
            aria-invalid={overLimit || undefined}
            placeholder={placeholder}
            required
            value={value}
            onSelect={(event) => rememberSelection(event.currentTarget)}
            onBeforeInput={(event) => rememberSelection(event.currentTarget)}
            onChange={(event) => changeDraft(event.currentTarget)}
          />
          {dragging ? <div className="pointer-events-none absolute inset-2 grid place-items-center rounded-md border-2 border-dashed border-[var(--accent)] bg-[var(--panel)]/95 text-sm font-black text-[var(--accent)]">{t("mods.comments.editor.dropFiles")}</div> : null}
        </div>
      ) : (
        <div className="markdown-preview min-h-24 p-2 text-sm leading-6">
          <MarkdownRenderer commentFloorLinks emptyText={t("mods.comments.editor.previewEmpty")} markdown={value} />
        </div>
      )}

      {showLengthMessage ? <p className="px-4 py-2 text-sm text-[var(--red)]" id={lengthMessageID} role="alert">{t("commentFeedback.bodyLimit", { count: maxCommentCharacters })}</p> : null}

      {(attachments.length > 0 || uploads.length > 0) ? (
        <div className="grid gap-2 border-t border-[var(--line)] p-3" aria-live="polite">
          {attachments.map((attachment) => (
            <div className="flex items-center justify-between gap-3 rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-2" key={attachment.id}>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">{attachment.name}</p>
                <p className="text-xs text-[var(--muted)]">{formatBytes(attachment.sizeBytes)} · {isAutomaticLogAttachment(attachment.name) ? t("mods.comments.editor.logViewer") : t("mods.comments.editor.downloadableFile")}</p>
              </div>
              <button className="focus-ring shrink-0 text-xs font-bold text-[var(--red)] hover:underline" type="button" disabled={disabled} onClick={() => {
                activeAttachments.current = activeAttachments.current.filter((item) => item.id !== attachment.id);
                onAttachmentsChange(activeAttachments.current);
              }}>{t("common.delete")}</button>
            </div>
          ))}
          {uploading && <p role="status">{t("interaction.queue", { count: uploads.filter(item => !item.error).length })}</p>}
          {uploads.map((upload) => (
            <div className="rounded-md border border-[var(--line)] bg-[var(--panel)] px-3 py-2" key={upload.key}>
              <div className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0 truncate font-bold">{upload.name}</span><span className={upload.error ? "text-[var(--red)]" : "text-[var(--muted)]"}>{upload.error || `${upload.progress}%`}</span></div>
              {!upload.error ? <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--line)]"><div role="progressbar" aria-label={upload.name} aria-valuenow={upload.progress} className="ui-progress" style={{ transform: `scaleX(${upload.progress / 100})` }} /></div> : null}
              {upload.error && <button type="button" className="button-secondary focus-ring" disabled={disabled} onClick={() => void uploadFiles([upload.file], upload)}>{t("common.retry")}</button>}
              {upload.error ? <button className="mt-1 text-xs font-bold text-[var(--red)] hover:underline" type="button" onClick={() => setUploads((current) => current.filter((item) => item.key !== upload.key))}>{t("common.delete")}</button> : null}
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 px-2 pb-2 text-xs leading-4 text-[var(--muted)]">
        <span id={hintId}>{t("mods.comments.markdownHint")}</span>
        <span>{t("mods.comments.editor.dropHint")}</span>
      </div>
    </div>
  );
}

export function isAutomaticLogAttachment(fileName: string) {
  const normalized = fileName.normalize("NFC");
  const lower = normalized.toLocaleLowerCase();
  return lower.endsWith(".log") || lower.endsWith(".zip") && normalized.includes("错误报告");
}
