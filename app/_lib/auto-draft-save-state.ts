export function shouldPersistAutoDraft(serialized: string, lastSaved: string) {
  return Boolean(serialized) && serialized !== lastSaved;
}

// The deployed generic drafts API upserts by key and has no revision CAS.
// Each open editor owns one row. Resuming a previous row reads it as a baseline.
export function draftEditorKey(storedKey: string) {
  return storedKey.replace(/~[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i, "");
}

export function newDraftStorageKey(editorKey: string) {
  return `${editorKey}~${crypto.randomUUID()}`;
}

export function draftRevisionConflict(publishedId: string, restoredId: unknown) {
  return typeof restoredId !== "string" || restoredId !== publishedId;
}

export type DraftSnapshot<T> = { projectKey: string; editUrl: string; kind: string; title: string; payload: T };

export function createDraftSaveQueue<T>(initial: DraftSnapshot<T>, {
  isCurrent, save, saved, failed,
}: {
  isCurrent: () => boolean;
  save: (snapshot: DraftSnapshot<T>, keepalive: boolean) => Promise<string>;
  saved: (at: string, snapshot: DraftSnapshot<T>) => void;
  failed: (error: unknown, latest: DraftSnapshot<T>) => void;
}) {
  let latest = initial;
  let lastSaved = JSON.stringify(initial.payload);
  let saving: Promise<void> | undefined;
  let completing = false;
  let attempted = false;
  const dirty = () => shouldPersistAutoDraft(JSON.stringify(latest.payload), lastSaved);
  function flush(keepalive = false): Promise<void> | undefined {
    if (saving || completing || !isCurrent() || !dirty()) return saving;
    saving = (async () => {
      try {
        do {
          const snapshot = latest;
          const serialized = JSON.stringify(snapshot.payload);
          attempted = true;
          const at = await save(snapshot, keepalive);
          if (!isCurrent()) return;
          lastSaved = serialized;
          saved(at, snapshot);
        } while (!completing && dirty());
      } catch (error) {
        if (isCurrent()) failed(error, latest);
      }
    })().finally(() => { saving = undefined; });
    return saving;
  }
  return {
    update(snapshot: DraftSnapshot<T>) { latest = snapshot; },
    acceptBaseline(payload: T) { if (!attempted) lastSaved = JSON.stringify(payload); },
    requireSave() { lastSaved = ""; },
    dirty, flush, hasPending: () => Boolean(saving),
    async complete(operation: (snapshot: DraftSnapshot<T>) => Promise<void>) {
      completing = true;
      try {
        await saving;
        if (!isCurrent()) throw new DOMException("Editor session changed", "AbortError");
        const snapshot = latest;
        await operation(snapshot);
        lastSaved = JSON.stringify(snapshot.payload);
      } catch (error) {
        completing = false;
        throw error;
      }
    },
  };
}
