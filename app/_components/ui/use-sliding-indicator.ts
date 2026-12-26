"use client";

import { useLayoutEffect, type RefObject } from "react";

// The marker belongs to the positioned scroll track. Local offsets move with
// the content during native scrolling, even when the active tab wraps.
export function useSlidingIndicator(track: RefObject<HTMLElement | null>, active: string, count: number) {
  useLayoutEffect(() => {
    const row = track.current;
    if (!row) return;
    const current = row.querySelector<HTMLElement>('[aria-selected="true"], [aria-current="page"], [aria-pressed="true"]');
    function align() {
      if (!row || !current?.offsetWidth) {
        row?.removeAttribute("data-indicator");
        return;
      }
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = current;
      row.style.setProperty("--tab-x", offsetLeft + "px");
      row.style.setProperty("--tab-y", offsetTop + "px");
      row.style.setProperty("--tab-width", String(offsetWidth));
      row.style.setProperty("--tab-height", offsetHeight + "px");
      row.setAttribute("data-indicator", "");
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(row);
    row.querySelectorAll("button, a").forEach(item => observer.observe(item));
    return () => observer.disconnect();
  }, [track, active, count]);
}
