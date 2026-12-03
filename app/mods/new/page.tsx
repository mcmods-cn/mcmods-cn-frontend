import { InvalidProjectImport } from "../../_components/page-feedback";
import { parseProjectImportQuery, type ProjectImportQuery } from "../../_lib/project-import-query.mts";
import { ModEditor } from "../../_components/mod-editor";

export default async function NewModPage({ searchParams }: { searchParams: Promise<ProjectImportQuery> }) {
  const source = parseProjectImportQuery(await searchParams, ["modrinth", "curseforge", "github"]);
  if (!source) return <InvalidProjectImport manualPath="/mods/new" />;
  return <ModEditor {...source} />;
}
