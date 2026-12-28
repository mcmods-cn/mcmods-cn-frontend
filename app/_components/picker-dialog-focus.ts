import { useEffect, useRef, type KeyboardEvent } from "react";

let modalCount = 0;
let originalOverflow = "";

export function usePickerDialog(open: boolean) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("[data-initial-focus]")?.focus({ preventScroll: true });
    if (modalCount++ === 0) {
      originalOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    return () => {
      if (dialog?.open) dialog.close();
      if (--modalCount === 0) document.body.style.overflow = originalOverflow;
      if (previousFocus?.isConnected && previousFocus !== document.body) previousFocus.focus({ preventScroll: true });
      else {
        const scope = document.querySelector("dialog[open]") ?? document.querySelector("main");
        scope?.querySelector<HTMLElement>("button:enabled, a[href], input:enabled")?.focus({ preventScroll: true });
      }
    };
  }, [open]);
  return dialogRef;
}

export function keepFocusInDialog(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.target instanceof Element && event.target.closest("dialog") !== event.currentTarget) return;
  if (event.key === "Escape") event.stopPropagation();
  if (event.key !== "Tab") return;
  const controls = [...event.currentTarget.querySelectorAll<HTMLElement>(
    "button, input, select, textarea, a[href], summary, iframe, [tabindex]",
  )].filter((control) => control.closest("dialog") === event.currentTarget && control.tabIndex >= 0 && !control.matches(":disabled") && control.getClientRects().length > 0);
  const first = controls[0];
  const last = controls.at(-1);
  if (!first || !last) {
    event.preventDefault();
    event.currentTarget.focus();
    return;
  }
  if (event.shiftKey ? document.activeElement === first || document.activeElement === event.currentTarget : document.activeElement === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}
