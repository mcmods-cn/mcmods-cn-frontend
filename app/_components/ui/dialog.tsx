"use client";

import { useCallback, useRef, type ComponentProps } from "react";
import { PickerDialog } from "../picker-dialog";

export function Dialog({ sheet, className = "", ...props }:
  Omit<ComponentProps<typeof PickerDialog>, "layout"> & { sheet?: boolean }) {
  return <PickerDialog layout="panel" className={`ui-dialog ${sheet ? "ui-sheet" : ""} ${className}`} {...props} />;
}

// Move the editor into the native top layer without recreating its textarea or
// reloading an iframe the user has already authorized. React keeps one owner.
type MoveTarget = HTMLDivElement & { moveBefore(node: Node, reference: Node | null): void };

export function FullscreenDialog({ open, children, ...props }: ComponentProps<typeof Dialog> & { open: boolean }) {
  const origin = useRef<HTMLDivElement>(null);
  const attach = useCallback((slot: HTMLDivElement | null) => {
    const source = origin.current;
    const content = source?.firstElementChild;
    if (!slot || !source || !content) return;
    (slot as MoveTarget).moveBefore(content, null);
    return () => {
      if (source.isConnected && content.parentNode === slot) (source as MoveTarget).moveBefore(content, null);
    };
  }, []);
  // A fresh subtree on browsers without state-preserving moves requires
  // consent again. Reparenting a live provider iframe would resend the draft.
  if (open && !("moveBefore" in Element.prototype)) return <Dialog {...props}>{children}</Dialog>;
  return <>
    <div className="contents" ref={origin}>{children}</div>
    {open && <Dialog {...props}><div className="h-full min-h-0" ref={attach} /></Dialog>}
  </>;
}
