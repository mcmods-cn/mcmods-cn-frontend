"use client";

import { anchorFrame } from "../../_lib/anchor-frame";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from "react";

type Target = {
  "aria-describedby"?: string;
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
  onPointerLeave: () => void;
  onPointerDown: () => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
};

export function useTooltip(label: string, description?: string) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  const timer = useRef<number>(0);
  const pending = useRef<AbortController | null>(null);
  const [anchor, setAnchor] = useState<HTMLElement>();
  const cancel = () => { pending.current?.abort(); window.clearTimeout(timer.current); };
  const hide = () => { cancel(); setAnchor(undefined); };
  const leave = () => { cancel(); timer.current = window.setTimeout(() => setAnchor(undefined), 120); };
  useEffect(() => () => { pending.current?.abort(); window.clearTimeout(timer.current); }, []);

  useLayoutEffect(() => {
    const node = tip.current;
    if (!anchor || !node) return;
    // Native top layer also works inside modal dialogs and clipping ancestors.
    node.showPopover();
    let last = "";
    const measure = () => {
      const rect = anchor.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = node;
      const above = rect.bottom + height + 12 > window.innerHeight;
      const left = Math.max(8, Math.min(rect.left + (rect.width - width) / 2, window.innerWidth - width - 8));
      const top = Math.max(8, above ? rect.top - height - 6 : rect.bottom + 6);
      const origin = (rect.left + rect.width / 2 - left) + "px " + (above ? "bottom" : "top");
      const geometry = [left, top, origin].join(":");
      if (last === geometry) return;
      last = geometry;
      return () => {
        node.style.left = left + "px";
        node.style.top = top + "px";
        node.style.transformOrigin = origin;
        node.dataset.side = above ? "top" : "bottom";
      };
    };
    const position = anchorFrame(measure);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" || (event.target === anchor && ["Enter", " "].includes(event.key))) {
        window.clearTimeout(timer.current);
        setAnchor(undefined);
      }
    };
    measure()?.();
    window.addEventListener("keydown", escape, true);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      position.cancel();
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
      if (node.isConnected && node.matches(":popover-open")) node.hidePopover();
    };
  }, [anchor, label, description]);

  const trigger: Target = {
    "aria-describedby": description && description !== label ? id : undefined,
    onPointerEnter(event) {
      if (event.pointerType === "touch") return;
      cancel();
      const target = event.currentTarget;
      const controller = pending.current = new AbortController();
      window.addEventListener("keydown", key => { if (key.key === "Escape") hide(); },
        { signal: controller.signal, capture: true });
      timer.current = window.setTimeout(() => {
        controller.abort();
        if (target.isConnected && !target.matches(":disabled")) setAnchor(target);
      }, 350);
    },
    onPointerLeave: leave,
    onPointerDown: hide,
    onFocus(event) {
      cancel();
      if (event.currentTarget.matches(":focus-visible")) setAnchor(event.currentTarget);
    },
    onBlur: hide,
  };
  const tooltip = <span id={id} ref={tip} role="tooltip" popover="manual" className="ui-tooltip"
    onPointerEnter={cancel} onPointerLeave={leave}>{description || label}</span>;
  return { trigger, tooltip };
}

export function Tooltip({ label, description, children }: {
  label: string;
  description?: string;
  children: (trigger: Target) => ReactNode;
}) {
  const { trigger, tooltip } = useTooltip(label, description);
  return <>{children(trigger)}{tooltip}</>;
}
