import { InvalidProjectImport } from "../../_components/page-feedback";
import { parseProjectImportQuery, type ProjectImportQuery } from "../../_lib/project-import-query.mts";
import { simpleProjectImportProviders } from "../../_lib/simple-project-api";
import { SimpleProjectEditor } from "../../_components/simple-project-editor";

export default async function NewMapsPage({ searchParams }: { searchParams: Promise<ProjectImportQuery> }) {
  const source = parseProjectImportQuery(await searchParams, simpleProjectImportProviders("map"));
  if (!source) return <InvalidProjectImport manualPath="/maps/new" />;
  return <SimpleProjectEditor {...source} projectType="map" />;
}
