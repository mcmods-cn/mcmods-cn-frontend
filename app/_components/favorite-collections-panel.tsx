"use client";

import { IconButton } from "./ui/icon-button";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { createFavoriteCollection, deleteFavoriteCollection, FavoriteCollection, favoriteItemHref, FavoriteCollectionItem, loadFavoriteMembershipSummary, saveFavoriteMembershipChanges, loadFavoriteCollections, loadFavoriteItems, updateFavoriteCollection } from "../_lib/favorite-api";
import { FavoriteModpackExport } from "./favorite-modpack-export";
import { useHistoryPage } from "./use-history-page";
import { FavoritePages } from "./favorite-pages";

export function FavoriteCollectionsPanel({ token }: { token: string }) {
  const { t } = useI18n();
  const exportTaskId = useSearchParams().get("exportTask") ?? "";
  const pages = useHistoryPage(true, useCallback((cursor, signal) => loadFavoriteCollections(token, cursor, signal), [token]), t("favorites.loadFailed"));
  const [selection, select] = useState<FavoriteCollection>();
  const [created, setCreated] = useState<FavoriteCollection>();
  const [renaming, setRenaming] = useState<FavoriteCollection>();
  const current = pages.committed?.items ?? [];
  const collections = created && !current.some(item => item.id === created.id) ? [created, ...current] : current;
  const selected = collections.find(item => item.id === selection?.id) ?? collections.find(item => item.isDefault) ?? collections[0];
  const selectedId = selected?.id;
  const [name, setName] = useState("");
  const [newCollectionPublic, setNewCollectionPublic] = useState(false);
  const [savingCollection, setSavingCollection] = useState(false);
  const [message, setMessage] = useState("");
  const loading = pages.loading;

  async function saveFolder(action: () => Promise<FavoriteCollection | void>) {
    if (loading || savingCollection) return;
    setSavingCollection(true);
    setMessage("");
    try {
      const folder = await action();
      setRenaming(undefined);
      if (folder) {
        select(folder);
        if (!current.some(item => item.id === folder.id)) setCreated(folder);
        pages.refresh();
      } else {
        select(undefined);
        setCreated(undefined);
        pages.reset();
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("favorites.saveFailed"));
    } finally {
      setSavingCollection(false);
    }
  }

  function createCollection() {
    if (!name.trim()) return;
    void saveFolder(async () => {
      const folder = await createFavoriteCollection(token, name.trim(), newCollectionPublic);
      setName("");
      setNewCollectionPublic(false);
      return folder;
    });
  }

  function removeCollection(folder: FavoriteCollection) {
    if (!folder.isDefault && window.confirm(t("favorites.deleteConfirm", { name: folder.name }))) {
      void saveFolder(() => deleteFavoriteCollection(token, folder.id));
    }
  }

  return (
    <section className="surface min-w-0 rounded-lg [overflow-wrap:anywhere] p-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-black">{t("favorites.title")}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("favorites.description")}</p>
        </div>
        <div className="grid w-full min-w-0 max-w-full gap-2 sm:w-auto sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center">
          <input
            className="field min-w-0" name="collection" autoComplete="off"
            aria-label={t("favorites.newFolderName")}
            disabled={savingCollection || loading}
            placeholder={t("favorites.newFolderName")}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void createCollection();
              }
            }}
          />
          <label className="flex items-center gap-2 whitespace-nowrap text-sm font-bold">
            <input checked={newCollectionPublic} disabled={savingCollection || loading} type="checkbox" onChange={(event) => setNewCollectionPublic(event.target.checked)} />
            {t("favorites.public")}
          </label>
          <button className="button-primary focus-ring" disabled={savingCollection || loading || !name.trim()} type="button" onClick={() => void createCollection()}>
            {t("favorites.createFolder")}
          </button>
        </div>
      </div>
      {message ? <p className="mt-4 rounded-lg border border-[var(--line)] p-3 text-sm" role="status">{message}</p> : null}
      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="grid min-w-0 content-start gap-2">
          {collections.map((collection) => (
            <div className={`flex min-w-0 items-center rounded-lg border ${selectedId === collection.id ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`} key={collection.id}>
              <button aria-pressed={selectedId === collection.id} className="focus-ring min-w-0 flex-1 rounded-lg px-3 py-3 text-left" type="button" onClick={() => { select(collection); setRenaming(undefined); }}>
                <span className="block truncate font-bold">{collection.isDefault ? t("favorites.defaultFolder") : collection.name}</span>
                <span className="text-xs text-[var(--muted)]">{collection.isPublic ? t("favorites.public") : t("favorites.private")}</span>
              </button>
              <IconButton className="size-11" icon={collection.isPublic ? "shield" : "globe"}
                disabled={savingCollection || loading} label={t(collection.isPublic ? "favorites.makePrivate" : "favorites.makePublic")}
                tooltip={`${t("favorites.changeVisibility")} · ${collection.name}`}
                onClick={() => void saveFolder(() => updateFavoriteCollection(token, collection.id, { isPublic: !collection.isPublic }))} />
              {!collection.isDefault && <IconButton className="size-11" icon="trash" tone="danger" disabled={savingCollection || loading}
                label={t("common.delete")} tooltip={`${t("common.delete")} · ${collection.name}`} onClick={() => void removeCollection(collection)} />}
            </div>
          ))}
          <FavoritePages pages={pages} busy={savingCollection} />
        </aside>
        <section className="min-w-0 rounded-lg border border-[var(--line)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="min-w-0 [overflow-wrap:anywhere] font-black">{selected?.isDefault ? t("favorites.defaultFolder") : selected?.name ?? t("favorites.title")}</h3>
            {selected ? <div className="flex flex-wrap items-center gap-2"><span className="rounded-full border border-[var(--line)] px-2 py-1 text-xs font-bold">{selected.isPublic ? t("favorites.public") : t("favorites.private")}</span><FavoriteModpackExport key={selected.id} collectionId={selected.id} collectionName={selected.isDefault ? t("favorites.defaultFolder") : selected.name} initialTaskId={exportTaskId} token={token} /></div> : null}
          </div>
          {selected && !selected.isDefault && (renaming?.id === selected.id ?
            <form className="mt-2 flex flex-wrap gap-2" onSubmit={event => {
              event.preventDefault();
              if (renaming.name.trim()) void saveFolder(() => updateFavoriteCollection(token, selected.id, { name: renaming.name.trim() }));
            }}>
              <input className="field min-w-0 flex-1" name="rename" autoComplete="off" aria-label={t("social.rename")} disabled={savingCollection} value={renaming.name} onChange={event => setRenaming({ ...renaming, name: event.target.value })} />
              <button type="submit" className="button-primary" disabled={savingCollection || !renaming.name.trim()}>{t("common.save")}</button>
              <button className="button-secondary focus-ring" type="button" onClick={() => setRenaming(undefined)}>{t("common.cancel")}</button>
            </form> : <IconButton icon="edit" label={t("social.rename")} onClick={() => setRenaming(selected)} />)}
          {selected && <CollectionItems key={selected.id} token={token} folder={selected} />}
        </section>
      </div>
    </section>
  );
}

