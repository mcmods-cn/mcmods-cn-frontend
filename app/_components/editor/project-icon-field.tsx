"use client";

import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Image from "next/image";
import { ApiError, apiErrorMessage } from "../../_lib/api-error.mts";
import { uploadBoundFile } from "../../_lib/oss-upload";
import { type ProjectIssue, requestReference } from "../../_lib/project-submission.mts";
import { useI18n } from "../../_lib/i18n-provider";
import { SquareImageCropDialog, type SquareCropOutput } from "../square-image-crop-dialog";
import { Button } from "../ui/controls";
import { Icon } from "../ui/icon";
import { IconButton } from "../ui/icon-button";
import { FilePreview } from "./file-preview";

type PendingIcon = { file: File; preview: string; source: string };
type Props = {
  token: string;
  source: string;
  identity: string;
  fileId: string;
  url: string;
  external: boolean;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setStaged: (value: boolean) => void;
  commit: (identity: string, id?: string, url?: string) => void;
  issue?: ProjectIssue;
  blocked: boolean;
  onClear: () => void;
};

export function ProjectIconField({ token, source, identity, fileId, url, external, busy, setBusy, setStaged, commit,
  issue, blocked, onClear }: Props) {
  const { t } = useI18n();
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const active = useRef<AbortController | null>(null);
  const discardReceipt = useRef<(() => void) | undefined>(undefined);
  const [cropFile, setCropFile] = useState<File>();
  const [pending, setPending] = useState<PendingIcon>();
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [delay, setDelay] = useState(0);
  const [uploadDisabled, setUploadDisabled] = useState(false);
  const disabled = uploadDisabled || Boolean(issue?.storageDisabled);
  const notice = error || issue?.text;

  useEffect(() => () => { active.current?.abort(); }, []);
  useEffect(() => () => { if (pending) URL.revokeObjectURL(pending.preview); }, [pending]);
  useEffect(() => {
    if (!delay) return;
    const timer = window.setTimeout(() => setDelay(delay - 1), 1000);
    return () => clearTimeout(timer);
  }, [delay]);
  useEffect(() => {
    if (!notice || busy) return;
    trigger.current?.focus({ preventScroll: true });
    trigger.current?.closest("section")?.scrollIntoView({ block: "center", behavior: "instant" });
  }, [notice, busy]);

  function discard() {
    active.current?.abort();
    active.current = null;
    discardReceipt.current?.();
    discardReceipt.current = undefined;
    setBusy(false);
    setStaged(false);
    setPending(undefined);
    setUploadDisabled(false);
    setError("");
    trigger.current?.focus();
  }

  async function upload(item: PendingIcon) {
    if (active.current || delay) return;
    const controller = active.current = new AbortController();
    const { signal } = controller;
    setBusy(true);
    setProgress(0);
    setError("");
    try {
      const record = await uploadBoundFile(item.file, token, {
        root: "/api/v1/users/me/oss/uploads", source: item.source, category: item.source, signal,
        onReceipt: discard => { if (!signal.aborted) discardReceipt.current = discard; },
        onProgress: (loaded, total) => { if (!signal.aborted && total) setProgress(Math.round(loaded * 100 / total)); },
      });
      signal.throwIfAborted();
      if (!record.id || !record.storageUrl) throw new Error("Missing upload reference");
      commit(record.storageUrl, record.id, record.accessUrl);
      discardReceipt.current = undefined;
      setStaged(false);
      setPending(undefined);
      setUploadDisabled(false);
      onClear();
    } catch (reason) {
      if (signal.aborted) return;
      if (reason instanceof ApiError) {
        setDelay(reason.retryAfter);
        setUploadDisabled(reason.code === "OSS_STORAGE_DISABLED");
      }
      setError(apiErrorMessage(reason, t, t("editorFlow.uploadConnection")) +
        (reason instanceof ApiError ? requestReference(reason, t) : ""));
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  function confirmCrop(output: SquareCropOutput) {
    const file = output.files.get(128);
    if (!file) { URL.revokeObjectURL(output.previewUrl); return; }
    discard();
    setCropFile(undefined);
    const item = { file, source, preview: output.previewUrl };
    setStaged(true);
    setPending(item);
    void upload(item);
  }

  function remove(submit: boolean) {
    if (!window.confirm(t(submit ? "editorFlow.confirmWithoutIcon" : "editorFlow.confirmRemoveIcon"))) return;
    const form = trigger.current?.form;
    // Update React's draft before the native submit event runs validation.
    flushSync(() => {
      discard();
      commit("");
      onClear();
    });
    if (submit) form?.requestSubmit();
  }

  return <section className="editor-icon" aria-labelledby={id} data-field="iconUrl">
    <div className="editor-icon-preview">
      {pending ? <Image alt={t("editorFlow.cropPreview")} width={128} height={128} src={pending.preview} unoptimized />
        : identity ? <FilePreview className="h-full w-full object-contain" token={token} fileId={fileId} source={url}
          alt={t("mods.submission.fields.icon")} /> : <Icon name="image" size={20} />}
    </div>
    <div className="grid min-w-0 gap-2">
      <h3 id={id}>{t("mods.submission.fields.icon")}</h3>
      {pending && <p role="status" className="text-sm text-[var(--warning)]">{t("editorFlow.replacement")}</p>}
      {!pending && !notice && <p className="text-sm text-[var(--muted)]" id={id + "-hint"}>
        {fileId && !pending ? t("editorFlow.iconUploaded") : external && identity ? t("editorFlow.iconExternal")
          : external ? t("editorFlow.iconRemoved") : t("mods.submission.hints.icon")}
      </p>}
      {busy && <progress aria-label={t("mods.submission.actions.uploadingIcon")} max={100} value={progress} />}
      {notice && <p id={id + "-error"} className="editor-error" role="alert">{notice}</p>}
      {delay > 0 && <span role="status">{t("editorFlow.waitSeconds", { seconds: delay })}</span>}
      <div className="flex flex-wrap items-center gap-2">
        {!disabled && <Button ref={trigger} aria-describedby={id + (notice ? "-error" : "-hint")} aria-invalid={notice ? true : undefined}
          onClick={() => picker.current?.click()} disabled={!!delay}>
          <Icon name="image" />{t(pending || identity ? "editorFlow.replaceIcon" : "mods.submission.actions.uploadIcon")}
        </Button>}
        <input hidden disabled={disabled} type="file" ref={picker} aria-label={t("mods.submission.actions.uploadIcon")}
          accept="image/png,image/webp,image/jpeg" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) {
              if (busy) discard();
              setCropFile(file);
            }
          }} />
        {pending ? <>
          {!busy && !disabled && <IconButton label={t("common.retry")} icon="refresh" disabled={!!delay} onClick={() => void upload(pending)} />}
          <IconButton icon="close" label={t("editorFlow.discardUpload")} ref={disabled ? trigger : undefined}
            aria-describedby={disabled ? id + "-error" : undefined} onClick={() => {
              flushSync(discard);
              trigger.current?.focus();
            }} />
        </> : identity && <>
          {issue?.retryable && <Button disabled={blocked} onClick={() => trigger.current?.form?.requestSubmit()}>{t("common.retry")}</Button>}
          {issue?.removable ? <Button disabled={blocked} ref={disabled ? trigger : undefined}
            aria-describedby={id + "-error"} onClick={() => remove(true)}>{t("editorFlow.withoutIcon")}</Button>
            : <IconButton icon="trash" ref={disabled ? trigger : undefined} tone="danger"
              label={t("editorFlow.removeIcon")} onClick={() => remove(false)} />}
        </>}
      </div>
    </div>
    <SquareImageCropDialog file={cropFile} minimumSize={128} outputSizes={[128]}
      onCancel={() => setCropFile(undefined)} onConfirm={confirmCrop} />
  </section>;
}
