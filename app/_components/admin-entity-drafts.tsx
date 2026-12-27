"use client";

import { useRef, useState } from "react";
import { useAdminDirty } from "./admin-navigation";

// A response owns only the object submitted. A later edit or selection has its own identity.
export function useEntityDrafts<T extends { publicId: string }>(empty: T) {
  const [selected, setSelected] = useState(empty);
  const [edits, setEdits] = useState(new Map<string, T>());
  const [pending, setPending] = useState<string>();
  const lock = useRef(false);
  const draft = edits.get(selected.publicId) ?? selected;
  useAdminDirty(edits.size > 0);
  function setDraft(next: T) {
    setEdits(previous => {
      const updated = new Map(previous);
      if (JSON.stringify(next) === JSON.stringify(selected)) updated.delete(next.publicId);
      else updated.set(next.publicId, next);
      return updated;
    });
  }
  function begin() {
    if (lock.current) return false;
    lock.current = true;
    setPending(draft.publicId);
    return true;
  }
  function finish() { lock.current = false; setPending(undefined); }
  function acknowledge(saved: T) {
    setEdits(previous => {
      if (previous.get(draft.publicId) !== draft) return previous;
      const next = new Map(previous);
      next.delete(draft.publicId);
      return next;
    });
    setSelected(current => current.publicId === draft.publicId ? saved : current);
  }
  return { draft, setDraft, select: setSelected, begin, finish, acknowledge, edits,
    saving: pending !== undefined, frozen: pending === draft.publicId };
}
