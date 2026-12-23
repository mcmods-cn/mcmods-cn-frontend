import { useState } from "react";
import { useI18n } from "../../_lib/i18n-provider";
import { apiRequest } from "../../_lib/api";
import { waitForPolledJob } from "../../_lib/job-polling.mts";
import { useEditorWrite } from "./use-editor-write";

type ImportJob<Result> = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: number;
  resultExpired?: boolean;
  result?: Result;
  error?: string;
};

export type ImportState = {
  phase: "idle" | "running" | "failed" | "completed" | "manual";
  url: string;
  provider: string;
  id: string;
  error: string;
  retry: () => void;
  recheck: () => void;
  manual: () => void;
};

export function useProjectImport<Result>({
  endpoint,
  token,
  failure,
  onMessage,
  applyResult,
}: {
  endpoint: string;
  token: string;
  failure: string;
  onMessage: (message: string) => void;
  applyResult: (imported: Result) => void;
}) {
  const { t } = useI18n();
  const write = useEditorWrite();
  const [state, setState] = useState<Omit<ImportState, "retry" | "recheck" | "manual">>({
    phase: "idle",
    url: "",
    provider: "",
    id: "",
    error: "",
  });
  const [importProgress, setImportProgress] = useState(0);

  async function importFromProvider(provider: string, sourceUrl: string, check = false) {
    const url = sourceUrl.trim();
    if (!token || !url) return;
    const request = write.beginWrite();
    if (!request) return;
    const { signal } = request;
    const previousId = state.provider === provider && state.url === url ? state.id : "";
    setState({ phase: "running", provider, url, id: check ? previousId : "", error: "" });
    setImportProgress(0);
    onMessage("");
    try {
      const query = previousId ? encodeURIComponent(previousId) : "latest?" + new URLSearchParams({ provider, url });
      let job = check
        ? await apiRequest<ImportJob<Result>>(endpoint + "/" + query, { signal }, token)
        : await apiRequest<ImportJob<Result>>(
            endpoint,
            {
              method: "POST",
              body: JSON.stringify({ provider, url }),
              signal,
            },
            token,
          );
      if (signal.aborted) return;
      setState((current) => ({ ...current, id: job.id }));
      if (job.status === "queued" || job.status === "running") {
        setImportProgress(job.progress);
        const path = endpoint + "/" + encodeURIComponent(job.id);
        job = await waitForPolledJob(
          () => apiRequest<ImportJob<Result>>(path, { signal }, token),
          new Set(["completed", "failed"]),
          (next) => setImportProgress(next.progress),
          signal,
          undefined,
          900,
        );
      }
      if (signal.aborted) return;
      if (job.resultExpired) throw new Error(t("editorFlow.expiredImport"));
      if (job.status !== "completed" || !job.result) throw new Error(job.error || failure);
      applyResult(job.result);
      setImportProgress(100);
      setState((current) => ({ ...current, phase: "completed" }));
    } catch (error) {
      if (!signal.aborted)
        setState((current) => ({
          ...current,
          phase: "failed",
          error: error instanceof Error ? error.message : failure,
        }));
    } finally {
      write.finishWrite(request);
    }
  }
  const importState: ImportState = {
    ...state,
    retry: () => void importFromProvider(state.provider, state.url),
    recheck: () => void importFromProvider(state.provider, state.url, true),
    manual: () => setState({ ...state, phase: "manual" }),
  };
  return { importing: state.phase === "running", importProgress, importFromProvider, importState };
}
