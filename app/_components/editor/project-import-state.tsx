import { useI18n } from "../../_lib/i18n-provider";
import type { ImportState } from "./use-project-import";

export function ProjectImportState({ state }: { state: ImportState }) {
  const { t } = useI18n();
  if (!state.url || state.phase === "manual") return null;
  if (state.phase === "completed")
    return (
      <p className="my-2 break-all" role="status">
        {t("mods.submission.importPrepared", { source: state.provider, url: state.url })}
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
