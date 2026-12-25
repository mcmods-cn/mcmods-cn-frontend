"use client";

import type { ComponentProps } from "react";
import { PickerDialog } from "../picker-dialog";

export function Dialog({ sheet, className = "", ...props }:
  Omit<ComponentProps<typeof PickerDialog>, "layout"> & { sheet?: boolean }) {
  return <PickerDialog layout="panel" className={`ui-dialog ${sheet ? "ui-sheet" : ""} ${className}`} {...props} />;
}
