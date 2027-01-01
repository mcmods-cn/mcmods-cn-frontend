"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

type TooltipPosition = {
  left: number;
  top: number;
  above: boolean;
};

export function FloatingTooltip({
  children,
  content,
  className = "",
  directTouch = false,
}: {
  children: React.ReactNode;
  content: React.ReactNode;
  className?: string;
  directTouch?: boolean;
}) {
  const tooltipId = useId();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<TooltipPosition | null>(null);

  const armed = useRef(false);
  function close() {
    armed.current = false;
    setPosition(null);
  }

  function openTooltip() {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const bounds = anchor.getBoundingClientRect();
    const halfWidth = 104;
    const below = bounds.bottom + 54 <= window.innerHeight;
    setPosition({
      left: Math.max(halfWidth + 8, Math.min(bounds.left + bounds.width / 2, window.innerWidth - halfWidth - 8)),
      top: below ? bounds.bottom + 4 : bounds.top - 4,
      above: !below,
    });
  }

  useEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const trigger = anchor.closest<HTMLElement>("a,button,[tabindex]") ?? anchor;
    if (trigger === anchor) anchor.tabIndex = 0;
    const previous = trigger.getAttribute("aria-describedby");
    trigger.setAttribute("aria-describedby", [previous, tooltipId].filter(Boolean).join(" "));
    let touched = false;
    const press = (event: PointerEvent) => { touched = event.pointerType === "touch"; };
    const click = (event: MouseEvent) => {
      if (directTouch || !touched || armed.current || event.detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
      armed.current = true;
      openTooltip();
    };
    trigger.addEventListener("focus", openTooltip);
    trigger.addEventListener("blur", close);
    trigger.addEventListener("pointerdown", press);
    trigger.addEventListener("click", click, true);
    return () => {
      const ids = trigger.getAttribute("aria-describedby")?.split(/\s+/).filter(id => id !== tooltipId);
      if (ids?.length) trigger.setAttribute("aria-describedby", ids.join(" "));
      else trigger.removeAttribute("aria-describedby");
      trigger.removeEventListener("focus", openTooltip);
      trigger.removeEventListener("blur", close);
      trigger.removeEventListener("pointerdown", press);
      trigger.removeEventListener("click", click, true);
    };
  }, [directTouch, tooltipId]);

  const open = !!position;
  useEffect(() => {
    const anchor = anchorRef.current;
    if (!open || !anchor) return;
    const trigger = anchor.closest<HTMLElement>("a,button,[tabindex]") ?? anchor;
    const keydown = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    const outside = (event: PointerEvent) => { if (!trigger.contains(event.target as Node)) close(); };
    const reposition = () => {
      const bounds = anchor.getBoundingClientRect();
      if (bounds.bottom <= 0 || bounds.top >= window.innerHeight || !trigger.matches(":focus-within, :hover")) close();
      else openTooltip();
    };
    document.addEventListener("keydown", keydown);
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open]);

  return (
    <span ref={anchorRef} className={`block h-full w-full ${className}`} onPointerEnter={event => { if (event.pointerType === "mouse") openTooltip(); }} onPointerLeave={event => { if (event.pointerType === "mouse" && !event.currentTarget.closest(":focus")) setPosition(null); }}>
      {children}
      {position ? createPortal(
        <span
          className={`pointer-events-none fixed z-[110] min-w-28 max-w-52 -translate-x-1/2 whitespace-nowrap rounded border border-white/15 bg-[#171717]/95 px-2 py-1 text-left text-white shadow-xl ${position.above ? "-translate-y-full" : ""}`}
          id={tooltipId} role="tooltip"
          style={{ left: position.left, top: position.top }}
        >
          {content}
        </span>,
        document.body,
      ) : <span id={tooltipId} role="tooltip" hidden>{content}</span>}
    </span>
  );
}
