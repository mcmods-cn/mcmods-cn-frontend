import { SimpleProjectHistory } from "../../../_components/content-history";

export default async function ShadersHistoryPage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  return <SimpleProjectHistory kind="shader_pack" siteId={siteId} />;
}
