"use client";

import { apiErrorMessage, type ReadFailure } from "../_lib/api-error.mts";
import { useDeadline } from "../_lib/use-deadline";
import { useI18n } from "../_lib/i18n-provider";

export function ReadError({ error, retry }: { error: ReadFailure; retry: () => void }) {
  const { t } = useI18n();
  const seconds = useDeadline(error.deadline);
  return <div className="my-4 flex flex-wrap items-center gap-3 rounded-lg bg-[var(--danger-soft)] p-3 text-[var(--danger)]">
    <span role="alert">{apiErrorMessage(error.cause, t, t("common.loadFailed"))}</span>
    <button type="button" className="button-secondary" onClick={retry} disabled={!!seconds}>
      {seconds ? t("common.retryIn", { seconds }) : t("common.retry")}
    </button>
  </div>;
}
