import { SimpleProjectHistory } from "../../../_components/content-history";

export default async function DatapacksHistoryPage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  return <SimpleProjectHistory kind="datapack" siteId={siteId} />;
}
