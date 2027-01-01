"use client";

import { IconButton } from "./ui/icon-button";
import { FormEvent, useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import {
  canSubmitAboutDraft,
  isCurrentAboutDraftResponse,
} from "../_lib/about-locale-editor";
import { CompactLocaleTabs } from "./ui/compact-locale-tabs";
import { supportedLocales, useI18n } from "../_lib/i18n-provider";
import {
  changelogDraftForLocale,
  ChangelogLocaleDraft,
  switchChangelogLocaleDraft,
} from "../_lib/site-changelog-locale-editor";
import {
  Notice,
  PanelHeader,
  errorMessage,
  today,
} from "./admin-governance-shared";
import { updateAdminQuery, useAdminDirty, useAdminLanguage, useAdminQuery } from "./admin-navigation";
import { documentCodes, documentLabel, type SiteDocumentCode } from "../_lib/site-document.mts";
import { MarkdownRenderer } from "./markdown-renderer";

function useArticleScroll(key: string, loading = false) {
  const offsets = useRef(new Map<string, number>());
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field || loading) return;
    field.scrollTop = offsets.current.get(key) ?? 0;
    // Capture scroll while this language still owns the textarea. A controlled
    // value replacement can reset scrollTop before layout cleanup runs.
    const remember = () => offsets.current.set(key, field.scrollTop);
    field.addEventListener("scroll", remember);
    return () => field.removeEventListener("scroll", remember);
  }, [key, loading]);
  return ref;
}

type ArticleText = { title: string; bodyMarkdown: string };

function ArticleReference({ active, articles }: { active: string; articles: Record<string, ArticleText | undefined> }) {
  const { t } = useI18n();
  const reference = supportedLocales.find(item => item.code !== active &&
    (articles[item.code]?.title.trim() || articles[item.code]?.bodyMarkdown.trim()));
  if (!reference) return null;
  const text = articles[reference.code]!;
  return <details className="text-sm">
    <summary>{t("adminUI.reference")} · {reference.label}</summary>
    <div lang={reference.code} tabIndex={0} className="mt-2 max-h-56 overflow-auto rounded-md bg-[var(--panel-subtle)] p-3 wrap-anywhere">
      <strong>{text.title}</strong>
      <p className="mt-2 whitespace-pre-wrap">{text.bodyMarkdown}</p>
    </div>
  </details>;
}

