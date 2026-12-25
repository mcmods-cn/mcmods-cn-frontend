"use client";

import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { Icon, type IconName, type IconSize } from "./icon";
import { Tooltip } from "./tooltip";

type IconProps = {
  label: string;
  icon: IconName;
  size?: IconSize;
  tooltip?: string;
  badge?: ReactNode;
  tone?: "neutral" | "danger" | "accent";
};
type TriggerKeys = "children" | "aria-label" | "onPointerEnter" | "onPointerLeave" | "onPointerDown" | "onFocus" | "onBlur";

type ButtonProps = IconProps & Omit<ComponentProps<"button">, TriggerKeys> & {
  busy?: boolean;
  pressed?: boolean;
  expanded?: boolean;
  controls?: string;
};

export function IconButton({ label, icon, tooltip, size, badge, busy, pressed, expanded, controls,
  tone, className = "", type = "button", disabled, ...props }: ButtonProps) {
  return <Tooltip label={label} description={tooltip}>{trigger =>
    <button type={type} className={`icon-button ${className}`} data-tone={tone} disabled={disabled || busy}
      aria-label={label} aria-pressed={pressed} aria-expanded={expanded} aria-controls={controls}
      aria-busy={busy || undefined} {...trigger} {...props}>
      <Icon name={busy ? "loader" : icon} size={size} className={busy ? "ui-spinner" : undefined} />
      {badge}
    </button>}
  </Tooltip>;
}

export function IconLink({ label, icon, tooltip, size, badge, tone, className = "", ...props }:
  IconProps & Omit<ComponentProps<typeof Link>, TriggerKeys>) {
  return <Tooltip label={label} description={tooltip}>{trigger =>
    <Link className={`icon-button ${className}`} data-tone={tone} aria-label={label} {...trigger} {...props}>
      <Icon name={icon} size={size} />
      {badge}
    </Link>}
  </Tooltip>;
}
