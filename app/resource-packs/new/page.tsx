import { InvalidProjectImport } from "../../_components/page-feedback";
import { parseProjectImportQuery, type ProjectImportQuery } from "../../_lib/project-import-query.mts";
import { simpleProjectImportProviders } from "../../_lib/simple-project-api";
import { SimpleProjectEditor } from "../../_components/simple-project-editor";

export default async function NewResourcePacksPage({ searchParams }: { searchParams: Promise<ProjectImportQuery> }) {
  const source = parseProjectImportQuery(await searchParams, simpleProjectImportProviders("resource_pack"));
  if (!source) return <InvalidProjectImport manualPath="/resource-packs/new" />;
  return <SimpleProjectEditor {...source} projectType="resource_pack" />;
}
