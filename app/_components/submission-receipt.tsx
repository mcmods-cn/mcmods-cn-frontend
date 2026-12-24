"use client";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";

type Receipt = { changeRequestId: string; reviewStatus: "pending" | "approved" };
const event = "submission-receipt";
function subscribe(listener: () => void) {
  window.addEventListener(event, listener);
  return () => window.removeEventListener(event, listener);
}
function read(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
function update(key: string, value: string | null) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(event));
  return true;
}
export function saveReceipt(userId: string | undefined, scope: string, { changeRequestId, reviewStatus }: Receipt) {
  if (!userId || !changeRequestId) return false;
  return update("mcmods:receipt:" + userId, JSON.stringify({ scope, changeRequestId, reviewStatus }));
}
export function SubmissionReceipt({ scope }: { scope: string }) {
  const { user } = useAuthSnapshot();
  const { t } = useI18n();
  const key = "mcmods:receipt:" + user?.id;
  const raw = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  if (!user || !raw) return null;
  let receipt: Receipt & { scope: string };
  try {
    receipt = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    receipt?.scope !== scope ||
    typeof receipt.changeRequestId !== "string" ||
    !["pending", "approved"].includes(receipt.reviewStatus)
  )
    return null;
  return (
    <aside className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 break-all rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
      <p role="status">
        {t(receipt.reviewStatus === "pending" ? "editorFlow.sent" : "editorFlow.publishedReceipt")} ·{" "}
        {t("editorFlow.receipt")} {receipt.changeRequestId}
      </p>
      <Link className="focus-ring underline" href="/user?section=drafts#drafts-completed">
        {t("editorFlow.completed")}
      </Link>
      <button type="button" className="button-secondary focus-ring" onClick={() => update(key, null)}>
        {t("common.close")}
      </button>
    </aside>
  );
}
