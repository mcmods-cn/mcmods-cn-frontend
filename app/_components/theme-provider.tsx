"use client";

import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { resolveTheme } from "../_lib/theme.mts";
import { readBrowserStorage, writeBrowserStorage } from "../_lib/browser-storage.mts";

type Theme = "light" | "dark";

type ThemeContextValue = {
  theme: Theme;
  toggleTheme: (event?: React.MouseEvent<HTMLElement>) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);
const themeEvent = "mcmods-theme-change";

function revealOrigin(event?: React.MouseEvent<HTMLElement>) {
  if (!event) return { x: window.innerWidth, y: 0 };
  if (event.detail > 0) return { x: event.clientX, y: event.clientY };
  const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
}

// During root capture Chrome can retarget taps to <html>, even with pointer-events:
// none on the overlay. Only forward hits inside the original toggle, keeping focus
// and the mobile preferences open on pointerdown.
function keepToggleInteractive(button: HTMLElement, signal: AbortSignal) {
  const forward = (event: MouseEvent) => {
    if (event.target !== document.documentElement || event.button !== 0 || !button.isConnected) return;
    const { left, top, right, bottom } = button.getBoundingClientRect();
    if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === "click") button.dispatchEvent(new MouseEvent("click", event));
  };
  window.addEventListener("pointerdown", forward, { capture: true, signal });
  window.addEventListener("click", forward, { capture: true, signal });
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useSyncExternalStore(subscribeTheme, getInitialTheme, () => "light" as const);
  const activeTransition = useRef<ViewTransition | null>(null);

  // The server snapshot is light. Reapply the same live preference as the
  // head script before a child can mount its canvas, including on hydration.
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", getInitialTheme() === "dark");
  }, [theme]);

  const toggleTheme = useCallback((event?: React.MouseEvent<HTMLElement>) => {
    activeTransition.current?.skipTransition();
    const root = document.documentElement;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const commit = () => flushSync(() => {
      // Even skipped transitions run their callbacks. Count each click exactly once.
      const next = getInitialTheme() === "dark" ? "light" : "dark";
      writeBrowserStorage("mcmods-theme", next);
      root.classList.toggle("dark", next === "dark");
      window.dispatchEvent(new Event(themeEvent));
    });
    if (motion.matches || typeof document.startViewTransition !== "function" ||
        typeof KeyframeEffect === "undefined" || !("pseudoElement" in KeyframeEffect.prototype)) {
      commit();
      return;
    }

    const { x, y } = revealOrigin(event);
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const center = `at ${x}px ${y}px`;
    let transition: ViewTransition;
    try {
      transition = document.startViewTransition(() => {
        root.dataset.themeTransition = "active";
        commit();
      });
    } catch {
      commit();
      return;
    }
    activeTransition.current = transition;
    const listeners = new AbortController();
    if (event) keepToggleInteractive(event.currentTarget, listeners.signal);
    motion.addEventListener("change", () => transition.skipTransition(), { signal: listeners.signal });
    let reveal: Animation | undefined;
    void transition.ready.then(() => {
      if (activeTransition.current !== transition || motion.matches) return;
      reveal = root.animate({ clipPath: [`circle(0px ${center})`, `circle(${radius}px ${center})`] }, {
        duration: 420,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        pseudoElement: "::view-transition-new(root)",
      });
    }).catch(() => { /* Skipping before the snapshots are ready rejects ready. */ });
    void transition.finished.catch(() => { /* Always release the scoped styles below. */ }).finally(() => {
      listeners.abort();
      // Skipping the snapshots alone can leave the WAAPI effect on the root.
      reveal?.cancel();
      if (activeTransition.current === transition) {
        activeTransition.current = null;
        delete root.dataset.themeTransition;
      }
    });
  }, []);

  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return value;
}

function getInitialTheme(): Theme {
  if (typeof window === "undefined") {
    return "light";
  }
  // The storage helper also keeps failed writes in memory. A successful write
  // must not mask a later removal of the preference or a system theme change.
  const saved = readBrowserStorage("mcmods-theme");
  return resolveTheme(saved, window.matchMedia("(prefers-color-scheme: dark)").matches);
}

function subscribeTheme(onChange: () => void) {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const storage = (event: StorageEvent) => {
    if (event.key === "mcmods-theme" || event.key === null) {
      onChange();
    }
  };
  window.addEventListener(themeEvent, onChange);
  window.addEventListener("storage", storage);
  media.addEventListener("change", onChange);
  return () => {
    window.removeEventListener(themeEvent, onChange);
    window.removeEventListener("storage", storage);
    media.removeEventListener("change", onChange);
  };
}
