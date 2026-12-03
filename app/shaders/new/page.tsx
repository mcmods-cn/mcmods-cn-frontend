import { InvalidProjectImport } from "../../_components/page-feedback";
import { parseProjectImportQuery, type ProjectImportQuery } from "../../_lib/project-import-query.mts";
import { simpleProjectImportProviders } from "../../_lib/simple-project-api";
import { SimpleProjectEditor } from "../../_components/simple-project-editor";

export default async function NewShadersPage({ searchParams }: { searchParams: Promise<ProjectImportQuery> }) {
  const source = parseProjectImportQuery(await searchParams, simpleProjectImportProviders("shader_pack"));
  if (!source) return <InvalidProjectImport manualPath="/shaders/new" />;
  return <SimpleProjectEditor {...source} projectType="shader_pack" />;
}
