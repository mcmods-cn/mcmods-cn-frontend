import { useState } from "react";
import { apiRequest } from "../../_lib/api";
import { waitForPolledJob } from "../../_lib/job-polling.mts";
import { useEditorWrite } from "./use-editor-write";

type ImportJob<Result> = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: number;
  result?: Result;
  error?: string;
};

export function useProjectImport<Result>({ endpoint, token, failure, onMessage, applyResult }: {
  endpoint: string;
  token: string;
  failure: string;
  onMessage: (message: string) => void;
  applyResult: (imported: Result) => void;
}) {
  const write = useEditorWrite();
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(0);

  async function importFromProvider(provider: string, sourceUrl: string) {
    const url = sourceUrl.trim();
    if (!token || !url) return;
    const request = write.beginWrite();
    if (!request) return;
    const { signal } = request;
    setImporting(true);
    setImportProgress(0);
    onMessage("");
    try {
      let job = await apiRequest<ImportJob<Result>>(endpoint, {
        method: "POST", body: JSON.stringify({ provider, url }), signal,
      }, token);
      if (signal.aborted) return;
      if (job.status === "queued" || job.status === "running") {
        setImportProgress(job.progress);
        const path = endpoint + "/" + encodeURIComponent(job.id);
        job = await waitForPolledJob(() => apiRequest<ImportJob<Result>>(path, { signal }, token),
          new Set(["completed", "failed"]), (next) => setImportProgress(next.progress), signal, undefined, 900);
      }
      if (signal.aborted) return;
      if (job.status !== "completed" || !job.result) throw new Error(job.error || failure);
      applyResult(job.result);
      setImportProgress(100);
    } catch (error) {
      if (!signal.aborted) onMessage(error instanceof Error ? error.message : failure);
    } finally {
      if (write.finishWrite(request)) setImporting(false);
    }
  }
  return { importing, importProgress, importFromProvider };
}
