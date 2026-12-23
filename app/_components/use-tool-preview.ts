import { useDeferredValue, useEffect, useState, useSyncExternalStore } from "react";

const query = "(min-width: 48rem)";
function subscribe(listener: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

export function useToolPreview(mode: "edit" | "preview", source: string, delay: number) {
  const desktop = useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
  const visible = desktop || mode === "preview";
  const [settled, setSettled] = useState<string>();
  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => setSettled(source), delay);
    return () => window.clearTimeout(timer);
  }, [source, delay, visible]);
  const deferred = useDeferredValue(settled);
  return visible ? deferred : undefined;
}
