export type ProjectImportQuery = Partial<Record<"method" | "provider" | "url", string | string[]>>;

export function parseProjectImportQuery(query: ProjectImportQuery, methods: readonly string[]) {
  if (Array.isArray(query.method) || Array.isArray(query.provider) || Array.isArray(query.url)) return null;
  if (query.method !== undefined && query.provider !== undefined) return null;
  const method = (query.method ?? query.provider ?? "manual").trim();
  const url = query.url?.trim() || "";
  if (method === "manual") return url || query.url !== undefined ? null : { importMethod: method, importURL: "" };
  if (!methods.includes(method) || !url) return null;
  return { importMethod: method, importURL: url };
}
