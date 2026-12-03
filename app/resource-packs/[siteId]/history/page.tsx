import { SimpleProjectHistory } from "../../../_components/content-history";

export default async function ResourcePacksHistoryPage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  return <SimpleProjectHistory kind="resource_pack" siteId={siteId} />;
}
