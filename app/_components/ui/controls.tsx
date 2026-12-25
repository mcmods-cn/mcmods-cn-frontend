import type { ComponentProps } from "react";
import { Icon } from "./icon";

export function Button({ busy, variant = "secondary", type = "button", className = "", children, disabled, ...props }:
  ComponentProps<"button"> & { busy?: boolean; variant?: "primary" | "secondary" }) {
  return <button type={type} disabled={busy || disabled} aria-busy={busy || undefined}
    className={`ui-button button-${variant} ${className}`} {...props}>
    <span className="ui-button-label">{children}</span>
    {busy && <Icon name="loader" className="ui-spinner" />}
  </button>;
}

type Density = { density?: "regular" | "compact" | "touch" };

export function Input({ className = "", density, ...props }: ComponentProps<"input"> & Density) {
  return <input className={`field ${className}`} data-density={density} {...props} />;
}

export function Textarea({ className = "", density, rows = 4, ...props }: ComponentProps<"textarea"> & Density) {
  return <textarea rows={rows} className={`field ${className}`} data-density={density} {...props} />;
}

export function Select({ className = "", density, ...props }: ComponentProps<"select"> & Density) {
  return <select className={`field ${className}`} data-density={density} {...props} />;
}

export function Card({ className = "", ...props }: ComponentProps<"div">) {
  return <div className={`surface ui-card ${className}`} {...props} />;
}

export function Badge({ tone, className = "", ...props }: ComponentProps<"span"> & { tone?: "accent" | "danger" | "warning" }) {
  return <span className={`ui-badge ${className}`} data-tone={tone} {...props} />;
}

export function Skeleton({ className = "", ...props }: ComponentProps<"div">) {
  return <div aria-hidden="true" className={`ui-skeleton ${className}`} {...props} />;
}
