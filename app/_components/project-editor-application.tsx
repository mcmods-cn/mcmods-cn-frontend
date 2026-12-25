"use client";

import { IconButton } from "./ui/icon-button";
import { PickerDialog } from "./picker-dialog";
import { apiErrorMessage } from "../_lib/api-error.mts";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { useOwnedFileUpload } from "./use-owned-file-upload";
import { useI18n } from "../_lib/i18n-provider";
import { formatBytes } from "../_lib/oss-upload";
import { FileDropZone } from "./file-drop-zone";
import { useProofSession, type ProofDraft } from "./use-proof-session";
import { OSSUploadBatchStatus } from "./oss-upload-batch-status";

export type ProjectEditorApplication = {
  revision?: string;
  id: string;
  targetType: string;
  targetId: string;
  targetName: string;
  targetUrl: string;
  userId: string;
  username: string;
  proofMarkdown: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  reviewNote: string;
  attachmentCount: number;
  attachments: Array<{ id: string; originalName: string; sizeBytes: number }>;
  createdAt: string;
  reviewedAt?: string;
};

type ProjectEditorApplicationButtonProps = {
  canEdit: boolean;
  projectId: string;
  projectName: string;
  projectType: string;
  returnPath: string;
};

export function ProjectEditorApplicationButton({
  canEdit,
  projectId,
  projectName,
  projectType,
  returnPath,
}: ProjectEditorApplicationButtonProps) {
  const { generation, token, user } = useAuthSnapshot();
  const { t } = useI18n();

  if (canEdit) return null;
  if (!user || !token) {
    return (
      <Link className="button-secondary focus-ring" href={`/login?next=${encodeURIComponent(returnPath)}`}>
        {t("mods.applications.applyEditor")}
      </Link>
    );
  }
  if (!hasPermission(user, "project.editor.apply")) return null;
  return (
    <ApplicationSession
      key={JSON.stringify([generation, user.id, token, projectType, projectId])}
      {...{ projectId, projectName, projectType, token }}
    />
  );
}

type ApplicationTarget = Pick<ProjectEditorApplicationButtonProps, "projectId" | "projectName" | "projectType"> & {
  token: string;
};
function ApplicationSession(props: ApplicationTarget) {
  const { t } = useI18n();
  const [draft, retain] = useState<ProofDraft>();
  const [revision, resetForm] = useState(0);
  const [latest, setLatest] = useState<ProjectEditorApplication>();
  const [state, setState] = useState<"closed" | "loading" | "error" | "ready">("closed");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function check() {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setState("loading");
    try {
      const page = await apiRequest<{ items: ProjectEditorApplication[] }>(
        `/api/v1/projects/${encodeURIComponent(props.projectType)}/${encodeURIComponent(props.projectId)}/editor-applications?limit=1`,
        { signal: controller.signal },
        props.token,
      );
      if (controller.signal.aborted) return;
      setLatest(page.items[0]);
      setState("ready");
    } catch {
      if (!controller.signal.aborted) setState("error");
    }
  }
  return (
    <>
      <button
        className="button-secondary focus-ring"
        type="button"
        disabled={state === "loading"}
        onClick={() => void check()}
      >
        {t(state === "loading" ? "common.loading" : "mods.applications.applyEditor")}
      </button>
      {state === "error" && (
        <div role="alert">
          {t("common.loadFailed")}{" "}
          <button type="button" className="button-secondary focus-ring" onClick={() => void check()}>
            {t("common.retry")}
          </button>
        </div>
      )}
      {state === "ready" && (
        <ProjectEditorApplicationDialog
          key={revision}
          {...props}
          onReuse={(next) => {
            retain(next);
            resetForm((value) => value + 1);
          }}
          latest={latest}
          draft={draft}
          retain={retain}
          onRefresh={check}
          onClose={() => setState("closed")}
        />
      )}
    </>
  );
}

