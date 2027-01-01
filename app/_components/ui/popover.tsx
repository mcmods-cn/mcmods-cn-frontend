"use client";

import { useCallback, useEffect, useId, useRef, useState, type ComponentProps, type FocusEvent, type PointerEvent } from "react";

export function usePopover({ enabled = true, openOnFocus = false, previewOnHover = true }: { enabled?: boolean; openOnFocus?: boolean; previewOnHover?: boolean } = {}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const timer = useRef<number>(0);
  const [state, setState] = useState<"closed" | "preview" | "pinned">("closed");
  const open = enabled && state !== "closed";
  const cancel = useCallback(() => window.clearTimeout(timer.current), []);
  const close = useCallback((restore = false) => {
    cancel();
    setState("closed");
    if (restore) {
      returning.current = true;
      trigger.current?.focus({ preventScroll: true });
      returning.current = false;
    }
  }, [cancel]);
  const pin = () => { cancel(); setState("pinned"); };
  const toggle = () => { if (state === "pinned") close(); else pin(); };

  useEffect(() => cancel, [cancel]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(!!root.current?.contains(document.activeElement));
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open, close]);

  return {
    id, open, pinned: state === "pinned", pin, toggle, close,
    rootProps: {
      ref: root,
      onPointerEnter(event: PointerEvent<HTMLDivElement>) {
        if (!previewOnHover || !enabled || event.pointerType === "touch" || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
        cancel();
        if (!open) timer.current = window.setTimeout(() => setState("preview"), 110);
      },
      onPointerLeave() {
        cancel();
        if (state !== "preview") return;
        timer.current = window.setTimeout(() => {
          if (!root.current?.contains(document.activeElement)) close();
        }, 170);
      },
      onBlur(event: FocusEvent<HTMLDivElement>) {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      },
    },
    triggerProps: {
      ref: trigger, "aria-controls": open ? id : undefined, "aria-expanded": open,
      onFocus(event: FocusEvent<HTMLButtonElement>) {
        if (!enabled || !openOnFocus || returning.current || !event.currentTarget.matches(":focus-visible")) return;
        cancel();
        setState(current => current === "closed" ? "preview" : current);
      },
    },
  };
}

// Keep an exiting surface inert while the CSS transition finishes. Reopening
// interrupts the exit without recreating the content or resetting its scroll.
export function Popover({ open, className = "", children, ...props }: ComponentProps<"div"> & { open: boolean }) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open || !mounted) return;
    const timer = window.setTimeout(() => setMounted(false), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 180);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);
  if (!mounted) return null;
  return <div className={`ui-popover ${className}`} data-open={open} inert={!open} {...props}>
    <div className="ui-popover-surface">{children}</div>
  </div>;
}
