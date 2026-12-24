import { uploadUserFileToOSS, type OSSFileRecord } from "../../_lib/oss-upload";
import { processOSSUploadBatch, type OSSUploadBatchTask } from "../../_lib/oss-upload-batch.mts";

type Task = OSSUploadBatchTask<File, OSSFileRecord>;
export function uploadIconPair(
  tasks: Task[],
  siteId: string,
  kindCode: string,
  token: string,
  signal: AbortSignal,
  onChange: (tasks: Task[]) => void,
  retryKey?: string,
) {
  return processOSSUploadBatch<File, OSSFileRecord>(tasks, {
    signal,
    upload: (file, task) =>
      uploadUserFileToOSS(
        file,
        token,
        "mod_resource:" + siteId + ":" + kindCode.trim() + ":" + task.key.replace("-", "_"),
        undefined,
        signal,
      ),
    shouldProcess: (task) => !signal.aborted && (!retryKey || task.key === retryKey),
    onChange: (next) => {
      if (!signal.aborted) onChange(next);
    },
  });
}

export function completedIconPair(tasks: Task[]) {
  const small = tasks.find((task) => task.key === "icon-32" && task.stage === "uploaded");
  const large = tasks.find((task) => task.key === "icon-128" && task.stage === "uploaded");
  if (small?.uploadedFileId && large?.uploadedFileId)
    return { small: small.uploadedFileId, large: large.uploadedFileId, file: large.file };
}
