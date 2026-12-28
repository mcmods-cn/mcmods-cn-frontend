"use client";

import Link from "next/link";
import { PageFeedback } from "./_components/page-feedback";
import { useI18n } from "./_lib/i18n-provider";

export default function RouteError({ retry, reset }: { retry?: () => void; reset: () => void }) {
  const { t } = useI18n();
  return <PageFeedback title={t("common.loadFailed")} tone="danger" action={<div className="flex flex-wrap gap-3">
    <button className="button-primary" type="button" onClick={retry ?? reset}>{t("common.retry")}</button>
    <Link className="button-secondary" href="/">{t("common.home")}</Link>
  </div>} />;
}