type Move = { item: FavoriteCollectionItem; target?: FavoriteCollection; added?: boolean };

function CollectionItems({ token, folder }: { token: string; folder: FavoriteCollection }) {
  const { t } = useI18n();
  const pages = useHistoryPage(true, useCallback((cursor, signal) => loadFavoriteItems(token, folder.id, cursor, signal), [token, folder.id]), t("favorites.loadFailed"));
  const [moving, setMoving] = useState<FavoriteCollectionItem>();
  const [undo, setUndo] = useState<Move>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const items = pages.page?.items ?? [];

  async function change({ item, target, added }: Move, revert = false) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const { entityType, entityPublicId } = item;
      if (target && !revert) {
        const summary = await loadFavoriteMembershipSummary(token, entityType, [entityPublicId], [target.id]);
        added = !summary.collectionIdsByEntity[entityPublicId]?.includes(target.id);
      }
      // Never undo a membership which predated this move.
      await saveFavoriteMembershipChanges(token, entityType, entityPublicId,
        revert ? [folder.id] : target ? [target.id] : [],
        revert ? target && added ? [target.id] : [] : [folder.id]);
      setUndo(revert ? undefined : { item, target, added });
      setMoving(undefined);
      if (revert) pages.reset();
      else if (items.length === 1 && pages.canGoBack) pages.previous();
      else pages.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("favorites.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return <>
    {error && <p role="alert">{error}</p>}
    {undo && <div role="status" className="mt-3 flex flex-wrap items-center gap-2">
      {undo.target ? t("social.moved", { name: undo.target.name }) : t("social.removed")}
      <button type="button" className="button-secondary focus-ring" disabled={saving || pages.loading} onClick={() => void change(undo, true)}>{t("social.undo")}</button>
    </div>}
    {pages.page && <p className="mt-3 text-xs text-[var(--muted)]">{items.length ? t("social.pageItems", { count: items.length }) : t("favorites.empty")}</p>}
    <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2">
      {items.map(item => {
        const title = item.metadata.primaryName || item.metadata.secondaryName || item.metadata.title || item.entityPublicId;
        return <article key={item.entityType + item.entityPublicId} className="surface interactive-card grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 p-3">
          <Link className="focus-ring min-w-0 hover:text-[var(--accent)]" title={title} href={favoriteItemHref(item)}>
            <span className="line-clamp-2 font-bold [overflow-wrap:anywhere]">{title}</span>
            <span className="mt-1 block text-xs text-[var(--muted)]">{item.entityType} · {item.entityPublicId}</span>
          </Link>
          <details className="max-w-28">
            <summary className="focus-ring cursor-pointer py-1 font-semibold">{t("social.actions")}</summary>
            <IconButton icon="folder" label={t("social.move")} disabled={saving} onClick={() => setMoving(item)} />
            <IconButton icon="trash" tone="danger" label={t("social.remove")} disabled={saving} onClick={() => void change({ item })} />
          </details>
          <details className="col-span-full min-w-0 text-xs"><summary className="focus-ring cursor-pointer">{t("social.fullName")}</summary>{title}</details>
          {moving === item && <MoveTargets token={token} source={folder.id} busy={saving} cancel={() => setMoving(undefined)} move={target => void change({ item, target })} />}
        </article>;
      })}
    </div>
    <FavoritePages pages={pages} busy={saving} />
  </>;
}

function MoveTargets({ token, source, busy, cancel, move }: { token: string; source: string; busy: boolean; cancel: () => void; move: (target: FavoriteCollection) => void }) {
  const { t } = useI18n();
  const pages = useHistoryPage(true, useCallback((cursor, signal) => loadFavoriteCollections(token, cursor, signal), [token]), t("favorites.loadFailed"));
  return <fieldset disabled={busy} className="col-span-full grid min-w-0 gap-2">
    <legend>{t("social.move")}</legend>
    {pages.page?.items.filter(item => item.id !== source).map(item => <button key={item.id} type="button" className="button-secondary focus-ring min-w-0 whitespace-normal [overflow-wrap:anywhere]" onClick={() => move(item)}>{item.isDefault ? t("favorites.defaultFolder") : item.name}</button>)}
    <FavoritePages pages={pages} busy={busy} />
    <button type="button" className="button-secondary focus-ring" onClick={cancel}>{t("common.cancel")}</button>
  </fieldset>;
}
