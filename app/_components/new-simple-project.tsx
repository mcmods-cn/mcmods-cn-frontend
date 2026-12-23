import { InvalidProjectImport } from "./page-feedback";
import { parseProjectImportQuery, type ProjectImportQuery } from "../_lib/project-import-query.mts";
import { simpleProjectConfig, simpleProjectImportProviders, type SimpleProjectType } from "../_lib/simple-project-api";
import { SimpleProjectEditor } from "./simple-project-editor";

export function newSimpleProjectPage(type: SimpleProjectType) {
  return async function NewProject({ searchParams }: { searchParams: Promise<ProjectImportQuery> }) {
    const config = simpleProjectConfig(type);
    const source = parseProjectImportQuery(await searchParams, simpleProjectImportProviders(type));
    if (!source) return <InvalidProjectImport manualPath={config.path + "/new"} />;
    return <SimpleProjectEditor {...source} projectType={type} />;
  };
}
