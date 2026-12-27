"use client";

import { useCallback, useState } from "react";
import { compareDraft } from "../_lib/editor-merge.mts";
import { draftRevisionConflict } from "../_lib/auto-draft-save-state";
import type { AutoDraftStatus, DraftRestoreChoice } from "../_lib/use-auto-draft";
import { useI18n } from "../_lib/i18n-provider";

export function DraftAutosaveStatus({
  error,
  savedAt,
  status,
  restoreChoice,
  retry,
  delay = 0,
}: {
  delay?: number;
  retry?: () => void;
  error?: string;
  savedAt?: string;
  status: AutoDraftStatus;
  restoreChoice?: DraftRestoreChoice;
}) {
  const { locale, t } = useI18n();
  if (restoreChoice)
    return (
      <div className="grid gap-2 text-sm" role="status">
        <p>{t(restoreChoice.local ? "drafts.localRecovery" : "drafts.restoreAfterEdit")}</p>
        <time dateTime={restoreChoice.at}>{new Date(restoreChoice.at).toLocaleString(locale)}</time>
        <div className="flex flex-wrap gap-2">
          <button className="button-secondary focus-ring" type="button" onClick={restoreChoice.apply}>
            {t("drafts.restoreCopy")}
          </button>
          <button className="button-secondary focus-ring" type="button" onClick={restoreChoice.dismiss}>
            {t("drafts.keepInput")}
          </button>
          {restoreChoice.discard && (
            <button className="button-secondary focus-ring" type="button" onClick={restoreChoice.discard}>
              {t("drafts.discardLocal")}
            </button>
          )}
        </div>
      </div>
    );
  if (status === "idle") return null;
  const label =
    status === "saved" && savedAt
      ? t("drafts.savedAt", {
          time: new Date(savedAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }),
        })
      : t(`drafts.status.${status}`);
  if (status === "error")
    return (
      <div role="alert" className="min-w-0 max-w-full break-words text-sm text-[var(--red)]">
        <details>
          <summary className="focus-ring cursor-pointer font-bold">{label}</summary>
          {error}
        </details>
        {retry && (
          <button className="button-secondary focus-ring" type="button" disabled={!!delay} onClick={retry}>
            {delay ? t("common.retryIn", { seconds: delay }) : t("common.retry")}
          </button>
        )}
      </div>
    );
  return <p className="text-sm font-bold text-[var(--muted)]">{label}</p>;
}

export function useDraftRevisionBaseline<T extends object>(draft: T, apply: (merged: T) => void) {
  const [backup, setBackup] = useState<T>();
  const [published, setPublished] = useState<{ id: string; snapshot: T }>();
  const [baseRevisionId, setBaseRevisionId] = useState<string | null>(null);
  const loadPublished = useCallback((id: string | undefined | null, snapshot: T) => {
    const revision = id || "";
    setPublished({ id: revision, snapshot });
    setBaseRevisionId(revision);
  }, []);
  const restoreBaseline = (value: unknown) => setBaseRevisionId(typeof value === "string" ? value : null);
  const conflict = Boolean(published && draftRevisionConflict(published.id, baseRevisionId));
  const comparison =
    conflict && published ? (
      <DraftRevisionComparison
        key={published.id}
        draft={draft}
        snapshot={published.snapshot}
        onConfirm={(merged) => {
          setBackup(draft);
          apply(merged);
          setBaseRevisionId(published.id);
        }}
      />
    ) : backup ? (
      <OriginalDraftLink draft={backup} />
    ) : null;
  return { baseRevisionId, loadPublished, restoreBaseline, conflict, comparison };
}

export function OriginalDraftLink({ draft }: { draft: object }) {
  const { t } = useI18n();
  return (
    <a
      className="focus-ring underline"
      download="draft.json"
      href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(draft))}
    >
      {t("editorFlow.original")}
    </a>
  );
}

function display(value: unknown) {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

export function DraftRevisionComparison<T extends object>({
  draft,
  snapshot,
  original,
  requireResolution = false,
  onConfirm,
}: {
  draft: T;
  snapshot: T;
  original?: T;
  requireResolution?: boolean;
  onConfirm: (merged: T) => void;
}) {
  const { t } = useI18n();
  const { differences, merge } = compareDraft(draft, snapshot, original);
  const [picks, setPicks] = useState<Record<string, boolean>>({});
  const unresolved = (d: (typeof differences)[number]) => requireResolution && d.conflict && picks[d.id] === undefined;
  const chosen = new Set(differences.filter((d) => picks[d.id] ?? d.preferPublished).map((d) => d.id));
  return (
    <section className="my-4 grid min-w-0 gap-2 rounded-lg border border-[var(--warning)] p-3" aria-live="polite">
      <p>{t("drafts.revisionConflict")}</p>
      <details>
        <summary className="focus-ring cursor-pointer font-bold">
          {t("drafts.comparePublished")} ({differences.length})
        </summary>
        <OriginalDraftLink draft={draft} />
        {differences.map((d) => (
          <fieldset key={d.id} className="my-3 min-w-0 border-t border-[var(--line)]">
            <legend className="break-all font-bold">
              {d.conflict ? "⚠ " : ""}
              {d.label}
            </legend>
            <div className="grid gap-2 md:grid-cols-2">
              {[false, true].map((remote) => (
                <label
                  key={String(remote)}
                  className="min-w-0 rounded border border-[var(--line)] p-2 has-checked:border-[var(--accent)]"
                >
                  <input
                    type="radio"
                    name={"merge-" + d.id}
                    checked={!unresolved(d) && chosen.has(d.id) === remote}
                    onChange={() => setPicks({ ...picks, [d.id]: remote })}
                  />
                  {t(remote ? "editorFlow.published" : "editorFlow.mine")}
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
                    {display(remote ? d.published : d.local) ?? t("editorFlow.missing")}
                  </pre>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        <button className="button-secondary focus-ring" type="button" disabled={differences.some(unresolved)} onClick={() => onConfirm(merge(chosen))}>
          {t("editorFlow.merge")}
        </button>
      </details>
    </section>
  );
}
