"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { useTheme } from "./theme-provider";
import type { LoginScene } from "./login-scene/adapter.mjs";
import { IconButton } from "./ui/icon-button";
import "./login-scene/page.css";

export function useLoginScene(passwordVisible: boolean) {
  const { t, locale } = useI18n();
  const { theme } = useTheme();
  const stage = useRef<HTMLElement>(null);
  const controller = useRef<LoginScene | null>(null);
  const [paused, setPaused] = useState(false);
  const current = useRef({ passwordVisible, paused });
  const lines = useRef<Record<number, string>>({});

  // Dialogue is decorative and never blocks the initial authentication bundle.
  useEffect(() => {
    const controller = new AbortController();
    lines.current = {};
    void fetch(`/api/ui-messages/${locale}/dialogue`, { signal: controller.signal, credentials: "omit" })
      .then(response => response.ok ? response.json() : null)
      .then(data => {
        if (!controller.signal.aborted && data?.loginDialogue) lines.current = data.loginDialogue;
      })
      .catch(() => { /* The renderer has the original lines for offline fallback. */ });
    return () => controller.abort();
  }, [locale]);

  useLayoutEffect(() => {
    current.current = { passwordVisible, paused };
    const scene = controller.current;
    if (!scene) return;
    scene.setPaused(paused);
    scene.setPasswordVisible(passwordVisible);
    scene.sync();
  }, [passwordVisible, paused]);

  useEffect(() => {
    controller.current?.setNight(theme === "dark");
  }, [theme]);

  useEffect(() => {
    const root = stage.current!;
    if (!root.querySelector("canvas")?.getContext("2d", { alpha: false })) return;
    let disposed = false;
    const header = document.querySelector<HTMLElement>(".site-header");
    const size = new ResizeObserver(() => controller.current?.resize());
    if (header) size.observe(header);
    void import("./login-scene/adapter.mjs").then(({ mountLogin }) => {
      if (disposed || !root.isConnected) return;
      controller.current = mountLogin(root, {
        // The site's pre-paint theme script precedes the first React snapshot.
        night: document.documentElement.classList.contains("dark"),
        viewportHeight: () => window.innerHeight - (header?.offsetHeight ?? 0),
        passwordVisible: current.current.passwordVisible,
        paused: current.current.paused,
        dialogue: id => lines.current[id],
      });
    });
    return () => {
      disposed = true;
      size.disconnect();
      controller.current?.destroy();
      controller.current = null;
    };
  }, []);

  return {
    stage,
    beforeReveal: () => controller.current?.setPasswordVisible(true),
    scene: <>
      <canvas data-mc-scene aria-hidden="true" />
      <IconButton icon={paused ? "play" : "pause"} label={t(paused ? "login.resumeScene" : "login.pauseScene")}
        className="mc-pause absolute bg-[var(--panel)] motion-reduce:hidden"
        onClick={() => setPaused(value => !value)} />
    </>,
  };
}
