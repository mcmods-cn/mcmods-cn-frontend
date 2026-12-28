"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../_lib/i18n-provider";
import { useTheme } from "../theme-provider";
import { Button } from "../ui/controls";
import { Icon } from "../ui/icon";
import { IconButton } from "../ui/icon-button";
import { mountNotFound, type NotFoundScene } from "./adapter.mjs";
import "./page.css";

export default function NotFoundScenePage({ title }: { title?: string }) {
  const { t } = useI18n();
  const { theme } = useTheme();
  const root = useRef<HTMLElement>(null);
  const scene = useRef<NotFoundScene | null>(null);
  const [paused, setPaused] = useState<boolean>();

  useEffect(() => {
    scene.current?.setNight(theme === "dark");
  }, [theme]);

  useEffect(() => {
    const node = root.current!;
    if (!node.querySelector("canvas")?.getContext("2d", { alpha: false })) return;
    const controller = mountNotFound(node, {
      night: document.documentElement.classList.contains("dark"),
      onPauseChange: setPaused,
    });
    scene.current = controller;
    return () => {
      scene.current = null;
      controller.destroy();
    };
  }, []);

  const pauseLabel = t(paused ? "missingScene.resume" : "missingScene.pause");
  return <main className="mcmods-not-found" ref={root}>
    {title && <meta name="robots" content="noindex, nofollow" />}
    <canvas hidden={paused === undefined} data-nf="stage" role="img" aria-label={t("missingScene.animation")} />
    <div hidden={paused === undefined} className="mnf-tools">
      <IconButton data-nf="pause" label={pauseLabel} icon={paused ? "play" : "pause"} size={20} />
    </div>
    <div className="mnf-copy">
      <h1><span className="mnf-code">404 · </span>{title || t("common.pageMissing")}</h1>
      <p>{t("missingScene.description")}</p>
      <div className="mnf-actions">
        <Link className="button-primary mnf-action mnf-home" data-nf-home href="/">
          <Icon name="home" />{t("missingScene.home")}
        </Link>
        <Button hidden={paused === undefined} className="mnf-action" data-nf="retry">
          <Icon name="refresh" />{t("missingScene.replay")}
        </Button>
      </div>
    </div>
  </main>;
}
