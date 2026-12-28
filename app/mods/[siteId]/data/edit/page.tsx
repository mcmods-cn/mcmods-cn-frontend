import { publicId } from "../../../../_lib/page-query.mts";
import { InvalidPageQuery } from "../../../../_components/page-feedback";
import { ModContentManager } from "../../../../_components/mod-content-manager";

export default async function EditModContentPage({ params, searchParams }: { params: Promise<{ siteId: string }>; searchParams: Promise<{ import?: string | string[]; version?: string | string[]; new?: string | string[] }> }) {
  const { siteId } = await params;
  const query = await searchParams;
  const version = query.version === undefined ? "" : publicId(query.version);
  if (version === null || Array.isArray(query.new) || Array.isArray(query.import)) return <InvalidPageQuery cleanHref={"/mods/" + encodeURIComponent(siteId) + "/data/edit"} projectHref={"/mods/" + encodeURIComponent(siteId)} />;
  const importSource = query.import === "icon" || query.import === "exporter" || query.import === "iconrenderer" || query.import === "letmeseesee" || query.import === "irr" ? query.import : "";
  return <ModContentManager createNew={query.new === "1"} importSource={importSource} siteId={siteId} versionId={version} />;
}
