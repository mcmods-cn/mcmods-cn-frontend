import { parseResourceQuery, type ResourceQuery } from "../../../../_lib/page-query.mts";
import { InvalidPageQuery } from "../../../../_components/page-feedback";
import { ModContentResourceDetail } from "../../../../_components/mod-content-resource-detail";

export default async function Page({ params, searchParams }: { params: Promise<{ siteId: string; resourceId: string }>; searchParams: Promise<ResourceQuery> }) {
  const [{ siteId, resourceId }, raw] = await Promise.all([params, searchParams]);
  const query = parseResourceQuery(raw);
  const project = `/mods/${encodeURIComponent(siteId)}`;
  if (!query) return <InvalidPageQuery projectHref={project} cleanHref={project + "/resources/" + encodeURIComponent(resourceId)} />;
  return <ModContentResourceDetail resourceId={resourceId} sectionId={query.section || ""} siteId={siteId} versionId={query.version || ""} />;
}
