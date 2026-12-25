"use client";

import type { ReactNode } from "react";
import { Icon } from "./icon";
import { Tooltip } from "./tooltip";

export function ActionDisclosure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="min-w-0 open:w-full" onKeyDown={event => {
      if (event.key === "Escape" && event.currentTarget.open) {
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <Tooltip label={label}>{trigger =>
        <summary {...trigger} className="icon-button list-none" aria-label={label}><Icon name="more" /></summary>}
      </Tooltip>
      <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-2">
        {children}
      </div>
    </details>
  );
}
