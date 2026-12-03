"use client";

import type { ComponentPropsWithoutRef } from "react";
import { keepFocusInDialog, usePickerDialog } from "./picker-dialog-focus";

const viewportClasses = "fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-transparent text-inherit";
const layouts = {
  centered: `${viewportClasses} place-items-center open:grid`,
  drawer: `${viewportClasses} open:flex`,
  panel: "",
};

type Props = Pick<ComponentPropsWithoutRef<"dialog">, "aria-label" | "aria-labelledby" | "aria-busy" | "className" | "children"> & {
  onDismiss: () => void;
  dismissOnBackdrop?: boolean;
  layout?: keyof typeof layouts;
};

export function PickerDialog({ onDismiss, dismissOnBackdrop = true, layout = "centered", className = "", ...props }: Props) {
  const ref = usePickerDialog(true);
  return <dialog {...props} ref={ref} className={`${layouts[layout]} ${className}`} onKeyDown={keepFocusInDialog}
    onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onDismiss(); }}
    onMouseDown={(event) => { if (dismissOnBackdrop && event.target === event.currentTarget) onDismiss(); }}
  />;
}
