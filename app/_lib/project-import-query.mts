import { canonicalImportURL, importSourceSpecs, type ImportableProjectType } from "./project-import-source.mts";
export type ProjectImportQuery = Partial<Record<"method" | "provider" | "url", string | string[]>>;

export function parseProjectImportQuery(query: ProjectImportQuery, projectType: ImportableProjectType) {
  if (Array.isArray(query.method) || Array.isArray(query.provider) || Array.isArray(query.url)) return null;
  if (query.method !== undefined && query.provider !== undefined) return null;
  const method = (query.method ?? query.provider ?? "manual").trim();
  const url = query.url?.trim() || "";
  if (method === "manual") return url || query.url !== undefined ? null : { importMethod: method, importURL: "" };
  const provider = importSourceSpecs[projectType].providers.find((candidate) => candidate === method);
  const importURL = provider && canonicalImportURL(projectType, provider, url);
  return importURL ? { importMethod: method, importURL } : null;
}
