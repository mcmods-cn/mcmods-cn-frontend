"use client";

import { useI18n } from "./i18n-provider";
import { useDeadline, retryAt } from "./use-deadline";
import { useDraftWarning } from "../_components/use-draft-warning";
import { useSearchParams } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { captureAuthenticatedSession, useAuthSnapshot } from "./auth";
import { createDraftSaveQueue, draftEditorKey, newDraftStorageKey, type DraftSnapshot } from "./auto-draft-save-state";
import { supersedeDraftRecovery, draftRecoveryPrefix, forgetDraftRecovery, readDraftRecovery, rememberDraftRecovery } from "./auto-draft-recovery";
import { completeUserDraft, loadUserDraft, saveUserDraft } from "./draft-api";

const draftDeadlines = new Map<string, number>();
const autosaveIntervalMilliseconds = 15_000;
export type AutoDraftStatus = "idle" | "restoring" | "restored" | "saving" | "saved" | "error";
export type DraftCompletion = { projectKey: string; projectTitle: string; targetUrl: string; changeRequestId?: string; reviewTargetType?: "server"; reviewTargetPublicId?: string };
type DraftWriter<T> = {
  update: (snapshot: DraftSnapshot<T>, enabled: boolean) => void;
  markEdited: () => void;
  retry: () => void;
  continuePublished: () => void;
  complete: (completion: DraftCompletion) => Promise<void>;
};
export type DraftRestoreChoice = { apply: () => void; dismiss: () => void; discard?: () => void; at: string; local: boolean };