function ProjectEditorApplicationDialog({
  projectId,
  projectName,
  projectType,
  token,
  onClose,
  latest,
  draft,
  retain,
  onRefresh,
  onReuse,
}: {
  onReuse?: (next: ProofDraft) => void;
  latest?: ProjectEditorApplication;
  draft?: ProofDraft;
  retain?: (draft?: ProofDraft) => void;
  onRefresh?: () => void;
  projectId: string;
  projectName: string;
  projectType: string;
  token: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const ownedFiles = useOwnedFileUpload(token);
  const pending = latest?.status === "pending";
  const base = `/api/v1/projects/${encodeURIComponent(projectType)}/${encodeURIComponent(projectId)}/editor-applications`;
  const applicationPath = base + "/" + encodeURIComponent(latest?.id ?? "");
  const {
    proofMarkdown,
    setProofMarkdown,
    proof,
    files: attachments,
    uploadTasks,
    uploading,
    submitting,
    submittedSuccessfully,
    validProof,
    closeDialog,
    discard,
    remove: removeAttachment,
    addFiles,
    processFiles,
    send,
    message,
    setMessage,
  } = useProofSession({
    limit: 10,
    initial: draft ?? (pending ? { text: latest.proofMarkdown, files: latest.attachments ?? [], tasks: [] } : undefined),
    onClose,
    retain,
    upload: (file) => ownedFiles.upload(file, "project-editor-application"),
  });
  const [correcting, setCorrecting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [receipt, setReceipt] = useState<ProjectEditorApplication>();
  async function withdraw() {
    if (!pending || withdrawing || !latest.revision || !window.confirm(t("editorFlow.confirmWithdraw"))) return;
    setWithdrawing(true);
    try {
      await apiRequest(applicationPath, {
        method: "PATCH", signal: ownedFiles.signal(),
        body: JSON.stringify({ action: "withdraw", revision: latest.revision }),
      }, token);
      retain?.();
      onRefresh?.();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) onRefresh?.();
      else setMessage(apiErrorMessage(error, t, t("mods.applications.submitFailed")));
    } finally { setWithdrawing(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending && (!correcting || !latest.revision)) return;
    return send(
      (attachmentIds) =>
        apiRequest<ProjectEditorApplication>(
          pending ? applicationPath : base,
          {
            method: pending ? "PATCH" : "POST",
            signal: ownedFiles.signal(),
            body: JSON.stringify({ proofMarkdown: proof, attachmentIds, ...(pending && { action: "correct", revision: latest.revision }) }),
          },
          token,
        ),
      (result) => {
        setReceipt(result);
        setMessage(t("mods.applications.submitted"));
      },
      (error) => {
        if (error instanceof ApiError && error.status === 409 && onRefresh) {
          retain?.({ text: proofMarkdown, files: attachments, tasks: uploadTasks });
          onRefresh();
          return;
        }
        setMessage(apiErrorMessage(error, t, t("mods.applications.submitFailed")));
      },
    );
  }

  return (
    <PickerDialog
      aria-label={t("mods.applications.editorTitle")}
      className="p-4 backdrop:bg-black/45"
      onDismiss={() => { if (!withdrawing) closeDialog(); }}
    >
      <form
        className="surface max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-lg border border-[var(--line)] p-5 shadow-2xl"
        onSubmit={submit}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">{t("mods.applications.editorTitle")}</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">{projectName}</p>
          </div>
          <button
            className="button-secondary focus-ring"
            type="button"
            disabled={uploading || submitting || withdrawing}
            onClick={closeDialog}
          >
            {t("common.close")}
          </button>
        </div>
        {latest && !receipt && (
          <section className="my-3 space-y-2 [overflow-wrap:anywhere]">
            <h3 className="font-bold">
              {t("editorFlow.application" + latest.status)} · {latest.id}
            </h3>
            <p>{new Date(latest.createdAt).toLocaleString()}</p>
            {latest.reviewNote && (
              <p>
                {t("editorFlow.reviewNote")} {latest.reviewNote}
              </p>
            )}
            <p className="whitespace-pre-wrap">{latest.proofMarkdown}</p>
            <p>
              {t("mods.applications.attachments")} ({latest.attachmentCount})
            </p>
            {latest.attachments?.map((file) => (
              <p key={file.id}>
                {file.originalName} · {formatBytes(file.sizeBytes)}
              </p>
            ))}
            {pending ? (
              <>
                <p>{t("editorFlow.pendingApplication")}</p>
                {!correcting && <div className="flex flex-wrap gap-2">
                  <button type="button" className="button-secondary focus-ring" disabled={withdrawing} onClick={onRefresh}>
                    {t("common.refresh")}
                  </button>
                  {latest.revision && <>
                    <button type="button" className="button-secondary focus-ring" disabled={withdrawing} onClick={() => setCorrecting(true)}>
                      {t("editorFlow.correctApplication")}
                    </button>
                    <button type="button" className="button-secondary focus-ring" disabled={withdrawing} onClick={() => void withdraw()}>
                      {t("editorFlow.withdrawApplication")}
                    </button>
                  </>}
                </div>}
                {!correcting && message && <p role="alert">{message}</p>}
              </>
            ) : (
              <button
                type="button"
                className="button-secondary focus-ring"
                disabled={uploading || submitting}
                onClick={() => {
                  if (
                    (proofMarkdown || attachments.length || uploadTasks.length) &&
                    !window.confirm(t("common.discardChangesConfirm"))
                  )
                    return;
                  onReuse?.({ text: latest.proofMarkdown, files: latest.attachments ?? [], tasks: [] });
                }}
              >
                {t("editorFlow.reuseProof")}
              </button>
            )}
          </section>
        )}
        {(!pending || correcting) && (
          <>
            <fieldset disabled={uploading || submitting || submittedSuccessfully} className="min-w-0">
              <label className="mt-5 block">
                <span className="mb-1.5 block text-sm font-bold">{t("mods.applications.proof")}</span>
                <textarea
                  className="field min-h-40 resize-y"
                  required
                  aria-invalid={!!proofMarkdown && (!proof || Array.from(proof).length > 10000)}
                  value={proofMarkdown}
                  placeholder={t("mods.applications.editorProofPlaceholder")}
                  onChange={(event) => setProofMarkdown(event.target.value)}
                />
              </label>
              <div className="mt-4">
                <span className="block text-sm font-bold">{t("mods.applications.attachments")}</span>
                <FileDropZone
                  accept=""
                  className="mt-2 min-h-28 p-4"
                  disabled={uploading || submitting || submittedSuccessfully || attachments.length >= 10}
                  hint={`${attachments.length} / 10 · ${t("mods.applications.attachments")}`}
                  multiple
                  title={uploading ? t("mods.applications.uploading") : t("mods.applications.addAttachments")}
                  onFiles={(files) => void addFiles(files)}
                />
                <OSSUploadBatchStatus
                  onRemove={removeAttachment}
                  busy={uploading || submitting || submittedSuccessfully}
                  tasks={uploadTasks}
                  onRetry={(key) => void processFiles(uploadTasks, key)}
                />
                <div className="mt-3 grid gap-2">
                  {attachments.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-[var(--line)] px-3 py-2 text-sm"
                    >
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {item.originalName} · {formatBytes(item.sizeBytes)}
                      </span>
                      <IconButton icon="trash" tone="danger" label={t("common.delete")} onClick={() => window.confirm(t("editorFlow.confirmDelete")) && removeAttachment(item.id)} />
                    </div>
                  ))}
                </div>
              </div>
            </fieldset>
            {message ? (
              <p role="status" className="mt-4 rounded-md border border-[var(--line)] p-3 text-sm font-bold">
                {message}
                {receipt && (
                  <span className="block break-all">
                    {t("editorFlow.application" + receipt.status)} · {receipt.id}
                  </span>
                )}
              </p>
            ) : null}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                className="button-secondary focus-ring"
                type="button"
                disabled={uploading || submitting}
                onClick={closeDialog}
              >
                {t("common.cancel")}
              </button>
              <button
                className="button-primary focus-ring"
                disabled={!validProof || submitting || uploading || submittedSuccessfully}
                type="submit"
              >
                {submitting ? t("mods.submission.actions.submitting") : t("mods.applications.submit")}
              </button>
              {!submittedSuccessfully && (proofMarkdown || uploadTasks.length > 0 || attachments.length > 0) && (
                <button
                  className="button-secondary focus-ring"
                  type="button"
                  disabled={uploading || submitting}
                  onClick={discard}
                >
                  {t("editorFlow.discard")}
                </button>
              )}
            </div>
          </>
        )}
      </form>
    </PickerDialog>
  );
}
