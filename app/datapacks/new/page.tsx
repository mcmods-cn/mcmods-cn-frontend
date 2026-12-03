import { InvalidProjectImport } from "../../_components/page-feedback";
import { parseProjectImportQuery, type ProjectImportQuery } from "../../_lib/project-import-query.mts";
import { simpleProjectImportProviders } from "../../_lib/simple-project-api";
import { SimpleProjectEditor } from "../../_components/simple-project-editor";

export default async function NewDatapacksPage({ searchParams }: { searchParams: Promise<ProjectImportQuery> }) {
  const source = parseProjectImportQuery(await searchParams, simpleProjectImportProviders("datapack"));
  if (!source) return <InvalidProjectImport manualPath="/datapacks/new" />;
  return <SimpleProjectEditor {...source} projectType="datapack" />;
}