type AboutDraft = {
  code?: SiteDocumentCode;
  locale: string;
  title: string;
  bodyMarkdown: string;
  status: string;
  revision: number;
};
export function AboutAdminPanel({ token }: { token: string }) {
  const { locale: currentLocale, t } = useI18n();
  const localePanel = useId();
  const [address, navigate] = useAdminLanguage(currentLocale);
  const requested = useAdminQuery("site-about").get("document");
  const target = documentCodes.find(item => item === requested) ?? "about";
  const [code, setCode] = useState<SiteDocumentCode>(target);
  const [locale, setLocale] = useState<string>(address);
  const slot = code + ":" + locale;
  const [draft, setDraft] = useState<AboutDraft>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reloadGeneration, setReloadGeneration] = useState(0);
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState("");
  const loadGeneration = useRef(0);
  const selectedLocale = useRef(locale);
  const [drafts, setDrafts] = useState<Record<string, AboutDraft>>({});
  const [original, setOriginal] = useState<AboutDraft>();
  const [loaded, setLoaded] = useState<Record<string, ArticleText>>({});
  const bases = useRef(new Map<string, AboutDraft>());
  const [remote, setRemote] = useState<AboutDraft>();
  const [conflict, setConflict] = useState(false);
  useAdminDirty(Object.keys(drafts).length > 0);
  function change(value: AboutDraft | undefined) {
    if (!value) return;
    setDraft(value);
    if (original && !bases.current.has(slot)) bases.current.set(slot, original);
    if (value.title === original?.title && value.bodyMarkdown === original.bodyMarkdown) bases.current.delete(slot);
    setDrafts(previous => {
      const next = { ...previous };
      if (value.title === original?.title && value.bodyMarkdown === original.bodyMarkdown) delete next[slot];
      else next[slot] = value;
      return next;
    });
  }
  const load = useEffectEvent(
    async (
      requestedCode: SiteDocumentCode,
      requestedLocale: string,
      requestGeneration: number,
      signal: AbortSignal,
    ) => {
      try {
        if (signal.aborted) return;
        const value = await apiRequest<AboutDraft>(
          `/api/v1/admin/site-affairs/${requestedCode}/${requestedLocale}`,
          { signal },
          token,
        );
        if (
          (value.code && value.code !== requestedCode) || !isCurrentAboutDraftResponse({
            aborted: signal.aborted,
            currentGeneration: loadGeneration.current,
            requestGeneration,
            requestedLocale,
            responseLocale: value.locale,
            selectedLocale: selectedLocale.current,
          })
        ) {
          if (
            !signal.aborted &&
            requestGeneration === loadGeneration.current &&
            requestedLocale === selectedLocale.current
          ) {
            const mismatch = t("admin.governance.aboutLocaleMismatch");
            setLoadError(mismatch);
            setMessage(mismatch);
          }
          return;
        }
        const key = requestedCode + ":" + requestedLocale;
        const local = drafts[key];
        setOriginal(value);
        setLoaded(state => ({ ...state, [key]: value }));
        setDraft(local ?? value);
        if (local && value.revision !== local.revision) { setRemote(value); setConflict(true); }
        setLoadError("");
      } catch (error) {
        if (
          !signal.aborted &&
          requestGeneration === loadGeneration.current &&
          requestedLocale === selectedLocale.current
        ) {
          const loadMessage = errorMessage(error);
          setDraft(undefined);
          setLoadError(loadMessage);
          setMessage(loadMessage);
        }
      } finally {
        if (
          !signal.aborted &&
          requestGeneration === loadGeneration.current &&
          requestedLocale === selectedLocale.current
        ) {
          setLoading(false);
        }
      }
    },
  );

  useLayoutEffect(() => {
    selectedLocale.current = locale;
    const controller = new AbortController();
    const requestGeneration = ++loadGeneration.current;
    queueMicrotask(
      () => void load(code, locale, requestGeneration, controller.signal),
    );
    return () => controller.abort();
  }, [code, locale, reloadGeneration, token]);

  const canEdit = canSubmitAboutDraft({
    draft,
    loadError,
    loading,
    saving,
    selectedLocale: locale,
  });

  function prepareLoad(clearMessage: boolean) {
    setDraft(undefined);
    setLoading(true);
    setLoadError("");
    setPreview(false); setRemote(undefined); setConflict(false);
    if (clearMessage) setMessage("");
  }

  const article = useArticleScroll(slot, loading);
  function switchDocument(nextCode: SiteDocumentCode, nextLocale: string) {
    setCode(nextCode);
    prepareLoad(true);
    setLocale(nextLocale);
  }
  // Keep every field on the same language snapshot, including history navigation.
  if ((target !== code || address !== locale) && !saving) switchDocument(target, address);

  function retryLoad() {
    prepareLoad(true);
    setReloadGeneration((value) => value + 1);
  }

  async function save(publish: boolean) {
    const saveDraft = draft;
    if (!canEdit || !saveDraft || conflict) return;
    setSaving(true);
    try {
      await apiRequest(
        `/api/v1/admin/site-affairs/${code}/${saveDraft.locale}`,
        {
          method: "PUT",
          body: JSON.stringify({
            title: saveDraft.title,
            bodyMarkdown: saveDraft.bodyMarkdown,
            publish,
            baseRevision: saveDraft.revision,
          }),
        },
        token,
      );
      setLoaded(state => ({ ...state, [slot]: saveDraft }));
      bases.current.delete(slot);
      setDrafts(previous => { const next = { ...previous }; delete next[slot]; return next; });
      if (selectedLocale.current === saveDraft.locale) {
        setMessage(t("admin.governance.saved"));
        prepareLoad(false);
        setReloadGeneration((value) => value + 1);
      }
    } catch (error) {
      if (selectedLocale.current === saveDraft.locale) {
        if (error instanceof ApiError && error.code === "SITE_PAGE_EDIT_CONFLICT") setConflict(true);
        setMessage(
          error instanceof ApiError && error.code === "SITE_PAGE_EDIT_CONFLICT"
            ? t("admin.governance.editConflict")
            : errorMessage(error),
        );
      }
    } finally {
      setSaving(false);
    }
  }

  const articles = Object.fromEntries(supportedLocales.map(item => {
    const key = code + ":" + item.code;
    return [item.code, drafts[key] ?? loaded[key]];
  }));
  return (
    <section>
      <PanelHeader
        title={t("admin.governance.about")}
        description={t("admin.governance.aboutDescription")}
      />
      <fieldset className="mb-4 flex flex-wrap gap-2" disabled={saving}>
        <legend className="sr-only">{t("admin.governance.about")}</legend>
        {documentCodes.map(item => <label key={item}
          className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-[var(--line)] px-3 py-2 text-sm font-semibold
            hover:bg-[var(--panel-subtle)] has-checked:border-[var(--accent)] has-checked:bg-[var(--accent-soft)] has-checked:text-[var(--accent-strong)]">
          <input type="radio" name="site-document" value={item} checked={code === item}
            onChange={() => updateAdminQuery({ document: item })} />
          {t(documentLabel(item))}
        </label>)}
      </fieldset>
      {message ? (
        <Notice text={message} />
      ) : loading ? (
        <Notice text={t("common.loading")} />
      ) : null}
      {loadError ? (
        <IconButton icon="refresh" label={t("common.retry")}
          onClick={retryLoad} />
      ) : null}
      {Object.keys(drafts).length > 0 && <p>{t("admin.ai.localDraft")} · {documentCodes.flatMap(item => {
        const languages = supportedLocales.filter(language => drafts[item + ":" + language.code]);
        return languages.length ? [t(documentLabel(item)) + " · " + languages.map(language => language.code).join(", ")] : [];
      }).join(" / ")}</p>}
      {conflict && draft && <CompareDraft current={draft} latest={remote}
        load={() => { retryLoad(); }}
        apply={keep => {
          if (!remote) return;
          const base = bases.current.get(slot);
          bases.current.set(slot, remote);
          change(keep ? { ...remote,
            title: draft.title === base?.title ? remote.title : draft.title,
            bodyMarkdown: draft.bodyMarkdown === base?.bodyMarkdown ? remote.bodyMarkdown : draft.bodyMarkdown,
          } : remote);
          setConflict(false); setRemote(undefined); setMessage("");
        }} />}
      <CompactLocaleTabs panelId={localePanel} defaultLocale="zh-CN" disabled={saving} onChange={navigate}
        value={supportedLocales.find(item => item.code === locale)?.code ?? currentLocale}
        locales={supportedLocales.map(item => {
          const key = code + ":" + item.code;
          const local = articles[item.code];
          return { ...item, complete: !!(local?.title.trim() && local.bodyMarkdown.trim()),
            hint: drafts[key] ? t("interaction.unsaved") : loaded[key] === undefined ? t("editorFlow.translationUnknown") : undefined };
        })}>
      <div className="mt-3 flex flex-wrap gap-2">
        <IconButton icon="eye" label={t("admin.governance.preview")} pressed={preview}
          disabled={!canEdit}
          onClick={() => setPreview((value) => !value)} />
        <button
          className="button-secondary focus-ring"
          disabled={!canEdit || conflict}
          type="button"
          onClick={() => void save(false)}
        >
          {t("admin.governance.saveDraft")}
        </button>
        <button
          className="button-primary focus-ring"
          disabled={!canEdit || conflict}
          type="button"
          onClick={() => void save(true)}
        >
          {t("admin.governance.publish")}
        </button>
      </div>
      <div className="mt-4 grid gap-3">
        <ArticleReference active={locale} articles={articles} />
        <label className="grid gap-2 text-sm font-semibold">{t("admin.governance.titleField")}
          <input name="title" className="field" lang={locale} disabled={!canEdit} value={draft?.title || ""}
            onChange={event => change(draft ? { ...draft, title: event.target.value } : draft)} />
        </label>
        <label className="grid gap-2 text-sm font-semibold">{t("editorFlow.bodyField")}
          <textarea key={slot} ref={article} name="body" className="field min-h-56 font-mono" lang={locale} disabled={!canEdit}
            value={draft?.bodyMarkdown || ""} onChange={event => change(draft ? { ...draft, bodyMarkdown: event.target.value } : draft)} />
        </label>
      </div>
      {preview && draft ? (
        <div lang={locale} className="markdown-preview mt-5 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
          <MarkdownRenderer emptyText="" markdown={draft.bodyMarkdown} />
        </div>
      ) : null}
      </CompactLocaleTabs>
    </section>
  );
}

