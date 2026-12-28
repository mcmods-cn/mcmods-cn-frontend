import { revisionId } from "../../../_lib/page-query.mts";
import { InvalidPageQuery } from "../../../_components/page-feedback";
import { ModImportHistory } from "../../../_components/mod-import-history";
import { ModHistory } from "../../../_components/mod-history";

export default async function ModHistoryPage({ params, searchParams }: { params: Promise<{ siteId: string }>; searchParams: Promise<{ importRevisionId?: string | string[] }> }) {
  const { siteId } = await params;
  const { importRevisionId } = await searchParams;
  const revision = revisionId(importRevisionId);
  if (importRevisionId !== undefined && !revision) return <InvalidPageQuery cleanHref={"/mods/" + encodeURIComponent(siteId) + "/history"} projectHref={"/mods/" + encodeURIComponent(siteId)} />;
  if (revision) return <ModImportHistory siteId={siteId} revisionId={revision} />;
  return <ModHistory siteId={siteId} />;
}
