"use client";

import { useCallback, useState } from "react";

type RotationClock = {
  listeners: Set<() => void>;
  timer: number;
};

const rotationClocks = new Map<number, RotationClock>();

function subscribeToRotationClock(intervalMilliseconds: number, listener: () => void) {
  let clock = rotationClocks.get(intervalMilliseconds);
  if (!clock) {
    const listeners = new Set<() => void>();
    clock = {
      listeners,
      timer: window.setInterval(() => {
        for (const notify of listeners) notify();
      }, intervalMilliseconds),
    };
    rotationClocks.set(intervalMilliseconds, clock);
  }
  clock.listeners.add(listener);
  return () => {
    clock.listeners.delete(listener);
    if (clock.listeners.size) return;
    window.clearInterval(clock.timer);
    if (rotationClocks.get(intervalMilliseconds) === clock) {
      rotationClocks.delete(intervalMilliseconds);
    }
  };
}

export function useRotatingValue<T>(
  values: readonly T[] | undefined,
  intervalMilliseconds = 1200,
) {
  const length = values?.length ?? 0;
  const [index, setIndex] = useState(0);

  const ref = useCallback((node: HTMLElement | null) => {
    if (!node || length <= 1) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = !("IntersectionObserver" in window);
    let unsubscribe: (() => void) | undefined;
    const update = () => {
      const running = visible && !media.matches && document.visibilityState === "visible"
        && !node.matches(":hover, :focus-within");
      if (running) {
        unsubscribe ??= subscribeToRotationClock(intervalMilliseconds, () => setIndex(current => (current + 1) % length));
      } else {
        unsubscribe?.();
        unsubscribe = undefined;
      }
    };
    const observer = visible ? undefined : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    observer?.observe(node);
    const events = ["pointerenter", "pointerleave", "focusin", "focusout"];
    for (const event of events) node.addEventListener(event, update);
    document.addEventListener("visibilitychange", update);
    media.addEventListener("change", update);
    update();
    return () => {
      observer?.disconnect();
      for (const event of events) node.removeEventListener(event, update);
      document.removeEventListener("visibilitychange", update);
      media.removeEventListener("change", update);
      unsubscribe?.();
    };
  }, [intervalMilliseconds, length]);

  return { value: length ? values?.[index % length] : undefined, ref };
}
