import { CatalogPageFallback } from "../../_components/catalog-list-ui";
import { Suspense } from "react";
import { publicRecord } from "../../_lib/page-metadata";
import { serverPreview } from "../../_lib/server-preview.mts";
import { ServerDetail } from "../../_components/server-detail";

async function PublicServerDetail({ serverId }: { serverId: string }) {
  const { data } = await publicRecord("/api/v1/servers/" + serverId);
  return <ServerDetail serverId={serverId} preview={serverPreview(serverId, data)} />;
}

export default async function ServerDetailPage({ params }: { params: Promise<{ serverId: string }> }) {
  const { serverId } = await params;
  return (
    <Suspense fallback={<CatalogPageFallback />}>
      <PublicServerDetail serverId={serverId} />
    </Suspense>
  );
}
