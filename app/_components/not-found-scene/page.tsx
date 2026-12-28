"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../_lib/i18n-provider";
import { useTheme } from "../theme-provider";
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
      <button type="button" data-nf="pause" title={pauseLabel} aria-label={pauseLabel}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path data-nf="stateGlyph" d={paused
            ? "M6 2h3v2h3v2h3v2h3v2h3v4h-3v2h-3v2h-3v2H9v2H6z"
            : "M5 3h5v18H5zm9 0h5v18h-5z"} />
        </svg>
      </button>
    </div>
    <div className="mnf-copy">
      <h1><span className="mnf-code">404 · </span>{title || t("common.pageMissing")}</h1>
      <p>{t("missingScene.description")}</p>
      <div className="mnf-actions">
        <Link className="mnf-action mnf-home" data-nf-home href="/">
          <span className="mnf-surface">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 2h4v2h2v2h2v2h2v2h2v3h-3v8h-5v-6h-4v6H5v-8H2v-3h2V8h2V6h2V4h2z" /></svg>
            {t("missingScene.home")}
          </span>
        </Link>
        <button hidden={paused === undefined} className="mnf-action" type="button" data-nf="retry">
          <span className="mnf-surface">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 2h7v2h3v3h2v3h-3V8h-2V6h-2V5h-4v1H8v2H6v2h3v3H1V5h3v2h1V5h2V4h2zm11 12h2v4h-2v2h-3v2H8v-2H5v-3H3v-2h4v2h2v2h6v-1h2v-2h1v-2z" /></svg>
            {t("missingScene.replay")}
          </span>
        </button>
      </div>
    </div>
  </main>;
}
