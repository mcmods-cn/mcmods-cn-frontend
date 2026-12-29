"use client";

import { useEffect, useMemo, useRef } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { PixelSceneStage, usePixelSceneStage } from "./pixel-scene/stage";
import "./login-scene/page.css";

const loadLogin = () => import("./login-scene/descriptor");

export function useLoginScene(passwordVisible: boolean) {
  const { t, locale } = useI18n();
  const lines = useRef<Record<number, string>>({});
  const options = useMemo(() => ({
    passwordVisible, dialogue: (id: number) => lines.current[id],
  }), [passwordVisible]);
  const stage = usePixelSceneStage(loadLogin, options);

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

  return {
    stage: stage.root,
    beforeReveal: () => stage.update({ ...options, passwordVisible: true }),
    scene: <PixelSceneStage stage={stage} data-mc-scene aria-hidden="true"
      pauseLabel={t(stage.paused ? "login.resumeScene" : "login.pauseScene")}
      pauseProps={{ className: "mc-pause absolute motion-reduce:hidden" }} />,
  };
}
