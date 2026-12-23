"use client";

import { useCallback, useState } from "react";
import { draftRevisionConflict } from "../_lib/auto-draft-save-state";
import type { AutoDraftStatus, DraftRestoreChoice } from "../_lib/use-auto-draft";
import { useI18n } from "../_lib/i18n-provider";

export function DraftAutosaveStatus({ error, savedAt, status, restoreChoice }: { error?: string; savedAt?: string; status: AutoDraftStatus; restoreChoice?: DraftRestoreChoice }) {
  const { locale, t } = useI18n();
  if (restoreChoice) return <div className="grid gap-2 text-sm" role="status">
    <p>{t(restoreChoice.local ? "drafts.localRecovery" : "drafts.restoreAfterEdit")}</p>
    <time dateTime={restoreChoice.at}>{new Date(restoreChoice.at).toLocaleString(locale)}</time>
    <div className="flex flex-wrap gap-2">
      <button className="button-secondary focus-ring" type="button" onClick={restoreChoice.apply}>{t("drafts.restoreCopy")}</button>
      <button className="button-secondary focus-ring" type="button" onClick={restoreChoice.dismiss}>{t("drafts.keepInput")}</button>
      {restoreChoice.discard && <button className="button-secondary focus-ring" type="button" onClick={restoreChoice.discard}>{t("drafts.discardLocal")}</button>}
    </div>
  </div>;
  if (status === "idle") return null;
  const label = status === "saved" && savedAt
    ? t("drafts.savedAt", { time: new Date(savedAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) })
    : t(`drafts.status.${status}`);
  return <p className={`text-sm font-bold ${status === "error" ? "text-[var(--red)]" : "text-[var(--muted)]"}`} title={error || undefined}>{label}</p>;
}

export function useDraftRevisionBaseline() {
  const [published, setPublished] = useState<{ id: string; snapshot: object }>();
  const [baseRevisionId, setBaseRevisionId] = useState<string | null>(null);
  const loadPublished = useCallback((id: string | undefined | null, snapshot: object) => {
    const revision = id || "";
    setPublished({ id: revision, snapshot });
    setBaseRevisionId(revision);
  }, []);
  const restoreBaseline = (value: unknown) => setBaseRevisionId(typeof value === "string" ? value : null);
  const conflict = Boolean(published && draftRevisionConflict(published.id, baseRevisionId));
  const comparison = conflict && published
    ? <DraftRevisionComparison snapshot={published.snapshot} onConfirm={() => setBaseRevisionId(published.id)} />
    : null;
  return { baseRevisionId, loadPublished, restoreBaseline, conflict, comparison };
}

function DraftRevisionComparison({ snapshot, onConfirm }: { snapshot: object; onConfirm: () => void }) {
  const { t } = useI18n();
  return <section className="my-4 grid gap-2 rounded-lg border border-[var(--warning)] p-3" aria-live="polite">
    <p>{t("drafts.revisionConflict")}</p>
    <details>
      <summary className="focus-ring cursor-pointer font-bold">{t("drafts.comparePublished")}</summary>
      <pre className="my-3 max-h-72 overflow-auto whitespace-pre-wrap text-sm">{JSON.stringify(snapshot, null, 2)}</pre>
      <button className="button-secondary focus-ring" type="button" onClick={onConfirm}>{t("drafts.usePublishedBaseline")}</button>
    </details>
  </section>;
}
