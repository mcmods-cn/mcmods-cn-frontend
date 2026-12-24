import { parseResourceQuery, type ResourceQuery } from "../../../../../_lib/page-query.mts";
import { InvalidPageQuery } from "../../../../../_components/page-feedback";
import { ContentHistory } from "../../../../../_components/content-history";

export default async function Page({ params, searchParams }: { params: Promise<{ siteId: string; resourceId: string }>; searchParams: Promise<ResourceQuery> }) {
  const [{ siteId, resourceId }, raw] = await Promise.all([params, searchParams]);
  const query = parseResourceQuery(raw);
  const project = `/mods/${encodeURIComponent(siteId)}`;
  if (!query) return <InvalidPageQuery projectHref={project} cleanHref={project + "/resources/" + encodeURIComponent(resourceId)} />;
  const version = query.version || "";
  const detailQuery = new URLSearchParams();
  if (version) detailQuery.set("version", version);
  if (query.section) detailQuery.set("section", query.section);
  const historyQuery = new URLSearchParams();
  if (version) historyQuery.set("version", version);
  return <ContentHistory
    backHref={`/mods/${encodeURIComponent(siteId)}/resources/${encodeURIComponent(resourceId)}${detailQuery.size ? `?${detailQuery}` : ""}`}
    endpoint={`/api/v1/mods/${encodeURIComponent(siteId)}/content-resources/${encodeURIComponent(resourceId)}/history${historyQuery.size ? `?${historyQuery}` : ""}`}
    titleKey="contentHistory.resourceTitle"
  />;
}
