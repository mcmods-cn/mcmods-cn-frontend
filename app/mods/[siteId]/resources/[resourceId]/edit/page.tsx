import { parseResourceQuery, type ResourceQuery } from "../../../../../_lib/page-query.mts";
import { InvalidPageQuery } from "../../../../../_components/page-feedback";
import { ModContentResourceEditor } from "../../../../../_components/mod-content-resource-editor";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ siteId: string; resourceId: string }>;
  searchParams: Promise<ResourceQuery>;
}) {
  const [{ siteId, resourceId }, raw] = await Promise.all([params, searchParams]);
  const query = parseResourceQuery(raw);
  const project = `/mods/${encodeURIComponent(siteId)}`;
  if (!query) return <InvalidPageQuery projectHref={project} cleanHref={project + "/resources/" + encodeURIComponent(resourceId) + "/edit"} />;
  return <ModContentResourceEditor
    mode="edit"
    resourceId={resourceId}
    sectionId={query.section || ""}
    siteId={siteId}
    versionId={query.version || ""}
  />;
}
