"use client";

import { useLayoutEffect, useRef, type PointerEvent, type ComponentPropsWithoutRef } from "react";
import { keepFocusInDialog, usePickerDialog } from "./picker-dialog-focus";

const viewportClasses = "fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-transparent text-inherit";
const layouts = {
  centered: `${viewportClasses} place-items-center open:grid`,
  drawer: `${viewportClasses} open:flex`,
  form: "fixed inset-0 m-auto w-[calc(100dvw-1.5rem)] max-h-[calc(100dvh-1.5rem)] overflow-hidden rounded-xl border-0 bg-[var(--panel)] p-0 text-[var(--foreground)] shadow-2xl backdrop:bg-black/55 open:flex open:flex-col",
  panel: "",
};

type Props = Pick<ComponentPropsWithoutRef<"dialog">, "id" | "role" | "aria-describedby" | "aria-label" | "aria-labelledby" | "aria-busy" | "className" | "children"> & {
  onDismiss: () => void;
  dismissOnBackdrop?: boolean;
  layout?: keyof typeof layouts;
};

export function PickerDialog({ onDismiss, dismissOnBackdrop = true, layout = "centered", className = "", ...props }: Props) {
  const ref = usePickerDialog(true);
  const pressed = useRef<number | null>(null);
  function outside(event: PointerEvent<HTMLDialogElement>) {
    if (event.currentTarget !== event.target) return false;
    if (layout === "centered" || layout === "drawer") return true;
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom;
  }
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const dialog = ref.current;
    if (layout !== "form" || !dialog || !viewport) return;
    function update() {
      if (!viewport || !dialog) return;
      const { width, height, offsetTop, offsetLeft } = viewport;
      Object.assign(dialog.style, {
        inset: "auto", top: `${offsetTop + height / 2}px`, left: `${offsetLeft + width / 2}px`,
        translate: "-50% -50%", width: `min(100dvw, ${width - 24}px)`,
        maxHeight: `min(100dvh, ${height - 24}px)`,
      });
    }
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [layout, ref]);
  return <dialog {...props} ref={ref} data-layout={layout} className={`${layouts[layout]} ${className}`} onKeyDown={event => {
      keepFocusInDialog(event);
      // Chrome consumes Escape to clear a search input before the dialog sees cancel.
      if (event.key === "Escape" && !event.defaultPrevented && event.target instanceof HTMLInputElement &&
        event.target.type === "search" && event.target.closest("dialog") === event.currentTarget) {
        event.preventDefault();
        onDismiss();
      }
    }}
    onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onDismiss(); }}
    onPointerDown={event => { pressed.current = event.button === 0 && outside(event) ? event.pointerId : null; }}
    onPointerCancel={() => { pressed.current = null; }}
    onPointerUp={event => {
      const dismiss = dismissOnBackdrop && pressed.current === event.pointerId && outside(event);
      pressed.current = null;
      if (dismiss) onDismiss();
    }}
  />;
}

export const dialogBody = "min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere]";
export const dialogFooter = "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--line)] px-4 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))]";
