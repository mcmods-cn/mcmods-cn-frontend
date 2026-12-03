import { InvalidCatalogLine, streamCatalogFiles, type CatalogWorkerResult } from "./catalog-file-stream.mts";
import type { CatalogImportSource } from "./mod-export-api";

export async function combineCatalogFiles(
  files: File[],
  source: CatalogImportSource,
  importer: string,
  t: (key: string, values?: Record<string, string | number>) => string,
  signal: AbortSignal,
) {
  if (files.length > 8) throw new Error(t("modContent.catalogImport.tooManyFiles", { importer }));
  const totalSize = files.reduce((sum, file) => sum + file.size, 0);
  if (totalSize > 128 * 1024 * 1024) throw new Error(t("modContent.catalogImport.filesTooLarge", { importer }));
  signal.throwIfAborted();
  let blob: Blob;
  try {
    blob = typeof Worker === "undefined" ? await streamCatalogFiles(files, signal) : await mergeInWorker(files, signal);
  } catch (error) {
    if (error instanceof InvalidCatalogLine) throw new Error(t("modContent.catalogImport.invalidLine", error.location));
    throw error;
  }
  signal.throwIfAborted();
  if (!blob.size) throw new Error(t("modContent.catalogImport.empty", { importer }));
  return new File([blob], `${source}-catalog-${Date.now()}.json`, { type: blob.type });
}

async function mergeInWorker(files: File[], signal: AbortSignal) {
  const worker = new Worker(new URL("./catalog-file-worker.mts", import.meta.url), { type: "module", name: "catalog-import" });
  let abort: (() => void) | undefined;
  try {
    return await new Promise<Blob>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<CatalogWorkerResult>) => {
        if ("invalid" in data) reject(new InvalidCatalogLine(data.invalid.file, data.invalid.line));
        else if ("error" in data) reject(new Error(data.error));
        else resolve(data.blob);
      };
      worker.onerror = (event) => reject(new Error(event.message));
      worker.onmessageerror = () => reject(new Error("Could not read catalog worker result"));
      worker.postMessage(files);
    });
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
    worker.terminate();
  }
}
