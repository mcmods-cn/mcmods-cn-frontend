import { comparisonIds } from "../../../_lib/page-query.mts";
import { InvalidPageQuery } from "../../../_components/page-feedback";
import { ModRevisionCompare } from "../../../_components/mod-history";

export default async function ModComparePage({ params, searchParams }: { params: Promise<{ siteId: string }>; searchParams: Promise<{ before?: string | string[]; after?: string | string[] }> }) {
  const { siteId } = await params;
  const pair = comparisonIds(await searchParams);
  if (!pair) return <InvalidPageQuery cleanHref={"/mods/" + encodeURIComponent(siteId) + "/history"} projectHref={"/mods/" + encodeURIComponent(siteId)} />;
  return <ModRevisionCompare siteId={siteId} {...pair} />;
}
