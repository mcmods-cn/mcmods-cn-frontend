import { type DragEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { buildModContentLayoutRenderIndex } from "../_lib/mod-content-layout-render-index.mts";
import type { ModContentLayoutSummary, ModContentSection } from "../_lib/mod-content-api";
import { reorderPage, appendToCategory, displaced } from "../_lib/layout-changes.mts";
import { supportedLocales, useI18n } from "../_lib/i18n-provider";
import { normalizeContentLanguage } from "../_lib/content-language";
import { createModContentCategoryTree, normalizeCategoryOrdinals } from "../_lib/mod-content-category-tree.mts";
import { normalizeSimilarResourceGroups } from "../_lib/mod-content-layout-groups.mts";

export function CategoryLayoutEditor({
  completeResourcePage,
  initial,
  onEditTranslations,
  root,
  categories,
  resources,
  locale,
  categoryLocale,
  newCategoryName,
  newCategoryParent,
  draggedResource,
  onCategoriesChange,
  onResourcesChange,
  onCategoryLocaleChange,
  onNewCategoryNameChange,
  onNewCategoryParentChange,
  onDraggedResourceChange,
}: {
  root: ModContentSection;
  completeResourcePage: boolean;
  initial: import("../_lib/layout-changes.mts").LayoutBase;
  onEditTranslations: (category: ModContentSection) => void;
  categories: ModContentSection[];
  resources: ModContentLayoutSummary[];
  locale: string;
  categoryLocale: string;
  newCategoryName: string;
  newCategoryParent: string;
  draggedResource: string;
  onCategoriesChange: (value: ModContentSection[]) => void;
  onResourcesChange: (value: ModContentLayoutSummary[]) => void;
  onCategoryLocaleChange: (value: string) => void;
  onNewCategoryNameChange: (value: string) => void;
  onNewCategoryParentChange: (value: string) => void;
  onDraggedResourceChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const [selectedResourceIDs, setSelectedResourceIDs] = useState<Set<string>>(new Set());
  const [batchTargetSectionID, setBatchTargetSectionID] = useState(root.publicId);
  const [keywordByCategory, setKeywordByCategory] = useState<Record<string, string>>({});
  const [draggedCategoryID, setDraggedCategoryID] = useState("");
  const tree = useMemo(() => createModContentCategoryTree(root.publicId, categories), [root.publicId, categories]);
  const orderedSections = useMemo(() => [root, ...tree.ordered], [root, tree]);
  const sectionById = useMemo(() => new Map(orderedSections.map((item) => [item.publicId, item])), [orderedSections]);
  const [preview, setPreview] = useState<{ id: string; matches: Set<string>; chosen: Set<string> }>();
  const [parentPicker, setParentPicker] = useState("");
  const parents = useMemo(
    () => (parentPicker ? orderedSections.filter((item) => tree.canReparent(parentPicker, item.publicId)) : []),
    [parentPicker, orderedSections, tree],
  );
  const partial = useMemo(() => {
    if (completeResourcePage) return new Set<string>();
    const counts = new Map<string, number>();
    for (const item of initial.resources) counts.set(item.sectionPublicId, (counts.get(item.sectionPublicId) || 0) + 1);
    return new Set(
      [root, ...initial.categories]
        .filter((c) => c.directCount !== (counts.get(c.publicId) || 0))
        .map((c) => c.publicId),
    );
  }, [initial, root, completeResourcePage]);
  const destinations = useMemo(() => {
    const blocked = new Set([
      ...partial,
      ...resources.filter((row) => row.ordinal >= 999999).map((row) => row.sectionPublicId),
    ]);
    return new Set(orderedSections.filter((c) => !blocked.has(c.publicId)).map((c) => c.publicId));
  }, [orderedSections, partial, resources]);
  const validTarget = (id: string) => destinations.has(id);
  const dragType = "application/x-mcmods-resource";
  function accepts(event: DragEvent) {
    const id = event.dataTransfer.getData(dragType);
    onDraggedResourceChange("");
    return !!id && id === draggedResource;
  }
  const addParentID = tree.canAddChild(newCategoryParent) ? newCategoryParent : root.publicId;
  const layoutRenderIndex = useMemo(
    () => buildModContentLayoutRenderIndex(resources, root.publicId),
    [resources, root.publicId],
  );

  const normalizeGroups = (value: ModContentLayoutSummary[]) =>
    normalizeSimilarResourceGroups(value, completeResourcePage);

  function addCategory() {
    const name = newCategoryName.trim();
    if (!name || !tree.canAddChild(addParentID)) return;
    const publicId = `new_${crypto.randomUUID()}`;
    const lastSibling = tree.childrenByParent.get(addParentID)?.at(-1);
    onCategoriesChange([
      ...categories,
      {
        ...root,
        directCount: 0,
        translationsComplete: true,
        publicId,
        parentPublicId: addParentID,
        defaultLocale: categoryLocale,
        ordinal: (lastSibling?.ordinal ?? -1) + 1,
        localizations: [{ locale: categoryLocale, name, summary: "", contentMarkdown: "" }],
        resourceCount: 0,
        publishedRevisionId: undefined,
      },
    ]);
    onNewCategoryNameChange("");
  }

  function deleteCategory(category: ModContentSection) {
    if (!window.confirm(t("editorFlow.removeCategory", { name: categoryName(category, locale) }))) return;
    const parentID = category.parentPublicId || root.publicId;
    if (batchTargetSectionID === category.publicId) setBatchTargetSectionID(parentID);
    if (newCategoryParent === category.publicId) onNewCategoryParentChange(parentID);
    setPreview(undefined);
    setSelectedResourceIDs(new Set());
    onDraggedResourceChange("");
    onCategoriesChange(
      normalizeCategoryOrdinals(
        categories
          .filter((item) => item.publicId !== category.publicId)
          .map((item) => (item.parentPublicId === category.publicId ? { ...item, parentPublicId: parentID } : item)),
      ),
    );
    const original = new Map(initial.resources.map((item) => [item.resourcePublicId, item]));
    onResourcesChange(
      resources.map((item) => {
        if (item.sectionPublicId !== category.publicId) return item;
        const before = original.get(item.resourcePublicId);
        return before && before.sectionPublicId !== category.publicId && sectionById.has(before.sectionPublicId)
          ? before
          : { ...item, sectionPublicId: root.publicId, ordinal: displaced, similarGroupId: "" };
      }),
    );
  }

  function updateCategory(categoryID: string, updates: Partial<ModContentSection>) {
    onCategoriesChange(categories.map((item) => (item.publicId === categoryID ? { ...item, ...updates } : item)));
  }

  function updateCategoryName(category: ModContentSection, value: string) {
    const current = categoryLocalization(category, categoryLocale);
    const localizations = current
      ? category.localizations.map((item) => (item === current ? { ...item, name: value } : item))
      : [...category.localizations, { locale: categoryLocale, name: value, summary: "", contentMarkdown: "" }];
    updateCategory(category.publicId, { localizations });
  }

  function reparentCategory(categoryID: string, parentID: string) {
    const next = tree.reparent(categoryID, parentID);
    if (!next) return;
    onCategoriesChange(next);
    setDraggedCategoryID("");
  }

  function moveCategory(category: ModContentSection, delta: number) {
    const next = tree.moveSibling(category.publicId, delta);
    if (next) onCategoriesChange(next);
  }

  function dropResource(targetSectionID: string) {
    if (!draggedResource) return;
    const moving = layoutRenderIndex.resourceByID.get(draggedResource);
    if (!moving) return;
    if (moving.sectionPublicId === targetSectionID) {
      if (!partial.has(targetSectionID)) onResourcesChange(reorderPage(resources, draggedResource, "end"));
    } else moveResourceToCategory(draggedResource, targetSectionID);
  }

  function groupResources(targetResourceID: string) {
    if (!draggedResource || draggedResource === targetResourceID) return;
    const source = layoutRenderIndex.resourceByID.get(draggedResource);
    const target = layoutRenderIndex.resourceByID.get(targetResourceID);
    if (!source || !target || !validTarget(target.sectionPublicId) || partial.has(source.sectionPublicId)) return;
    const groupID = target.similarGroupId || `new_${crypto.randomUUID()}`;
    const targetSectionID = target.sectionPublicId || root.publicId;
    const next = resources.map((item) =>
      item.resourcePublicId === source.resourcePublicId
        ? {
            ...item,
            sectionPublicId: targetSectionID,
            ordinal:
              source.sectionPublicId === target.sectionPublicId
                ? source.ordinal
                : Math.max(
                    -1,
                    ...resources.filter((r) => r.sectionPublicId === target.sectionPublicId).map((r) => r.ordinal),
                  ) + 1,
            similarGroupId: groupID,
          }
        : item.resourcePublicId === target.resourcePublicId
          ? { ...item, similarGroupId: groupID }
          : item,
    );
    onResourcesChange(normalizeGroups(next));
    onDraggedResourceChange("");
  }

  function dissolveSimilarGroup(groupID: string) {
    onResourcesChange(
      resources.map((item) => (item.similarGroupId === groupID ? { ...item, similarGroupId: "" } : item)),
    );
  }

  function moveResource(resourceID: string, delta: number) {
    onResourcesChange(reorderPage(resources, resourceID, delta));
  }

  function moveResourceToCategory(id: string, target: string) {
    if (validTarget(target)) onResourcesChange(normalizeGroups(appendToCategory(resources, new Set([id]), target)));
  }
  function moveResourcesToCategory(ids: ReadonlySet<string>, target: string) {
    if (!ids.size || !validTarget(target)) return;
    onResourcesChange(normalizeGroups(appendToCategory(resources, ids, target)));
    setSelectedResourceIDs(new Set());
    setPreview(undefined);
  }

  function classifyByKeyword(targetSectionID: string) {
    const keyword = (keywordByCategory[targetSectionID] || "").trim().toLocaleLowerCase(locale);
    if (!keyword) return;
    const matches = new Set(
      resources
        .filter(
          (resource) =>
            resource.sectionPublicId !== targetSectionID &&
            resourceSearchNames(resource).some((name) => name.toLocaleLowerCase(locale).includes(keyword)),
        )
        .map((resource) => resource.resourcePublicId),
    );
    setPreview({ id: targetSectionID, matches, chosen: new Set(matches) });
  }

  return (
    <>
      {!completeResourcePage && <p role="status">{t("editorFlow.partial")}</p>}
      <div className="mt-5 grid gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel-subtle)] p-4 lg:grid-cols-[220px_minmax(0,1fr)_260px]">
        <label className="grid gap-2 text-sm font-bold">
          <span>{t("modContent.sectionActions.language")}</span>
          <select
            className="field"
            value={categoryLocale}
            onChange={(event) => onCategoryLocaleChange(event.target.value)}
          >
            {supportedLocales.map((item) => (
              <option key={item.code} value={item.code}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-2 text-sm font-bold">
          <span>{t("modContent.sectionActions.newCategoryName")}</span>
          <input
            className="field"
            value={newCategoryName}
            onChange={(event) => onNewCategoryNameChange(event.target.value)}
          />
        </label>
        <label className="grid gap-2 text-sm font-bold">
          <span>{t("modContent.sectionActions.parentCategory")}</span>
          <select
            className="field"
            value={addParentID}
            onChange={(event) => onNewCategoryParentChange(event.target.value)}
          >
            <option value={root.publicId}>{t("modContent.sectionActions.rootCategory")}</option>
            {categories
              .filter((item) => tree.canAddChild(item.publicId))
              .map((item) => (
                <option key={item.publicId} value={item.publicId}>
                  {categoryName(item, categoryLocale)}
                </option>
              ))}
          </select>
        </label>
        <button
          className="button-primary lg:col-span-3"
          disabled={!newCategoryName.trim() || !tree.canAddChild(addParentID)}
          type="button"
          onClick={addCategory}
        >
          {t("modContent.sectionActions.createCategory")}
        </button>
      </div>
      <CategoryRelationshipEditor
        childrenByParent={tree.childrenByParent}
        draggedCategoryID={draggedCategoryID}
        locale={categoryLocale}
        root={root}
        onDragChange={setDraggedCategoryID}
        onReparent={reparentCategory}
      />
      <div className="mt-4 flex flex-wrap items-end gap-2 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-3">
        <strong className="mr-auto self-center text-sm">
          {t("modContent.sectionActions.selectedResources", { count: selectedResourceIDs.size })}
        </strong>
        <button
          className="button-secondary px-3 py-2 text-sm"
          type="button"
          onClick={() => setSelectedResourceIDs(new Set(resources.map((resource) => resource.resourcePublicId)))}
        >
          {t("modContent.sectionActions.selectAllResources")}
        </button>
        <button
          className="button-secondary px-3 py-2 text-sm"
          disabled={!selectedResourceIDs.size}
          type="button"
          onClick={() => setSelectedResourceIDs(new Set())}
        >
          {t("modContent.sectionActions.clearResourceSelection")}
        </button>
        <select aria-label={t("editorFlow.selectSection")}
          className="field w-auto min-w-48 text-sm"
          value={batchTargetSectionID}
          onChange={(event) => setBatchTargetSectionID(event.target.value)}
        >
          {orderedSections.map((category, index) => (
            <option disabled={!validTarget(category.publicId)} key={category.publicId} value={category.publicId}>
              {index === 0 ? t("modContent.sectionActions.rootCategory") : categoryName(category, categoryLocale)}
            </option>
          ))}
        </select>
        <button
          className="button-primary px-3 py-2 text-sm"
          disabled={!selectedResourceIDs.size || !validTarget(batchTargetSectionID)}
          type="button"
          onClick={() => moveResourcesToCategory(selectedResourceIDs, batchTargetSectionID)}
        >
          {t("modContent.sectionActions.moveSelectedResources")}
        </button>
      </div>
      <div className="mt-5 grid gap-3">
        {orderedSections.map((category) => {
          const sectionIndex = layoutRenderIndex.sections.get(category.publicId);
          const entries = sectionIndex?.entries || [];
          const isRoot = category.publicId === root.publicId;
          const possibleParents =
            parentPicker === category.publicId ? parents : [sectionById.get(category.parentPublicId) ?? root];
          const ambiguous = entries.some(
            (item, i) => item.ordinal >= displaced || (i > 0 && item.ordinal === entries[i - 1].ordinal),
          );
          return (
            <section
              className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-3"
              key={category.publicId}
              style={{
                marginInlineStart: `${isRoot ? 0 : Math.min(4, tree.depths.get(category.publicId) || 1) * 18}px`,
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                if (accepts(event)) dropResource(category.publicId);
              }}
            >
              <header className="flex flex-wrap items-center gap-2">
                {isRoot ? (
                  <strong className="min-w-0 flex-1">{t("modContent.sectionActions.rootCategory")}</strong>
                ) : category.translationsComplete === false ? (
                  <button
                    type="button"
                    className="button-secondary focus-ring"
                    onClick={() => onEditTranslations(category)}
                  >
                    {categoryName(category, locale)} · {t("editorFlow.editTranslations")}
                  </button>
                ) : (
                  <input
                    aria-label={`${t("modContent.sectionActions.name")}: ${categoryName(category, categoryLocale)}`}
                    className="field min-w-44 flex-1 font-bold"
                    lang={categoryLocale}
                    placeholder={`${t("modContent.sectionActions.name")} · ${categoryName(category, categoryLocale)}`}
                    value={categoryLocalization(category, categoryLocale)?.name ?? ""}
                    onChange={(event) => updateCategoryName(category, event.target.value)}
                  />
                )}
                {!isRoot ? (
                  <>
                    <select
                      onFocus={() => setParentPicker(category.publicId)}
                      onPointerDown={() => setParentPicker(category.publicId)}
                      aria-label={t("modContent.sectionActions.parentCategory")}
                      className="field w-auto text-sm"
                      value={category.parentPublicId}
                      onChange={(event) => reparentCategory(category.publicId, event.target.value)}
                    >
                      {possibleParents.map((item) => (
                        <option key={item.publicId} value={item.publicId}>
                          {item.publicId === root.publicId
                            ? t("modContent.sectionActions.rootCategory")
                            : categoryName(item, categoryLocale)}
                        </option>
                      ))}
                    </select>
                    <button className="button-secondary px-3" type="button" onClick={() => moveCategory(category, -1)}>
                      ↑
                    </button>
                    <button className="button-secondary px-3" type="button" onClick={() => moveCategory(category, 1)}>
                      ↓
                    </button>
                    <button
                      className="button-secondary px-3 text-[var(--red)]"
                      type="button"
                      onClick={() => deleteCategory(category)}
                    >
                      {t("common.delete")}
                    </button>
                  </>
                ) : null}
              </header>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  aria-label={t("modContent.sectionActions.keywordClassification")}
                  className="field min-w-0 flex-1 text-sm"
                  placeholder={t("modContent.sectionActions.keywordPlaceholder")}
                  value={keywordByCategory[category.publicId] || ""}
                  onChange={(event) => {
                    setPreview(undefined);
                    setKeywordByCategory((current) => ({ ...current, [category.publicId]: event.target.value }));
                  }}
                />
                <button
                  className="button-secondary shrink-0 px-3 py-2 text-sm"
                  disabled={!validTarget(category.publicId) || !(keywordByCategory[category.publicId] || "").trim()}
                  type="button"
                  onClick={() => classifyByKeyword(category.publicId)}
                >
                  {t("modContent.sectionActions.keywordClassification")}
                </button>
              </div>
              {preview?.id === category.publicId && (
                <section className="my-3 grid max-h-72 gap-2 overflow-y-auto">
                  <strong>{t("editorFlow.classify", { count: preview.matches.size })}</strong>
                  {resources
                    .filter((row) => preview.matches.has(row.resourcePublicId))
                    .map((row) => (
                      <label key={row.resourcePublicId}>
                        <input
                          type="checkbox"
                          checked={preview.chosen.has(row.resourcePublicId)}
                          onChange={(event) => {
                            const chosen = new Set(preview.chosen);
                            if (event.target.checked) chosen.add(row.resourcePublicId);
                            else chosen.delete(row.resourcePublicId);
                            setPreview({ ...preview, chosen });
                          }}
                        />{" "}
                        {resourceName(row)} · {categoryName(sectionById.get(row.sectionPublicId) || root, locale)}
                      </label>
                    ))}
                  <button
                    type="button"
                    className="button-primary focus-ring"
                    disabled={!preview.chosen.size || !validTarget(preview.id)}
                    onClick={() => moveResourcesToCategory(preview.chosen, preview.id)}
                  >
                    {t("common.confirm")}
                  </button>
                  <button type="button" onClick={() => setPreview(undefined)}>
                    {t("common.cancel")}
                  </button>
                </section>
              )}
              <div className="mt-3 flex min-h-20 flex-wrap content-start gap-2 rounded-lg border border-dashed border-[var(--line)] p-2">
                <VisibleClusters clusters={sectionIndex?.clusters || []}>
                  {(cluster) => {
                    const groupID = cluster.length > 1 ? cluster[0].similarGroupId || "" : "";
                    const chips = cluster.map((resource) => {
                      const index = sectionIndex?.positionByResourceID.get(resource.resourcePublicId) ?? -1;
                      return (
                        <ResourceChip
                          destinations={destinations}
                          categories={orderedSections}
                          dragged={draggedResource === resource.resourcePublicId}
                          key={resource.resourcePublicId}
                          locale={locale}
                          resource={resource}
                          selected={selectedResourceIDs.has(resource.resourcePublicId)}
                          canMoveDown={!ambiguous && index < entries.length - 1}
                          canMoveUp={!ambiguous && index > 0}
                          onCategoryChange={(targetSectionID) =>
                            moveResourceToCategory(resource.resourcePublicId, targetSectionID)
                          }
                          onDragEnd={() => onDraggedResourceChange("")}
                          onDragStart={(event) => {
                            event.dataTransfer.setData(dragType, resource.resourcePublicId);
                            onDraggedResourceChange(resource.resourcePublicId);
                            event.dataTransfer.effectAllowed = "move";
                          }}
                          onMove={(delta) => moveResource(resource.resourcePublicId, delta)}
                          onSelectedChange={(selected) =>
                            setSelectedResourceIDs((current) => {
                              const next = new Set(current);
                              if (selected) next.add(resource.resourcePublicId);
                              else next.delete(resource.resourcePublicId);
                              return next;
                            })
                          }
                          onDrop={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            if (accepts(event)) groupResources(resource.resourcePublicId);
                          }}
                        />
                      );
                    });
                    if (!groupID) return chips[0];
                    return (
                      <section
                        className="min-w-0 rounded-xl border-2 border-[var(--accent)] bg-[var(--accent-soft)]/30 p-2"
                        key={groupID}
                      >
                        <header className="mb-2 flex items-center justify-between gap-3 px-1 text-xs font-black text-[var(--accent)]">
                          <span>{t("modContent.sectionActions.similarResourceGroup")}</span>
                          <button
                            className="focus-ring rounded px-2 py-1 hover:bg-[var(--panel)]"
                            type="button"
                            disabled={partial.has(category.publicId)}
                            onClick={() => dissolveSimilarGroup(groupID)}
                          >
                            {t("modContent.sectionActions.dissolveSimilarGroup")}
                          </button>
                        </header>
                        <div className="grid gap-2">{chips}</div>
                      </section>
                    );
                  }}
                </VisibleClusters>
                {!entries.length ? (
                  <span className="m-auto text-sm text-[var(--muted)]">{t("modContent.sectionActions.dropHere")}</span>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}

function CategoryRelationshipEditor({
  root,
  childrenByParent,
  locale,
  draggedCategoryID,
  onDragChange,
  onReparent,
}: {
  root: ModContentSection;
  childrenByParent: ReadonlyMap<string, ModContentSection[]>;
  locale: string;
  draggedCategoryID: string;
  onDragChange: (value: string) => void;
  onReparent: (categoryID: string, parentID: string) => void;
}) {
  const { t } = useI18n();
  const renderChildren = (parentID: string, depth: number): ReactNode =>
    (childrenByParent.get(parentID) || []).map((category) => {
      const childCount = childrenByParent.get(category.publicId)?.length || 0;
      return (
        <div className="relative ml-5 border-l border-[var(--line)] pl-5" key={category.publicId}>
          <span aria-hidden="true" className="absolute left-0 top-6 w-5 border-t border-[var(--line)]" />
          <article
            className={`my-2 flex min-w-56 cursor-grab items-center gap-3 rounded-lg border px-3 py-2 active:cursor-grabbing ${draggedCategoryID === category.publicId ? "border-[var(--accent)] bg-[var(--accent-soft)] opacity-60" : "border-[var(--line)] bg-[var(--panel)] hover:border-[var(--accent)]"}`}
            draggable
            onDragEnd={() => onDragChange("")}
            onDragOver={(event) => event.preventDefault()}
            onDragStart={(event) => {
              onDragChange(category.publicId);
              event.dataTransfer.effectAllowed = "move";
            }}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onReparent(draggedCategoryID, category.publicId);
            }}
          >
            <span
              aria-hidden="true"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--accent-soft)] font-black text-[var(--accent)]"
            >
              {depth + 1}
            </span>
            <span className="min-w-0 flex-1">
              <strong className="block truncate">{categoryName(category, locale)}</strong>
              <small className="text-[var(--muted)]">
                {t("modContent.sectionActions.childCategoryCount", { count: childCount })}
              </small>
            </span>
          </article>
          {renderChildren(category.publicId, depth + 1)}
        </div>
      );
    });

  return (
    <section className="mt-4 rounded-xl border border-[var(--line)] bg-[var(--panel-subtle)] p-4">
      <header>
        <h2 className="font-black">{t("modContent.sectionActions.categoryRelationshipTitle")}</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("modContent.sectionActions.categoryRelationshipHint")}</p>
      </header>
      <div className="mt-4 overflow-x-auto pb-2">
        <div className="min-w-max">
          <article
            className="flex min-w-72 items-center gap-3 rounded-lg border-2 border-[var(--accent)] bg-[var(--panel)] px-4 py-3"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              onReparent(draggedCategoryID, root.publicId);
            }}
          >
            <span
              aria-hidden="true"
              className="grid h-10 w-10 place-items-center rounded-full bg-[var(--accent)] font-black text-[var(--on-accent)]"
            >
              0
            </span>
            <span>
              <strong className="block">{t("modContent.sectionActions.rootCategory")}</strong>
              <small className="text-[var(--muted)]">{t("modContent.sectionActions.dropCategoryHere")}</small>
            </span>
          </article>
          <div className="mt-1">{renderChildren(root.publicId, 0)}</div>
        </div>
      </div>
    </section>
  );
}

// Each section renders a small initial window. The next window is available
// both to scrolling readers and to keyboards without mounting every control.
function VisibleClusters({
  clusters,
  children,
}: {
  clusters: readonly (readonly ModContentLayoutSummary[])[];
  children: (cluster: readonly ModContentLayoutSummary[]) => ReactNode;
}) {
  const { t } = useI18n();
  const [end, setEnd] = useState(24);
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = more.current;
    if (!button || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setEnd((n) => n + 24);
      },
      { rootMargin: "200px" },
    );
    observer.observe(button);
    return () => observer.disconnect();
  }, [end, clusters.length]);
  return (
    <>
      {clusters.slice(0, end).map(children)}
      {end < clusters.length && (
        <button ref={more} className="button-secondary focus-ring" type="button" onClick={() => setEnd((n) => n + 24)}>
          {t("editorFlow.loadEntries", { count: clusters.length - end })}
        </button>
      )}
    </>
  );
}

function ResourceChip({
  resource,
  locale,
  categories,
  destinations,
  dragged,
  selected,
  canMoveUp,
  canMoveDown,
  onCategoryChange,
  onDragStart,
  onDragEnd,
  onMove,
  onDrop,
  onSelectedChange,
}: {
  resource: ModContentLayoutSummary;
  locale: string;
  categories: ModContentSection[];
  dragged: boolean;
  destinations: Set<string>;
  selected: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onCategoryChange: (sectionID: string) => void;
  onDragEnd: () => void;
  onDragStart: (event: DragEvent<HTMLDivElement>) => void;
  onMove: (delta: number) => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  onSelectedChange: (selected: boolean) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <div
      className={`grid min-w-0 max-w-full [content-visibility:auto] gap-2 rounded-lg border bg-[var(--panel)] p-2 sm:grid-cols-[auto_minmax(160px,1fr)_minmax(150px,220px)_auto] ${dragged ? "border-[var(--accent)] opacity-50" : selected ? "border-[var(--accent)]" : "border-[var(--line)]"}`}
      draggable
      onDragEnd={onDragEnd}
      onDragStart={onDragStart}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      <input
        aria-label={t("modContent.sectionActions.selectResource")}
        checked={selected}
        className="h-5 w-5 self-center"
        type="checkbox"
        onChange={(event) => onSelectedChange(event.target.checked)}
      />
      <div className="flex min-w-0 cursor-grab items-center gap-2 active:cursor-grabbing">
        <span
          className="grid h-8 w-8 place-items-center rounded bg-[var(--panel-subtle)] text-xs font-black"
          aria-hidden="true"
        >
          #
        </span>
        <span className="min-w-0">
          <strong className="block truncate text-sm">{resourceName(resource)}</strong>
          <code className="block truncate text-[10px] text-[var(--muted)]">{resource.resourcePublicId}</code>
        </span>
      </div>
      {open ? (
        <select
          onBlur={() => setOpen(false)}
          autoFocus
          aria-label={t("modContent.sectionActions.moveToCategory")}
          className="field" data-density="compact"
          value={resource.sectionPublicId}
          onChange={(event) => onCategoryChange(event.target.value)}
        >
          {categories.map((category, index) => (
            <option disabled={!destinations.has(category.publicId)} key={category.publicId} value={category.publicId}>
              {index === 0 ? t("modContent.sectionActions.rootCategory") : categoryName(category, locale)}
            </option>
          ))}
        </select>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="focus-ring text-xs underline">
          {t("modContent.sectionActions.moveToCategory")}
        </button>
      )}
      <div className="flex gap-1">
        <button
          aria-label={t("modContent.sectionActions.moveUp")}
          className="button-secondary px-2 py-1"
          disabled={!canMoveUp}
          type="button"
          onClick={() => onMove(-1)}
        >
          ↑
        </button>
        <button
          aria-label={t("modContent.sectionActions.moveDown")}
          className="button-secondary px-2 py-1"
          disabled={!canMoveDown}
          type="button"
          onClick={() => onMove(1)}
        >
          ↓
        </button>
      </div>
    </div>
  );
}

function resourceName(resource: ModContentLayoutSummary) {
  return resource.label || resource.resourcePublicId;
}

function categoryLocalization(category: ModContentSection, locale: string) {
  const normalized = normalizeContentLanguage(locale);
  return category.localizations.find((item) => normalizeContentLanguage(item.locale) === normalized);
}

function categoryName(category: ModContentSection, locale: string) {
  return (
    categoryLocalization(category, locale)?.name ||
    categoryLocalization(category, category.defaultLocale)?.name ||
    category.localizations[0]?.name ||
    category.publicId
  );
}

function resourceSearchNames(resource: ModContentLayoutSummary) {
  return [
    ...new Set(
      [resourceName(resource), resource.label, resource.resourcePublicId].filter((name): name is string =>
        Boolean(name),
      ),
    ),
  ];
}

export function localizedSectionName(section: ModContentSection, locale: string) {
  return (
    categoryLocalization(section, locale)?.name ||
    categoryLocalization(section, section.defaultLocale)?.name ||
    section.localizations[0]?.name ||
    section.templateCode
  );
}
