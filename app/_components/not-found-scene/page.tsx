"use client";

import Link from "next/link";
import { useI18n } from "../../_lib/i18n-provider";
import { Button } from "../ui/controls";
import { Icon } from "../ui/icon";
import { PixelSceneStage, usePixelSceneStage } from "../pixel-scene/stage";
import "./page.css";

const loadNotFound = () => import("./descriptor");

export default function NotFoundScenePage({ title }: { title?: string }) {
  const { t } = useI18n();
  const { root, ...stage } = usePixelSceneStage(loadNotFound, undefined);
  return <main className="mcmods-not-found" ref={root}>
    {title && <meta name="robots" content="noindex, nofollow" />}
    <PixelSceneStage stage={stage} data-nf="stage" role="img" aria-label={t("missingScene.animation")}
      toolsClassName="mnf-tools" pauseProps={{ "data-nf": "pause", size: 20 }}
      pauseLabel={t(stage.paused ? "missingScene.resume" : "missingScene.pause")} />
    <div className="mnf-copy">
      <h1><span className="mnf-code">404 · </span>{title || t("common.pageMissing")}</h1>
      <p>{t("missingScene.description")}</p>
      <div className="mnf-actions">
        <Link className="button-primary mnf-action mnf-home" data-nf-home href="/">
          <Icon name="home" />{t("missingScene.home")}
        </Link>
        <Button hidden={!stage.ready} onClick={stage.replay} className="mnf-action" data-nf="retry">
          <Icon name="refresh" />{t("missingScene.replay")}
        </Button>
      </div>
    </div>
  </main>;
}
