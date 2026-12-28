"use client";

import { useParams } from "next/navigation";
import { useAuthSnapshot } from "../_lib/auth";
import { publicId } from "../_lib/page-query.mts";
import { useI18n } from "../_lib/i18n-provider";
import { ShortLinkRecovery } from "../_components/short-link-recovery";
import { MissingDocument, MissingPage } from "../_components/missing-page";

export default function MissingLink() {
  const { t } = useI18n();
  const id = publicId(useParams<{ publicId: string }>().publicId);
  const { ready, user } = useAuthSnapshot();
  // Anonymous resolution masks private targets. Retry only with the browser session.
  if (id && ready && user) return <ShortLinkRecovery publicId={id} key={user.id} />;
  return id ? <MissingPage title={t("blueprints.shortLinkNotFound")} /> : <MissingDocument />;
}
