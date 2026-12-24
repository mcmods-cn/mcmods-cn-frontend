import {
  loadModContentLayoutSnapshot,
  type ModContentSection,
  type ModContentLayoutSummaryPage,
} from "../../_lib/mod-content-api";
import { createModContentCategoryTree,collectSectionCategories } from "../../_lib/mod-content-category-tree.mts";

export async function readLayout(
  site: string,
  id: string,
  locale: string,
  cursor: string,
  token: string,
  signal: AbortSignal,
) {
  const load = (categoryCursor?: string) =>
    loadModContentLayoutSnapshot(
      site,
      id,
      {
        locale,
        limit: categoryCursor ? 1 : 500,
        categoryLimit: 100,
        categoryCursor,
        cursor: categoryCursor ? "" : cursor,
      },
      token,
      signal,
    );
  const page = await load();
  // Resource pages after the first omit the category page by default.
  let batch: ModContentLayoutSummaryPage = page;
  if (cursor && !batch.categories?.length)
    batch = await loadModContentLayoutSnapshot(site, id, { locale, limit: 1, categoryLimit: 100 }, token, signal);
  const categories = await collectSectionCategories(page, batch, load);
  if (!createModContentCategoryTree(id, categories).valid) throw new Error("Invalid category tree");
  const directCount =
    page.section.directCount ?? page.total - categories.reduce((n, c) => n + (c.directCount ?? c.resourceCount), 0);
  return { ...page, section: { ...page.section, directCount }, categories };
}

export async function completeCategory(
  site: string,
  root: ModContentSection,
  category: ModContentSection,
  locale: string,
  token: string,
  signal: AbortSignal,
) {
  if (category.translationsComplete !== false) return category;
  const page = await loadModContentLayoutSnapshot(
    site,
    root.publicId,
    { categoryId: category.publicId, locale, limit: 1 },
    token,
    signal,
  );
  const item = page.categories.find((c) => c.publicId === category.publicId);
  if (
    !item?.translationsComplete ||
    page.section.layoutGeneration !== root.layoutGeneration ||
    page.section.publishedRevisionId !== root.publishedRevisionId
  )
    throw new Error("Layout changed");
  return { ...category, translationsComplete: true, localizations: item.localizations };
}
