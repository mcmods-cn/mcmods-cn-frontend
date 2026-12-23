import { ProjectChangelogEditor } from "../../_components/project-changelog-editor";
import { InvalidPageQuery } from "../../_components/page-feedback";
import { parseChangelogQuery, type ChangelogQuery } from "../../_lib/page-query.mts";

export default async function NewChangelogPage({ searchParams }: { searchParams: Promise<ChangelogQuery> }) {
  const target = parseChangelogQuery(await searchParams);
  return target ? <ProjectChangelogEditor {...target} /> : <InvalidPageQuery />;
}