export function useAutoDraft<T extends object>({
  draftKey, projectKey, editUrl, enabled, kind, title, token, value, onRestore, matchesStoredDraft,
}: {
  draftKey: string; projectKey: string; editUrl: string; enabled: boolean; kind: string; title: string; token?: string;
  value: T; onRestore: (payload: T) => void; matchesStoredDraft?: (storedKey: string, payload: T) => boolean;
}) {
  const { generation, user } = useAuthSnapshot();
  const owner = user?.id;
  const resumeId = useSearchParams().get("draft");
  const [status, setStatus] = useState<AutoDraftStatus>("idle");
  const [recovery, setRecovery] = useState<"waiting" | "failed" | "ready">(resumeId ? "waiting" : "ready");
  const { t } = useI18n();
  const [deadline, setDeadline] = useState(0);
  const delay = useDeadline(deadline);
  const [dirty, setDirty] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const release = useDraftWarning(dirty && !submitted);
  const releaseRef = useRef(release);
  useLayoutEffect(() => { releaseRef.current = release; });
  const [savedAt, setSavedAt] = useState("");
  const [error, setError] = useState("");
  const [restoreChoice, setRestoreChoice] = useState<DraftRestoreChoice>();
  const latest = useRef({ enabled, snapshot: { projectKey, editUrl, kind, title, payload: value }, onRestore, matchesStoredDraft });
  const writer = useRef<DraftWriter<T> | undefined>(undefined);

  // Capture the committed values inside their own writer. A previous editor's
  // cleanup or delayed save never reads another editor's live form.
  useLayoutEffect(() => {
    latest.current = { enabled, snapshot: { projectKey, editUrl, kind, title, payload: value }, onRestore, matchesStoredDraft };
    writer.current?.update(latest.current.snapshot, enabled);
  });

  useLayoutEffect(() => {
    if (!token || !owner) return;
    const sessionToken = token;
    const session = captureAuthenticatedSession(sessionToken, owner);
    if (!session.isCurrent()) return;
    const scope = new AbortController();
    const visible = () => !scope.signal.aborted && session.isCurrent();
    const storageKey = newDraftStorageKey(draftKey);
    // A fresh writer owns a new draft key. Only acknowledged writes advance
    // the revision, so a lost completion response retries the identical tuple.
    let writeVersion = { generation: 1, baseRevision: 0, clientSequence: 1 };
    const prefix = draftRecoveryPrefix(owner, draftKey);
    const backupKey = prefix + storageKey;
    const blocked = () => Date.now() < (draftDeadlines.get(prefix) ?? 0);
    queueMicrotask(() => { if (visible()) { setDeadline(draftDeadlines.get(prefix) ?? 0); setSubmitted(false); } });
    const interrupted = readDraftRecovery<T>(prefix);
    let supersededThrough = 0;
    let current = latest.current.snapshot;
    let initialized = false;
    let available = latest.current.enabled;
    let restoring = false;
    let restoreFailed = false;
    let choosing = false;
    let comparedValue = "";
    let editedDuringRestore = false;
    let captureRestoredRender = false;
    let completion: Promise<void> | undefined;
    let submittedResource = false;
    let completed = false;
    function clearBackup() {
      forgetDraftRecovery(backupKey);
      if (supersededThrough) supersedeDraftRecovery(prefix, supersededThrough);
    }
    const queue = createDraftSaveQueue(current, {
      isCurrent: session.isCurrent,
      save: async (snapshot, keepalive) => {
        if (blocked()) throw new Error();
        if (visible()) setStatus("saving");
        const result = await saveUserDraft({ ...snapshot, ...writeVersion, draftKey: storageKey }, sessionToken, keepalive);
        if (!Number.isSafeInteger(result.revision) || result.revision <= writeVersion.baseRevision ||
            result.generation !== writeVersion.generation || result.clientSequence !== writeVersion.clientSequence) {
          throw new Error("Invalid draft save receipt");
        }
        writeVersion = { generation: result.generation, baseRevision: result.revision, clientSequence: result.clientSequence + 1 };
        return result.updatedAt;
      },
      saved: (at, snapshot) => {
        if (current.payload === snapshot.payload || !queue.dirty()) clearBackup();
        draftDeadlines.delete(prefix);
        if (visible()) { setDeadline(0); setDirty(queue.dirty()); setSavedAt(at); setError(""); setStatus("saved"); }
      },
      failed: (cause, latestSnapshot) => {
        const until = retryAt(cause);
        if (until) draftDeadlines.set(prefix, until);
        if (visible() && until) setDeadline(until);
        rememberDraftRecovery(prefix, backupKey, latestSnapshot.payload);
        if (visible()) { setError(cause instanceof Error ? cause.message : String(cause)); setStatus("error"); }
      },
    });
    function restore(payload: T, at: string, localKey = "") {
      if (!visible()) return;
      if (localKey) {
        supersededThrough = interrupted?.at ?? 0;
        queue.requireSave();
      } else {
        queue.acceptBaseline(payload);
        // A legacy payload can acquire defaults when the editor restores it.
        captureRestoredRender = true;
      }
      latest.current.onRestore(payload);
      restoreFailed = false; setRecovery("ready"); setError("");
      setSavedAt(at);
      setStatus("restored");
      choosing = false;
      setRestoreChoice(undefined);
    }
    function offer(payload: T, at: string, localKey = "") {
      choosing = true;
      setRestoreChoice({ local: Boolean(localKey), at, discard: localKey ? () => {
        if (!visible()) return;
        forgetDraftRecovery(localKey);
        choosing = false;
        setRestoreChoice(undefined);
      } : undefined, apply: () => restore(payload, at, localKey), dismiss: () => {
        if (!visible()) return;
        if (localKey) supersededThrough = interrupted?.at ?? 0;
        choosing = false;
        setRestoreChoice(undefined);
      } });
    }
    const active: DraftWriter<T> = {
      retry() {
        if (!visible() || restoring || completion || completed || blocked()) return;
        if (!restoreFailed) { if (!choosing) void queue.flush(); return; }
        restoreFailed = false;
        restoring = true;
        void loadInitial();
      },
      continuePublished() {
        if (!visible() || !restoreFailed) return;
        restoreFailed = false;
        setRecovery("ready"); setStatus("idle"); setError("");
      },
      markEdited() { if (restoring) editedDuringRestore = true; },
      update(snapshot, formReady) {
        available = formReady;
        if (!available) return;
        current = snapshot;
        queue.update(snapshot);
        if (initialized && !restoring && !captureRestoredRender) setDirty(queue.dirty());
        initialize();
        if (captureRestoredRender) {
          captureRestoredRender = false;
          queue.acceptBaseline(snapshot.payload);
        }
        if (restoring && !editedDuringRestore) {
          const next = JSON.stringify(snapshot.payload);
          editedDuringRestore = next !== comparedValue;
          comparedValue = next;
        }
      },
      complete(input) {
        if (!initialized || !visible()) return Promise.reject(new DOMException("Editor closed", "AbortError"));
        if (completion) return completion;
        // The resource is committed. Release its navigation guard immediately.
        // Keep recovery available until the separate completion receipt arrives.
        submittedResource = true;
        setSubmitted(true);
        releaseRef.current();
        completion = queue.complete(async snapshot => {
          scope.signal.throwIfAborted();
          await completeUserDraft({ ...snapshot, ...input, ...writeVersion, draftKey: storageKey }, sessionToken, scope.signal);
          completed = true;
          clearBackup();
          if (visible()) { setDirty(false); setStatus("idle"); setSavedAt(""); setError(""); }
        }).finally(() => { completion = undefined; });
        return completion;
      },
    };
    writer.current = active;
    function initialize() {
      if (initialized || !available) return;
      initialized = true;
      queue.acceptBaseline(current.payload);
      restoring = Boolean(resumeId);
      comparedValue = restoring ? JSON.stringify(current.payload) : "";
      void Promise.resolve().then(loadInitial);
    }

    async function loadInitial() {
      if (!visible()) return;
      choosing = false;
      setStatus("idle"); setError(""); setSavedAt(""); setRestoreChoice(undefined);
      if (!resumeId) {
        if (interrupted) offer(interrupted.payload, new Date(interrupted.at).toISOString(), interrupted.key);
        return;
      }
      setRecovery("waiting"); setStatus("restoring");
      try {
        const draft = await loadUserDraft<T>(resumeId, sessionToken, scope.signal);
        if (!visible() || completion || completed) return;
        const source = draftEditorKey(draft.draftKey);
        const matches = latest.current.matchesStoredDraft?.(source, draft.payload) ?? (source === draftKey);
        if (!matches) throw new Error("draft editor does not match");
        setRecovery("ready");
        if (editedDuringRestore || !available) {
          setStatus("idle");
          offer(draft.payload, draft.updatedAt);
        } else {
          restore(draft.payload, draft.updatedAt);
          if (interrupted) offer(interrupted.payload, new Date(interrupted.at).toISOString(), interrupted.key);
        }
      } catch (cause) {
        if (visible()) {
          restoreFailed = true; setRecovery("failed");
          setError(cause instanceof Error ? cause.message : String(cause)); setStatus("error");
          if (interrupted) offer(interrupted.payload, new Date(interrupted.at).toISOString(), interrupted.key);
        }
      } finally { restoring = false; }
    }
    initialize();

    const tick = () => { if (!completed && !document.hidden && !blocked() && available && initialized && !restoring && !choosing && !restoreFailed) void queue.flush(); };
    const unsaved = () => initialized && !completed && (queue.dirty() || queue.hasPending());
    const warnOnExit = (event: BeforeUnloadEvent) => {
      if (!unsaved() || completion || submittedResource) return;
      event.preventDefault();
      event.returnValue = true;
    };
    const flushOnExit = () => {
      if (!unsaved()) return;
      rememberDraftRecovery(prefix, backupKey, current.payload);
      if (!session.isCurrent() || completion || blocked() || restoring || choosing || restoreFailed) return;
      void queue.flush(true);
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") flushOnExit();
      else tick();
    };
    const timer = window.setInterval(tick, autosaveIntervalMilliseconds);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("beforeunload", warnOnExit);
    window.addEventListener("pagehide", flushOnExit);
    return () => {
      scope.abort();
      writer.current = undefined;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("beforeunload", warnOnExit);
      window.removeEventListener("pagehide", flushOnExit);
      flushOnExit();
    };
  }, [draftKey, generation, owner, resumeId, token]);

  const completeDraft = (completion: DraftCompletion) => writer.current?.complete(completion)
    ?? Promise.reject(new DOMException("Editor closed", "AbortError"));
  const markEdited = () => writer.current?.markEdited();
  const retry = () => writer.current?.retry();
  const continuePublished = () => writer.current?.continuePublished();
  return { canSubmit: recovery === "ready" && !restoreChoice, completeDraft, error: delay ? t("common.retryIn", { seconds: delay }) : error, delay, savedAt, status, restoreChoice, markEdited, retry, recovery, continuePublished };
}
