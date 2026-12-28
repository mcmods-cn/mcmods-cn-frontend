import { memo, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { startScene, type FocusPoint } from "./login-scene/motion";
import { sceneLayout } from "./login-scene/world";
import { IconButton } from "./ui/icon-button";
import styles from "./login-pixel-scene.module.css";

type Props = { focus: FocusPoint | null; passwordVisible: boolean };

export const LoginPixelScene = memo(function LoginPixelScene({ focus, passwordVisible }: Props) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof startScene> | null>(null);
  const [paused, setPaused] = useState(false);

  useLayoutEffect(() => {
    const node = canvas.current!;
    const context = node.getContext("2d", { alpha: false });
    if (!context) return;
    const controller = startScene(context);
    scene.current = controller;
    const stage = node.parentElement!;
    const hero = stage.querySelector<HTMLElement>("[data-login-hero]")!;
    const card = stage.querySelector<HTMLElement>("[data-login-card]")!;
    function measure() {
      const { width, height, left, top } = node.getBoundingClientRect();
      if (!width || !height) return;
      const header = parseFloat(getComputedStyle(stage).getPropertyValue("--site-header-height")) || 64;
      const form = card.getBoundingClientRect();
      const text = hero.getBoundingClientRect();
      controller.resize(sceneLayout(width, height, header,
        { top: form.top - top, left: form.left - left },
        { top: text.top - top + header, bottom: text.bottom - top + header, right: text.right - left },
        form.left < text.right));
    }
    const sizes = new ResizeObserver(measure);
    for (const element of [node, hero, card]) sizes.observe(element);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      window.removeEventListener("resize", measure);
      sizes.disconnect();
      controller.dispose();
      scene.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    scene.current?.update({ focus, passwordVisible, paused });
  }, [focus, passwordVisible, paused]);

  return <>
    <canvas ref={canvas} aria-hidden="true" className={styles.scene}
      data-scene-mood={passwordVisible ? "shy" : focus ? "peeking" : "idle"} />
    <IconButton icon={paused ? "play" : "pause"} label={t(paused ? "login.resumeScene" : "login.pauseScene")}
      className={`${styles.pause} absolute bg-[var(--panel)] motion-reduce:hidden`}
      onClick={() => setPaused(value => !value)} />
  </>;
});
