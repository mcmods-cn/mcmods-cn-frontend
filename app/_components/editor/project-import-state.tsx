import { useI18n } from "../../_lib/i18n-provider";
import type { ImportState } from "./use-project-import";

export function ProjectImportState({ state, origin }: { state: ImportState; origin?: string }) {
  const { t } = useI18n();
  const provider = state.provider || origin;
  const source = provider === "modrinth" ? "Modrinth" : provider === "curseforge" ? "CurseForge" : provider === "github" ? "GitHub" : provider || "";
  if (!state.url || state.phase === "manual") return origin && origin !== "manual"
    ? <p className="my-2 text-sm text-[var(--muted)]">{t("editorFlow.importOrigin", { source })}</p> : null;
  if (state.phase === "completed")
    return (
      <p className="my-2 text-sm text-[var(--muted)] [overflow-wrap:anywhere]" role="status">
        {t("mods.submission.importPrepared", { source, url: state.url })}
      </p>
    );
  return (
    <section className="my-3 grid gap-2 break-all rounded border border-[var(--line)] p-3">
      <p>
        {state.url} {state.id}
      </p>
      {state.phase === "failed" ? (
        <>
          <p role="alert">
            {t("editorFlow.importError")} {state.error}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="button-primary focus-ring" onClick={state.retry}>
              {t("common.retry")}
            </button>
            <button type="button" className="button-secondary focus-ring" onClick={state.recheck}>
              {t("editorFlow.recheck")}
            </button>
            <button type="button" className="button-secondary focus-ring" onClick={state.manual}>
              {t("editorFlow.manual")}
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="button-secondary focus-ring" onClick={state.pause}>{t("editorFlow.pause")}</button>
      )}
    </section>
  );
}
