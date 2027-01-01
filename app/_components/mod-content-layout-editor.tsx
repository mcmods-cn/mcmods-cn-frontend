"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { localizedSectionName } from "../_lib/mod-content-catalog.mts";
import { CategoryLayoutEditor } from "./category-layout-editor";
import { AdvancementLayoutEditor, type DraggedAdvancement } from "./advancement-layout-editor";
import { cloneAdvancementLayouts, sameAdvancementLayouts } from "../_lib/advancement-commands.mts";
import { layoutChanges, undoLayout, type LayoutBase } from "../_lib/layout-changes.mts";
import { readLayout, completeCategory } from "./editor/layout-data";
import { LoginRequiredState } from "./page-feedback";
import { useEditorWrite } from "./editor/use-editor-write";
import { useAuthSnapshot } from "../_lib/auth";
import { createAdvancementLayouts, type AdvancementLayouts } from "../_lib/mod-content-layout-render-index.mts";
import { patchModContentLayout, type ModContentLayoutSummary, type ModContentSection } from "../_lib/mod-content-api";
import { useI18n } from "../_lib/i18n-provider";

export function ModContentLayoutEditorPage(props: { siteId: string; sectionId: string }) {
  const { error, ready, token, user } = useAuthSnapshot();
  const { t } = useI18n();
  if (!ready || (error && !user))
    return (
      <main className="grid min-h-screen place-items-center" role="status">
        {t("common.loading")}
      </main>
    );
  if (!token || !user)
    return (
      <LoginRequiredState
        nextPath={`/mods/${encodeURIComponent(props.siteId)}/data/sections/${encodeURIComponent(props.sectionId)}/arrange`}
      />
    );
  return (
    <ModContentLayoutEditorSession
      key={`${user.id}:${token}:${props.siteId}:${props.sectionId}`}
      {...props}
      token={token}
    />
  );
}

