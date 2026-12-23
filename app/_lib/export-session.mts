export type ExportPhase = "checking" | "idle" | "hashing" | "uploading" | "polling" | "lookupError" | "statusError" | "confirmation" | "failed";

type Event = { start: "checking" | "hashing" | "uploading" | "polling" } |
  { result: "failed" | "confirmation_required" | "ready" | "partial" | "cancelled" } |
  { error: "lookup" | "status" } | "reset";

export function exportPhase(phase: ExportPhase, event: Event): ExportPhase {
  if (event === "reset") return "idle";
  if ("start" in event) return event.start;
  if ("result" in event) {
    if (event.result === "confirmation_required") return "confirmation";
    return event.result === "failed" ? "failed" : "idle";
  }
  if (event.error === "status") return "statusError";
  return phase === "checking" ? "lookupError" : phase;
}

export function exportActions(phase: ExportPhase, actions: readonly string[] = []) {
  return {
    refresh: phase === "statusError" || phase === "lookupError",
    retry: phase === "failed" && actions.includes("retry"),
    discard: phase === "failed",
    cancel: phase === "hashing" || phase === "uploading" || (phase === "polling" && actions.includes("cancel")),
  };
}

// An active job is scoped to a version, not an upload. Only a receipt for
// this exact job can bind a persisted file to it.
export function separateRemoteJob(local: { jobId?: string } | undefined, remote: { id: string } | null) {
  return Boolean(local && remote && local.jobId !== remote.id);
}

// Write only deltas. While IndexedDB is busy a single set absorbs completions.
export function partCheckpoint(save: (delta: number[]) => Promise<void>, stop: () => void) {
  const pending = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> | undefined;
  let failure: unknown;
  function schedule() {
    if (timer || writing || failure || !pending.size) return;
    timer = setTimeout(() => {
      timer = undefined;
      const delta = [...pending];
      pending.clear();
      writing = save(delta).catch(error => { failure = error; stop(); }).finally(() => {
        writing = undefined;
        schedule();
      });
    }, 250);
  }
  return {
    add(part: number) { pending.add(part); schedule(); },
    async flush() {
      await writing;
      clearTimeout(timer);
      timer = undefined;
      if (failure) throw failure;
      if (pending.size) {
        const delta = [...pending];
        pending.clear();
        await save(delta);
      }
    },
  };
}