type AdminChangelog = {
  id: string;
  changeDate: string;
  status: string;
  updatedAt: string;
  translations: Record<
    string,
    { title: string; bodyMarkdown: string; status: string }
  >;
};
type AdminChangelogPage = {
  items: AdminChangelog[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};
export function SiteChangelogAdminPanel({ token }: { token: string }) {
  const { locale: currentLocale, t } = useI18n();
  const [page, setPage] = useState<AdminChangelogPage>({
    items: [],
    limit: 30,
    hasMore: false,
    nextCursor: "",
  });
  const [cursor, setCursor] = useState("");
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [editingItem, setEditingItem] = useState<AdminChangelog>();
  const [localeDrafts, setLocaleDrafts] = useState<
    Record<string, ChangelogLocaleDraft>
  >({});
  const [baseUpdatedAt, setBaseUpdatedAt] = useState("");
  const localePanel = useId();
  const [address, navigate] = useAdminLanguage(currentLocale);
  const [locale, setLocale] = useState<string>(address);
  const [newEntryDate, setNewEntryDate] = useState(today);
  const [date, setDate] = useState(newEntryDate);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [publish, setPublish] = useState(false);
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState("");
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const savePending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [stored, setStored] = useState<Record<string, {
    item?: AdminChangelog; date: string; drafts: Record<string, ChangelogLocaleDraft>; locale: string;
  }>>({});
  const [conflict, setConflict] = useState(false);
  const [remote, setRemote] = useState<AdminChangelog>();
  const [comparing, setComparing] = useState(false);
  const key = editingItem?.id ?? "new";
  const pendingDrafts = switchChangelogLocaleDraft({
    currentDraft: { bodyMarkdown: body, publish, title }, currentLocale: locale, drafts: localeDrafts,
    nextLocale: locale, translations: editingItem?.translations ?? {},
  }).drafts;
  const dirty = Object.keys(pendingDrafts).length > 0 || date !== (editingItem?.changeDate.slice(0, 10) ?? newEntryDate);
  useAdminDirty(dirty || Object.keys(stored).length > 0);
  const pageRequest = useRef<{ generation: number; controller?: AbortController }>({ generation: 0 });
  const load = useCallback(
    async (targetCursor = cursor) => {
      pageRequest.current.controller?.abort();
      const controller = new AbortController();
      const generation = ++pageRequest.current.generation;
      pageRequest.current.controller = controller;
      setPageLoading(true);
      setPageError("");
      setPage((current) => ({ ...current, items: [] }));
      const pageCursor = targetCursor
        ? `&cursor=${encodeURIComponent(targetCursor)}`
        : "";
      try {
        const next = await apiRequest<AdminChangelogPage>(
          `/api/v1/admin/site-affairs/changelogs?limit=30${pageCursor}`,
          { signal: controller.signal },
          token,
        );
        if (!controller.signal.aborted && generation === pageRequest.current.generation) setPage(next);
      } catch (error) {
        if (!controller.signal.aborted && generation === pageRequest.current.generation) setPageError(errorMessage(error));
      } finally {
        if (!controller.signal.aborted && generation === pageRequest.current.generation) setPageLoading(false);
      }
    },
    [cursor, token],
  );
  useEffect(() => {
    let cancelled = false;
    const requestScope = pageRequest.current;
    queueMicrotask(() => { if (!cancelled) void load(); });
    return () => {
      cancelled = true;
      requestScope.controller?.abort();
      requestScope.generation++;
    };
  }, [load]);
  function edit(target?: AdminChangelog, discard = false) {
    if (saving || comparing) return;
    const nextKey = target?.id ?? "new";
    if (nextKey === key && !discard) return;
    const next = { ...stored };
    if (dirty && !discard) next[key] = { item: editingItem, date, drafts: pendingDrafts, locale };
    const entry = next[nextKey];
    delete next[nextKey];
    setStored(next);
    const item = entry?.item ?? target;
    const language = entry?.locale ?? locale;
    const value = changelogDraftForLocale(item?.translations ?? {}, language, entry?.drafts);
    setEditingItem(item); setLocale(language); updateAdminQuery({ lang: language }, true);
    setLocaleDrafts(entry?.drafts ?? {});
    setBaseUpdatedAt(item?.updatedAt ?? "");
    const initialDate = item?.changeDate.slice(0, 10) ?? (entry ? newEntryDate : today());
    if (!item) setNewEntryDate(initialDate);
    setDate(entry?.date ?? initialDate);
    setPublish(value.publish); setTitle(value.title); setBody(value.bodyMarkdown);
    setPreview(false); setMessage(""); setConflict(false); setRemote(undefined);
  }
  async function compare() {
    if (!editingItem || comparing) return;
    setComparing(true);
    try {
      const next = await apiRequest<AdminChangelog>("/api/v1/admin/site-affairs/changelogs/" + encodeURIComponent(editingItem.id), {}, token);
      if (next.id !== editingItem.id || !next.updatedAt) throw new Error(t("common.loadFailed"));
      setRemote(next);
    } catch (error) { setMessage(errorMessage(error)); }
    finally { setComparing(false); }
  }
  function resolve(keep: boolean) {
    if (!remote) return;
    const drafts = keep ? pendingDrafts : {};
    const value = changelogDraftForLocale(remote.translations, locale, drafts);
    if (!keep || date === editingItem?.changeDate.slice(0, 10)) setDate(remote.changeDate.slice(0, 10));
    setEditingItem(remote); setBaseUpdatedAt(remote.updatedAt); setLocaleDrafts(drafts);
    setTitle(value.title); setBody(value.bodyMarkdown); setPublish(value.publish);
    setRemote(undefined); setConflict(false); setMessage("");
  }
  const article = useArticleScroll(key + ":" + locale);
  function changeChangelogLocale(nextLocale: string) {
    const switched = switchChangelogLocaleDraft({
      currentDraft: { bodyMarkdown: body, publish, title },
      currentLocale: locale,
      drafts: localeDrafts,
      nextLocale,
      translations: editingItem?.translations || {},
    });
    setLocaleDrafts(switched.drafts);
    setLocale(nextLocale);
    setPublish(switched.nextDraft.publish);
    setTitle(switched.nextDraft.title);
    setBody(switched.nextDraft.bodyMarkdown);
  }
  // Keep every field on the same language snapshot, including history navigation.
  if (address !== locale && !saving) changeChangelogLocale(address);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (savePending.current || conflict || comparing) return;
    savePending.current = true;
    setSaving(true);
    const path = editingItem
      ? `/api/v1/admin/site-affairs/changelogs/${editingItem.id}`
      : "/api/v1/admin/site-affairs/changelogs";
    try {
      const version = editingItem && !baseUpdatedAt
        ? (await apiRequest<AdminChangelog>(path, {}, token)).updatedAt : baseUpdatedAt;
      const receipt = await apiRequest<{ id: string; status: string; updatedAt?: string }>(
        path,
        {
          method: editingItem ? "PUT" : "POST",
          body: JSON.stringify({
            changeDate: date,
            locale,
            title,
            bodyMarkdown: body,
            publish,
            baseUpdatedAt: editingItem ? version : undefined,
          }),
        },
        token,
      );
      const remaining = { ...pendingDrafts };
      delete remaining[locale];
      const nextLocale = Object.keys(remaining)[0];
      setLocaleDrafts(remaining);
      if (nextLocale) {
        const item: AdminChangelog = {
          id: receipt.id,
          changeDate: date,
          status: receipt.status,
          updatedAt: receipt.updatedAt || "",
          translations: { ...editingItem?.translations, [locale]: { title, bodyMarkdown: body, status: receipt.status } },
        };
        setEditingItem(item);
        setBaseUpdatedAt(item.updatedAt);
        updateAdminQuery({ lang: nextLocale }, true);
        setLocale(nextLocale);
        setTitle(remaining[nextLocale].title);
        setBody(remaining[nextLocale].bodyMarkdown);
        setPublish(remaining[nextLocale].publish);
        if (!item.updatedAt) {
          const saved = await apiRequest<AdminChangelog>(`/api/v1/admin/site-affairs/changelogs/${item.id}`, {}, token);
          setEditingItem(saved);
          setBaseUpdatedAt(saved.updatedAt);
        }
      } else {
        const fresh = stored.new;
        const initial = changelogDraftForLocale({}, fresh?.locale ?? locale, fresh?.drafts);
        setEditingItem(undefined); setBaseUpdatedAt("");
        setStored(previous => { const next = { ...previous }; delete next.new; return next; });
        updateAdminQuery({ lang: fresh?.locale ?? locale }, true);
        const initialDate = fresh ? newEntryDate : today();
        setNewEntryDate(initialDate);
        setLocale(fresh?.locale ?? locale); setLocaleDrafts(fresh?.drafts ?? {}); setDate(fresh?.date ?? initialDate);
        setTitle(initial.title); setBody(initial.bodyMarkdown); setPublish(initial.publish);
      }
      setCursor("");
      setCursorHistory([]);
      await load("");
      setMessage(t("admin.governance.saved"));
    } catch (error) {
      if (error instanceof ApiError && error.code === "SITE_CHANGELOG_EDIT_CONFLICT") setConflict(true);
      setMessage(
        error instanceof ApiError &&
          error.code === "SITE_CHANGELOG_EDIT_CONFLICT"
          ? t("admin.governance.editConflict")
          : errorMessage(error),
      );
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }
  function previousPage() {
    const history = cursorHistory.slice();
    const previousCursor = history.pop() || "";
    setCursorHistory(history);
    setCursor(previousCursor);
  }
  function nextPage() {
    if (!page.nextCursor) return;
    setCursorHistory([...cursorHistory, cursor]);
    setCursor(page.nextCursor);
  }
  return (
    <section>
      <PanelHeader
        title={t("admin.governance.changelogs")}
        description={t("admin.governance.changelogsDescription")}
      />
      {message ? <Notice text={message} /> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="button-secondary" disabled={saving || comparing || !editingItem} onClick={() => edit()}>{t("common.create")} {stored.new && "●"}</button>
        <button type="button" className="button-secondary" disabled={saving || comparing || (!dirty && !editingItem)}
          onClick={() => { if (!dirty || window.confirm(t("admin.ai.discardHelp"))) edit(undefined, true); }}>{t("common.cancel")}</button>
        {dirty && <span>{t("admin.ai.localDraft")} · {Object.keys(pendingDrafts).join(", ") || date}</span>}
      </div>
      {conflict && <CompareDraft current={{ date, drafts: pendingDrafts }} latest={remote} load={compare} apply={resolve} />}
      <div className="mt-5 grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="grid content-start gap-2">
          {pageLoading ? <p role="status">{t("common.loading")}</p> : null}
          {pageError ? (
            <div>
              <p role="alert">{pageError}</p>
              <IconButton icon="refresh" label={t("common.retry")} onClick={() => void load()} />
            </div>
          ) : null}
          {page.items.map((item) => (
            <button
              className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3 text-left hover:border-[var(--accent)]"
              key={item.id}
              disabled={saving}
              type="button"
              onClick={() => edit(item)}
            >
              <strong>{stored[item.id] && "● "}{item.changeDate.slice(0, 10)}</strong>
              <span className="ml-2 text-xs text-[var(--muted)]">
                {item.translations[locale]?.status || item.status}
              </span>
              <p className="mt-1 truncate text-sm">
                {Object.values(item.translations)[0]?.title}
              </p>
            </button>
          ))}
          <div className="mt-2 flex justify-between">
            <button
              className="button-secondary focus-ring"
              disabled={cursorHistory.length === 0}
              type="button"
              onClick={previousPage}
            >
              {t("common.previous")}
            </button>
            <button
              className="button-secondary focus-ring"
              disabled={pageLoading || Boolean(pageError) || !page.hasMore || !page.nextCursor}
              type="button"
              onClick={nextPage}
            >
              {t("common.next")}
            </button>
          </div>
        </div>
        <form
          className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5"
          onSubmit={save}
        >
          <fieldset disabled={saving} className="contents">
          <div className="flex flex-wrap items-end gap-2">
            <input
              className="field min-w-0 flex-1 basis-40"
              required
              type="date" name="date" aria-label={t("editorFlow.changeDate")}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
            <button
              className="button-secondary focus-ring"
              type="button"
              onClick={() => setDate(today())}
            >
              {t("admin.governance.today")}
            </button>
          </div>
          <CompactLocaleTabs panelId={localePanel} defaultLocale="zh-CN" onChange={navigate}
            value={supportedLocales.find(item => item.code === locale)?.code ?? currentLocale}
            locales={supportedLocales.map(item => {
              const local = changelogDraftForLocale(editingItem?.translations ?? {}, item.code, pendingDrafts);
              return { ...item, complete: !!local.title.trim() && !!local.bodyMarkdown.trim(),
                hint: pendingDrafts[item.code] ? t("interaction.unsaved") : undefined };
            })}>
          <div className="grid min-w-0 gap-3">
            <ArticleReference active={locale} articles={{ ...editingItem?.translations, ...pendingDrafts }} />
            <label className="grid gap-2 text-sm font-semibold">{t("admin.governance.titleField")}
              <input className="field" required name="title" lang={locale} value={title} onChange={event => setTitle(event.target.value)} />
            </label>
            <label className="grid gap-2 text-sm font-semibold">{t("editorFlow.bodyField")}
              <textarea key={key + ":" + locale} ref={article} className="field min-h-56 font-mono" name="body" lang={locale} required
                value={body} onChange={event => setBody(event.target.value)} />
            </label>
          </div>
          </CompactLocaleTabs>
          <label className="flex items-center gap-2 border-t border-[var(--line)] pt-3 text-sm font-medium">
            <input
              checked={publish}
              type="checkbox"
              onChange={(event) => setPublish(event.target.checked)}
            />
            {t("admin.governance.publish")}
          </label>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <IconButton icon="eye" label={t("admin.governance.preview")} pressed={preview}
              onClick={() => setPreview((value) => !value)} />
            <button className="button-primary focus-ring" disabled={conflict || comparing} type="submit">
              {editingItem ? t("common.save") : t("common.create")}
            </button>
          </div>
          {preview ? (
            <div className="markdown-preview rounded-lg border border-[var(--line)] p-4">
              <MarkdownRenderer emptyText="" markdown={body} />
            </div>
          ) : null}
          </fieldset>
        </form>
      </div>
    </section>
  );
}

function CompareDraft({ current, latest, load, apply }: { current: unknown; latest?: unknown; load: () => void; apply: (keep: boolean) => void }) {
  const { t } = useI18n();
  return <section className="surface grid min-w-0 grid-cols-1 gap-3 p-3" role="alert">
    <strong>{t("admin.governance.editConflict")}</strong>
    <button type="button" className="button-secondary" onClick={load}>{t("admin.ai.compareLatest")}</button>
    {!!latest && <>
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
        {[current, latest].map((value, i) => <div key={i}>{t(i ? "admin.ai.serverVersion" : "admin.ai.localDraft")}
          <pre className="max-h-60 overflow-auto whitespace-pre-wrap wrap-anywhere">{JSON.stringify(value, null, 2)}</pre></div>)}
      </div>
      <button type="button" className="button-secondary" onClick={() => apply(true)}>{t("admin.ai.applyEdits")}</button>
      <button type="button" className="button-secondary" onClick={() => apply(false)}>{t("admin.ai.discardEdits")}</button>
    </>}
  </section>;
}