function ModContentLayoutEditorSession({
  siteId,
  sectionId,
  token,
}: {
  siteId: string;
  sectionId: string;
  token: string;
}) {
  const { locale, t } = useI18n();
  const operation = useEditorWrite();
  const fallbackTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(fallbackTimer.current), []);
  const [readAttempt, setReadAttempt] = useState(0);
  const [initialLocale] = useState(locale);
  const [section, setSection] = useState<ModContentSection>();
  const [categories, setCategories] = useState<ModContentSection[]>([]);
  const [resources, setResources] = useState<ModContentLayoutSummary[]>([]);
  const [advancementLayouts, setAdvancementLayouts] = useState<AdvancementLayouts>({});
  const [advancementHistory, setAdvancementHistory] = useState<AdvancementLayouts[]>([]);
  const [draggedResource, setDraggedResource] = useState("");
  const [draggedAdvancement, setDraggedAdvancement] = useState<DraggedAdvancement>();
  const [categoryLocale, setCategoryLocale] = useState<string>(locale);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryParent, setNewCategoryParent] = useState(sectionId);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(true);
  const [pageReady, setPageReady] = useState(false);
  const [pageCursor, setPageCursor] = useState("");
  const [nextCursor, setNextCursor] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [base, setBase] = useState<LayoutBase>({ resources: [], categories: [], layouts: {} });
  const [history, setHistory] = useState<LayoutBase[]>([]);
  const [resetKey, setResetKey] = useState(0);
  const changes = useMemo(
    () =>
      layoutChanges(
        base,
        { categories, resources, layouts: advancementLayouts },
        sectionId,
        section?.templateCode === "advancement",
      ),
    [base, categories, resources, advancementLayouts, sectionId, section],
  );
  const dirty = changes.dirty;
  function remember() {
    setHistory((current) =>
      current.at(-1)?.resources === resources && current.at(-1)?.categories === categories
        ? current
        : [...current, { resources, categories, layouts: advancementLayouts }].slice(-50),
    );
  }
  function restore(value: LayoutBase) {
    setCategories(value.categories);
    setResources(value.resources);
    setAdvancementLayouts(value.layouts);
    setNewCategoryParent(sectionId);
    setNewCategoryName("");
    setDraggedResource("");
    setDraggedAdvancement(undefined);
    setResetKey((k) => k + 1);
    setError("");
  }
  async function editTranslations(category: ModContentSection) {
    if (!section || busy) return;
    const request = operation.beginWrite();
    if (!request) return;
    setBusy(true);
    setError("");
    try {
      const full = await completeCategory(siteId, section, category, initialLocale, token, request.signal);
      if (request.signal.aborted) return;
      const fill = (item: ModContentSection) =>
        item.publicId === full.publicId
          ? { ...item, localizations: full.localizations, translationsComplete: true }
          : item;
      setCategories((current) => current.map(fill));
      setBase((current) => ({ ...current, categories: current.categories.map(fill) }));
      setHistory((current) => current.map((h) => ({ ...h, categories: h.categories.map(fill) })));
    } catch (cause) {
      if (!request.signal.aborted) setError(errorText(cause));
    } finally {
      if (operation.finishWrite(request)) setBusy(false);
    }
  }
  const saved = useRef(false);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (saved.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const [error, setError] = useState("");

  useEffect(() => {
    const request = new AbortController();
    queueMicrotask(() => {
      if (request.signal.aborted) return;
      setBusy(true);
      setPageReady(false);
      setError("");
    });
    void readLayout(siteId, sectionId, initialLocale, "", token, request.signal)
      .then((page) => {
        if (request.signal.aborted) return;
        setSection(page.section);
        setCategories(page.categories || []);
        setResources(page.items);
        setAdvancementLayouts(createAdvancementLayouts(page.items));
        setAdvancementHistory([]);
        setNewCategoryParent(page.section.publicId);
        setPageCursor("");
        setNextCursor(page.nextCursor || "");
        setHasMore(page.hasMore);
        setCursorHistory([]);
        setBase({ categories: page.categories, resources: page.items, layouts: createAdvancementLayouts(page.items) });
        setHistory([]);
        setDraggedResource("");
        setDraggedAdvancement(undefined);
        setNewCategoryParent(sectionId);
        setNewCategoryName("");
        setPageReady(true);
        setBusy(false);
      })
      .catch((cause) => {
        if (request.signal.aborted) return;
        setError(errorText(cause));
        setBusy(false);
      });
    return () => request.abort();
  }, [initialLocale, readAttempt, sectionId, siteId, token]);

  const isAdvancement = section?.templateCode === "advancement";

  function closeEditor(afterSave = false) {
    if (!afterSave && (busy || (dirty && !window.confirm(t("common.discardChangesConfirm"))))) return;
    const fallback = section
      ? `/mods/${encodeURIComponent(siteId)}/data/sections/${encodeURIComponent(section.publicId)}`
      : `/mods/${encodeURIComponent(siteId)}`;
    window.close();
    fallbackTimer.current = window.setTimeout(() => {
      if (!window.closed) window.location.assign(fallback);
    }, 120);
  }

  function commitAdvancementLayouts(next: AdvancementLayouts, previous = advancementLayouts) {
    if (busy) return;
    if (sameAdvancementLayouts(next, previous)) {
      setAdvancementLayouts(next);
      return;
    }
    setAdvancementHistory((history) => [...history, cloneAdvancementLayouts(previous)].slice(-50));
    setAdvancementLayouts(next);
    setError("");
  }

  function undoAdvancementLayout() {
    if (busy) return;
    const previous = advancementHistory.at(-1);
    if (!previous) return;
    setAdvancementLayouts(cloneAdvancementLayouts(previous));
    setAdvancementHistory((history) => history.slice(0, -1));
    setDraggedAdvancement(undefined);
    setError("");
  }

  async function save() {
    if (busy || !dirty) return;
    if (changes.categoryChanges.length + changes.removedCategories.length > 1000) {
      setError(t("editorFlow.layoutLimit"));
      return;
    }
    if (!section || !pageReady) {
      setError(t("modContent.sectionActions.incompleteLayout"));
      return;
    }
    const request = operation.beginWrite();
    if (!request) return;
    setBusy(true);
    setError("");
    try {
      const categoryChanges = [];
      for (const category of changes.categoryChanges) {
        const { publicId, parentPublicId, defaultLocale, localizations, ordinal } = await completeCategory(
          siteId,
          section,
          category,
          initialLocale,
          token,
          request.signal,
        );
        categoryChanges.push({ publicId, parentPublicId, defaultLocale, localizations, ordinal });
      }
      request.signal.throwIfAborted();
      const result = await patchModContentLayout(
        siteId,
        section.publicId,
        {
          versionPublicId: section.versionPublicId,
          rootSectionPublicId: section.publicId,
          displayMode: section.displayMode,
          baseLayoutGeneration: section.layoutGeneration,
          ...(categoryChanges.length ? { categoryChanges } : {}),
          ...(changes.removedCategories.length ? { removedCategories: changes.removedCategories } : {}),
          resources: changes.resources,
          reason: reason.trim() || t("modContent.sectionActions.layoutReason"),
          baseRevisionId: section.publishedRevisionId,
        },
        token,
        request.signal,
      );
      if (request.signal.aborted) return;
      window.opener?.postMessage(
        {
          type: "mcmods:content-layout-saved",
          siteId,
          sectionId: section.publicId,
          result,
        },
        window.location.origin,
      );
      saved.current = true;
      setBase({ categories, resources, layouts: advancementLayouts });
      closeEditor(true);
    } catch (cause) {
      if (request.signal.aborted) return;
      setError(errorText(cause));
      setBusy(false);
    } finally {
      operation.finishWrite(request);
    }
  }

  function navigateLayoutPage(cursor: string, direction: "next" | "previous") {
    if (busy || dirty) return;
    const request = operation.beginWrite();
    if (!request) return;
    setBusy(true);
    setError("");
    void readLayout(siteId, sectionId, initialLocale, cursor, token, request.signal)
      .then((page) => {
        if (request.signal.aborted) return;
        setSection(page.section);
        setCategories(page.categories || []);
        setResources(page.items);
        setAdvancementLayouts(createAdvancementLayouts(page.items));
        setAdvancementHistory([]);
        setNextCursor(page.nextCursor || "");
        setHasMore(page.hasMore);
        if (direction === "next") setCursorHistory((history) => [...history, pageCursor]);
        else setCursorHistory((history) => history.slice(0, -1));
        setPageCursor(cursor);
        setBase({ categories: page.categories, resources: page.items, layouts: createAdvancementLayouts(page.items) });
        setHistory([]);
        setDraggedResource("");
        setDraggedAdvancement(undefined);
        setNewCategoryParent(sectionId);
        setNewCategoryName("");
      })
      .catch((cause) => {
        if (!request.signal.aborted) setError(errorText(cause));
      })
      .finally(() => {
        if (operation.finishWrite(request)) setBusy(false);
      });
  }

  if (!section && busy) {
    return (
      <main className="grid min-h-screen place-items-center bg-[var(--background)] p-6 text-[var(--foreground)]">
        <p className="text-[var(--muted)]">{t("common.loading")}</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-6 text-[var(--foreground)]">
      <div className="mx-auto max-w-[1700px]">
        <header className="flex flex-wrap items-center gap-4 border-b border-[var(--line)] pb-5">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-[var(--accent)]">{t("modContent.sectionActions.separateWindow")}</p>
            <h1 className="mt-1 text-3xl font-black">{t("modContent.sectionActions.arrangeTitle")}</h1>
            {section ? (
              <p className="mt-2 text-sm text-[var(--muted)]">
                {localizedSectionName(section, locale, t)} · {section.versionPublicId}
              </p>
            ) : null}
          </div>
          <button className="button-secondary focus-ring" disabled={busy} type="button" onClick={() => closeEditor()}>
            {t("common.cancel")}
          </button>
          <button
            className="button-primary focus-ring"
            disabled={busy || !pageReady || !dirty}
            type="button"
            onClick={() => void save()}
          >
            {t("modContent.sectionActions.submitLayout")}
          </button>
        </header>

        {error ? (
          <p className="mt-5 rounded-lg border border-[var(--red)] p-3 text-sm font-bold text-[var(--red)]">{error}</p>
        ) : null}
        {!section && error ? (
          <button
            className="button-secondary focus-ring mt-2"
            type="button"
            onClick={() => setReadAttempt((value) => value + 1)}
          >
            {t("common.retry")}
          </button>
        ) : null}
        {section ? (
          <>
            <p className="mt-5 text-sm leading-6 text-[var(--muted)]">
              {t(
                isAdvancement
                  ? "modContent.sectionActions.advancementArrangeHint"
                  : "modContent.sectionActions.arrangeHint",
              )}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                className="button-secondary"
                disabled={busy || dirty || !cursorHistory.length}
                type="button"
                onClick={() => navigateLayoutPage(cursorHistory.at(-1) || "", "previous")}
              >
                {t("common.previous")}
              </button>
              <button
                className="button-secondary"
                disabled={busy || dirty || !hasMore || !nextCursor}
                type="button"
                onClick={() => navigateLayoutPage(nextCursor, "next")}
              >
                {t("common.next")}
              </button>
            </div>
            <fieldset disabled={busy} className="min-w-0 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap gap-2">
                {!isAdvancement && (
                  <button
                    type="button"
                    className="button-secondary focus-ring"
                    disabled={!history.length}
                    onClick={() => {
                      const prev = undoLayout(history);
                      if (prev) {
                        restore(prev.previous);
                        setHistory(prev.history);
                      }
                    }}
                  >
                    {t("editorFlow.undo")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!dirty}
                  className="button-secondary focus-ring"
                  onClick={() => {
                    restore(base);
                    setHistory([]);
                    setAdvancementHistory([]);
                  }}
                >
                  {t("editorFlow.reset")}
                </button>
              </div>
              {isAdvancement ? (
                <AdvancementLayoutEditor
                  key={JSON.stringify([pageCursor, resetKey])}
                  canUndo={advancementHistory.length > 0}
                  dragged={draggedAdvancement}
                  layouts={advancementLayouts}
                  resources={resources}
                  onDrag={setDraggedAdvancement}
                  onLayoutsCommit={commitAdvancementLayouts}
                  onUndo={undoAdvancementLayout}
                  onError={setError}
                />
              ) : (
                <CategoryLayoutEditor
                  key={JSON.stringify([pageCursor, resetKey])}
                  onEditTranslations={editTranslations}
                  initial={base}
                  categories={categories}
                  completeResourcePage={!hasMore && !pageCursor}
                  categoryLocale={categoryLocale}
                  draggedResource={draggedResource}
                  locale={locale}
                  newCategoryName={newCategoryName}
                  newCategoryParent={newCategoryParent}
                  resources={resources}
                  root={section}
                  onCategoriesChange={(value) => {
                    if (busy) return;
                    remember();
                    setCategories(value);
                  }}
                  onCategoryLocaleChange={setCategoryLocale}
                  onDraggedResourceChange={setDraggedResource}
                  onNewCategoryNameChange={setNewCategoryName}
                  onNewCategoryParentChange={setNewCategoryParent}
                  onResourcesChange={(value) => {
                    if (busy) return;
                    remember();
                    setResources(value);
                  }}
                />
              )}
              <label className="mt-6 grid gap-2 text-sm font-bold">
                <span>{t("modContent.reason")}</span>
                <input className="field" value={reason} onChange={(event) => setReason(event.target.value)} />
              </label>
            </fieldset>
            <footer className="mt-6 flex justify-end gap-2 border-t border-[var(--line)] pt-5">
              <button className="button-secondary" disabled={busy} type="button" onClick={() => closeEditor()}>
                {t("common.cancel")}
              </button>
              <button
                className="button-primary"
                disabled={busy || !pageReady || !dirty}
                type="button"
                onClick={() => void save()}
              >
                {t("modContent.sectionActions.submitLayout")}
              </button>
            </footer>
          </>
        ) : null}
      </div>
    </main>
  );
}

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}
