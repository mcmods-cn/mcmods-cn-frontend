"use client";

import Link from "next/link";
import { PageFeedback } from "./_components/page-feedback";
import { useI18n } from "./_lib/i18n-provider";

export default function NotFound() {
  const { t } = useI18n();
  return <PageFeedback title={t("common.pageMissing")} action={<Link className="button-primary" href="/">{t("common.home")}</Link>} />;
}
