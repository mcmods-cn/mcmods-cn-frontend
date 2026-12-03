import { InvalidProjectImport } from "../../_components/page-feedback";
import { parseProjectImportQuery, type ProjectImportQuery } from "../../_lib/project-import-query.mts";
import { ModpackEditor } from "../../_components/modpack-editor";

export default async function NewModpackPage({ searchParams }: { searchParams: Promise<ProjectImportQuery> }) {
  const source = parseProjectImportQuery(await searchParams, ["modrinth", "curseforge"]);
  if (!source) return <InvalidProjectImport manualPath="/modpacks/new" />;
  return <ModpackEditor {...source} />;
}
