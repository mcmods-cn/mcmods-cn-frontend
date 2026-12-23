type Query = Pick<URLSearchParams, "getAll" | "toString">;

export function parseCatalogRoute(query: Query) {
  function one(key: string) {
    const values = query.getAll(key);
    return values.length === 1 ? values[0].trim() : "";
  }
  const publicId = one("publicId");
  const recipePublicId = one("recipePublicId");
  const templatePublicId = one("templatePublicId");
  const mode = one("editor");
  const valid = mode === "create" || (mode === "recipe-edit" && recipePublicId && query.getAll("publicId").length <= 1)
    || (publicId && (mode === "edit" || mode === "template-create" || mode === "recipe-create" || (mode === "template-edit" && templatePublicId)));
  return { publicId, recipePublicId, templatePublicId, editor: valid ? mode : "" };
}

export function catalogReturnURL(query: Query) {
  return "/recipe-types?" + query.toString();
}
