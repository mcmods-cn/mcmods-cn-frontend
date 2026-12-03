import { InvalidCatalogLine, streamCatalogFiles, type CatalogWorkerResult } from "./catalog-file-stream.mts";

self.onmessage = async (event: MessageEvent<File[]>) => {
  let result: CatalogWorkerResult;
  try {
    result = { blob: await streamCatalogFiles(event.data, new AbortController().signal) };
  } catch (error) {
    result = error instanceof InvalidCatalogLine ? { invalid: error.location } : { error: String(error) };
  }
  self.postMessage(result);
};
