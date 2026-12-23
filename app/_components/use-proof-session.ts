"use client";
import { useEffect, useRef, useState } from "react";
import {
  createOSSUploadBatchTasks,
  processOSSUploadBatch,
  type OSSUploadBatchTask,
} from "../_lib/oss-upload-batch.mts";
import { formatBytes, type OSSFileRecord } from "../_lib/oss-upload";
import { useI18n } from "../_lib/i18n-provider";
import { apiErrorMessage } from "../_lib/api-error.mts";

type ProofFile = Pick<OSSFileRecord, "originalName" | "sizeBytes" | "sourceSizeBytes" | "id">;
type Task = OSSUploadBatchTask<File, OSSFileRecord>;
export type ProofDraft = { text: string; files: ProofFile[]; tasks: Task[] };

export function useProofSession({
  initial,
  limit,
  bytes,
  upload,
  onClose,
  retain,
  allowFilesOnly = false,
}: {
  initial?: ProofDraft;
  limit: number;
  bytes?: number;
  upload: (file: File) => Promise<OSSFileRecord>;
  onClose: () => void;
  retain?: (value?: ProofDraft) => void;
  allowFilesOnly?: boolean;
}) {
  const { t } = useI18n();
  const [proofMarkdown, setProofMarkdown] = useState(initial?.text ?? "");
  const [files, setFiles] = useState<ProofFile[]>(initial?.files ?? []);
  const [uploadTasks, setTasks] = useState<Task[]>(initial?.tasks ?? []);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submittedSuccessfully, setSubmittedSuccessfully] = useState(false);
  const [message, setMessage] = useState("");
  const mounted = useRef(true),
    busy = useRef(false),
    done = useRef(false);
  const records = useRef(files),
    tasks = useRef(uploadTasks);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const proof = proofMarkdown.trim();
  function valid() {
    return (
      Array.from(proof).length <= 10000 &&
      !!(proof || (allowFilesOnly && records.current.length)) &&
      !tasks.current.some((task) => task.stage !== "uploaded")
    );
  }
  function closeDialog() {
    if (busy.current) return;
    if (!done.current && (proofMarkdown || records.current.length || tasks.current.length)) {
      if (retain) retain({ text: proofMarkdown, files: records.current, tasks: tasks.current });
      else if (!window.confirm(t("common.discardChangesConfirm"))) return;
    } else retain?.();
    onClose();
  }
  function discard() {
    if (busy.current || !window.confirm(t("common.discardChangesConfirm"))) return;
    retain?.();
    onClose();
  }
  function updateTasks(next: Task[]) {
    if (!mounted.current) return;
    tasks.current = next;
    setTasks(next);
  }
  function remove(id: string) {
    if (busy.current || done.current) return;
    records.current = records.current.filter((item) => item.id !== id);
    setFiles(records.current);
    updateTasks(tasks.current.filter((task) => task.uploadedFileId !== id && task.key !== id));
    setMessage("");
  }
  async function addFiles(selected: File[]) {
    if (!selected.length || busy.current || done.current) return;
    const outstanding = tasks.current.filter((task) => task.stage !== "uploaded");
    const currentBytes =
      records.current.reduce((sum, file) => sum + Math.max(file.sizeBytes, file.sourceSizeBytes ?? 0), 0) +
      outstanding.reduce((sum, task) => sum + task.file.size, 0);
    const overSize = bytes && currentBytes + selected.reduce((sum, file) => sum + file.size, 0) > bytes;
    const next = createOSSUploadBatchTasks<File, OSSFileRecord>(selected, {
      capacity: Math.max(0, limit - records.current.length - outstanding.length),
      identity: () => crypto.randomUUID(),
      capacityError: t("uploadBatch.capacityReached"),
      validate: () => (overSize ? t("creators.claimFileSize", { size: formatBytes(bytes!) }) : ""),
    });
    await processFiles([...tasks.current, ...next]);
  }
  async function processFiles(list: Task[], key?: string) {
    if (busy.current || done.current) return;
    busy.current = true;
    setUploading(true);
    setMessage("");
    try {
      await processOSSUploadBatch(list, {
        shouldProcess: (task) => (key ? task.key === key : task.stage === "pending"),
        upload: (file) => {
          if (!mounted.current) throw new DOMException("Closed", "AbortError");
          return upload(file);
        },
        onChange: updateTasks,
        onUploaded: (_, record) => {
          if (!mounted.current || records.current.some((file) => file.id === record.id)) return;
          records.current = [...records.current, record];
          setFiles(records.current);
        },
      });
    } catch (error) {
      if (mounted.current) setMessage(apiErrorMessage(error, t, t("mods.applications.uploadFailed")));
    } finally {
      busy.current = false;
      if (mounted.current) setUploading(false);
    }
  }
  async function send<T>(
    write: (ids: string[]) => Promise<T>,
    success: (result: T) => void,
    failure: (error: unknown) => void,
  ) {
    if (busy.current || done.current || !valid()) return;
    busy.current = true;
    setSubmitting(true);
    setMessage("");
    try {
      const result = await write(records.current.map((file) => file.id));
      done.current = true;
      if (mounted.current) {
        setSubmittedSuccessfully(true);
        retain?.();
        success(result);
      }
    } catch (error) {
      if (mounted.current) failure(error);
    } finally {
      busy.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }
  const validProof =
    Array.from(proof).length <= 10000 &&
    !!(proof || (allowFilesOnly && files.length)) &&
    uploadTasks.every((task) => task.stage === "uploaded");
  return {
    message,
    setMessage,
    proof,
    proofMarkdown,
    setProofMarkdown,
    files,
    uploadTasks,
    uploading,
    submitting,
    submittedSuccessfully,
    validProof,
    closeDialog,
    discard,
    remove,
    addFiles,
    processFiles,
    send,
  };
}
