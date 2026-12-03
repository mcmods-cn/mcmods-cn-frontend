import { SimpleProjectHistory } from "../../../_components/content-history";

export default async function AddonsHistoryPage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  return <SimpleProjectHistory kind="addon" siteId={siteId} />;
}
