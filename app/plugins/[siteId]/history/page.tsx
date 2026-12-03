import { SimpleProjectHistory } from "../../../_components/content-history";

export default async function PluginsHistoryPage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  return <SimpleProjectHistory kind="plugin" siteId={siteId} />;
}
