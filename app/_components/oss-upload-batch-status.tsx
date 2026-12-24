"use client";

import type { OSSUploadBatchTask } from "../_lib/oss-upload-batch.mts";
import { useI18n } from "../_lib/i18n-provider";

export function OSSUploadBatchStatus({
  busy,
  onRetry,
  onRemove,
  tasks,
}: {
  busy: boolean;
  onRemove?: (key:string)=>void;
  onRetry: (key: string) => void;
  tasks: Array<Pick<OSSUploadBatchTask<unknown>, "error" | "key" | "name" | "stage" | "uploadedFileId">>;
}) {
  const { t } = useI18n();
  if (!tasks.length) return null;
  const uploaded = tasks.filter((task) => task.stage === "uploaded");
  const failed = (task: (typeof tasks)[number]) => Number(task.stage === "failed" || task.stage === "invalid");
  const remaining = tasks.filter((task) => task.stage !== "uploaded").sort((a, b) => failed(b) - failed(a));
  return (
    <>
      <ul className="mt-3 grid gap-2" aria-label={t("uploadBatch.title")}>
        {remaining.map((task) => (
          <li className="rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] p-3 text-sm" key={task.key}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="min-w-0 truncate">{task.name}</strong>
              <span
                className={
                  task.stage === "failed" || task.stage === "invalid"
                    ? "font-bold text-[var(--red)]"
                    : "text-[var(--muted)]"
                }
              >
                {t(`uploadBatch.status.${task.stage}`)}
              </span>
            </div>
            {task.error ? <p className="mt-1 text-[var(--red)]">{task.error}</p> : null}
            {onRemove&&failed(task)>0&&<button className="button-secondary focus-ring mt-2" type="button" disabled={busy} onClick={()=>onRemove(task.key)}>{t("common.delete")} {task.name}</button>}
            {task.stage === "failed" ? (
              <button className="button-secondary mt-2" disabled={busy} type="button" onClick={() => onRetry(task.key)}>
                {t("common.retry")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {uploaded.length > 0 && (
        <details className="text-sm">
          <summary className="focus-ring cursor-pointer">
            {t("editorFlow.uploaded", { count: uploaded.length })} · {t("editorFlow.fileIds")}
          </summary>
          {uploaded.map((task) => (
            <p key={task.key} className="break-all">
              {task.name} <code>{task.uploadedFileId}</code>
            </p>
          ))}
        </details>
      )}
    </>
  );
}
