import { redirect } from "next/navigation";
import { MissingShortLink, ShortLinkRecovery } from "../_components/short-link-recovery";
import { publicId } from "../_lib/page-query.mts";
import { publicRecord, siteOrigin } from "../_lib/page-metadata";
import { resolveSafeShortLinkTarget } from "../_lib/short-link-state.mts";

export default async function PublicShortLinkPage({ params }: { params: Promise<{ publicId: string }> }) {
  const id = publicId((await params).publicId);
  if (!id) return <MissingShortLink />;
  const { status, data } = await publicRecord("/api/v1/public-links/" + id);
  const target = resolveSafeShortLinkTarget(data?.target, siteOrigin);
  if (target && target !== "/" + id) redirect(target);
  if (status === 404 || status === 410) return <MissingShortLink />;
  return <ShortLinkRecovery publicId={id} />;
}
