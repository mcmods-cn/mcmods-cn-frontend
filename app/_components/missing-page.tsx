"use client";

import { lazy } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "../_lib/i18n-provider";
import { PageFeedback } from "./page-feedback";

// Next includes its root not-found boundary in every route. Keep the stage
// out of that bundle while allowing the HTML to render on the server.
export const MissingPage = lazy(() => import("./not-found-scene/page"));

export function isNonPageRequest(path: string) {
  return /^\/(?:api|_next)(?:\/|$)|\.(?:m?js|css|map|ico|svg|webp|png|jpe?g|gif|avif|woff2?|ttf|txt|xml|json)$/i.test(path);
}

export function MissingDocument() {
  const { t } = useI18n();
  const path = usePathname();
  // Preserve the existing plain fallback for non-page misses. No rewrites.
  if (isNonPageRequest(path)) {
    return <PageFeedback title={t("common.pageMissing")} action={<Link className="button-primary" href="/">{t("common.home")}</Link>} />;
  }
  return <MissingPage />;
}
