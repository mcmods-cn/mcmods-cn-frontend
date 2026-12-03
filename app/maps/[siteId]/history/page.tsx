import { SimpleProjectHistory } from "../../../_components/content-history";

export default async function MapsHistoryPage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  return <SimpleProjectHistory kind="map" siteId={siteId} />;
}
