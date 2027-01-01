"use client";

import { IconButton } from "./ui/icon-button";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { captureAuthenticatedSession } from "../_lib/auth";
import { invalidateFavoriteReads } from "../_lib/favorite-summary.mts";
import { FavoriteIdentity, favoriteName } from "./favorite-identity";
import { Button, Badge } from "./ui/controls";
import { Dialog } from "./ui/dialog";
import { Icon } from "./ui/icon";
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
  const [changingItems, setChangingItems] = useState(false);
  const loading = pages.loading || changingItems;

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
              <button disabled={changingItems} aria-pressed={selectedId === collection.id} className="focus-ring min-w-0 flex-1 rounded-lg px-3 py-3 text-left" type="button" onClick={() => { select(collection); setRenaming(undefined); }}>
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
          <FavoritePages pages={pages} busy={savingCollection || changingItems} />
        </aside>
        <section className="min-w-0 rounded-xl border border-[var(--line)] p-3 sm:p-4">
          {selected && !selected.isDefault && renaming?.id === selected.id &&
            <form className="mt-2 flex flex-wrap gap-2" onSubmit={event => {
              event.preventDefault();
              if (renaming.name.trim()) void saveFolder(() => updateFavoriteCollection(token, selected.id, { name: renaming.name.trim() }));
            }}>
              <input className="field min-w-0 flex-1" name="rename" autoComplete="off" aria-label={t("social.rename")} disabled={savingCollection} value={renaming.name} onChange={event => setRenaming({ ...renaming, name: event.target.value })} />
              <button type="submit" className="button-primary" disabled={savingCollection || !renaming.name.trim()}>{t("common.save")}</button>
              <button className="button-secondary focus-ring" type="button" onClick={() => setRenaming(undefined)}>{t("common.cancel")}</button>
            </form>}
          {selected && <CollectionItems key={selected.id} token={token} folder={selected} exportTaskId={exportTaskId}
            busy={loading || savingCollection} setBusy={setChangingItems}
            rename={!selected.isDefault && !renaming ? () => setRenaming(selected) : undefined} />}
        </section>
      </div>
    </section>
  );
}

type Item = FavoriteCollectionItem;
type Move = { item: Item; target?: FavoriteCollection; added?: boolean };
const itemKey = (item: Item) => item.entityType + ":" + item.entityPublicId;

function CollectionItems({ token, folder, exportTaskId, busy, setBusy, rename }: {
  token: string; folder: FavoriteCollection; exportTaskId: string;
  busy: boolean; setBusy: (busy: boolean) => void; rename?: () => void;
}) {
  const { t } = useI18n();
  const pages = useHistoryPage(true, useCallback((cursor, signal) => loadFavoriteItems(token, folder.id, cursor, signal), [token, folder.id]), t("favorites.loadFailed"));
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  const [moving, setMoving] = useState<Item[]>();
  const [undo, setUndo] = useState<Move[]>([]);
  const [error, setError] = useState("");
  const [multi, setMulti] = useState(false);
  const [selection, setSelection] = useState(new Map<string, Item>());
  const [selectedAll, setSelectedAll] = useState(false);
  const [progress, setProgress] = useState("");
  const items = pages.page?.items ?? [];
  const locked = busy || pages.loading;
  const all = selectedAll || (!pages.hasPagination && !!items.length && items.every(item => selection.has(itemKey(item))));
  const name = folder.isDefault ? t("favorites.defaultFolder") : folder.name;

  function clear() {
    setSelection(new Map());
    setSelectedAll(false);
  }

  async function run(work: (signal: AbortSignal, session: ReturnType<typeof captureAuthenticatedSession>) => Promise<void>) {
    if (locked || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    const session = captureAuthenticatedSession(token);
    const signal = AbortSignal.any([controller.signal, session.signal]);
    setBusy(true);
    setError("");
    try {
      await work(signal, session);
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : t("favorites.saveFailed"));
    } finally {
      operation.current = null;
      setProgress("");
      setBusy(false);
    }
  }

  function selectAll() {
    if (all) return clear();
    void run(async signal => {
      const next = new Map<string, Item>();
      const seen = new Set<string>();
      let cursor = "";
      // Select the entire collection, including pages not yet visited. Commit only a complete read.
      do {
        if (seen.has(cursor)) throw new Error(t("favorites.loadFailed"));
        seen.add(cursor);
        const page = !cursor && pages.pageNumber === 1 && pages.page ? pages.page : await loadFavoriteItems(token, folder.id, cursor, signal);
        signal.throwIfAborted();
        for (const item of page.items) next.set(itemKey(item), item);
        if (page.hasMore && !page.nextCursor) throw new Error(t("favorites.loadFailed"));
        cursor = page.hasMore ? page.nextCursor : "";
        setProgress(t("favorites.selectedCount", { count: next.size }));
      } while (cursor);
      setSelection(next);
      setSelectedAll(next.size > 0);
    });
  }

  function change(moves: Move[], revert = false) {
    if (!moves.length) return;
    setMoving(undefined);
    void run(async (signal, session) => {
      const done: Move[] = [];
      const remaining = new Map(selection);
      try {
        // Bound membership reads to one cursor page. Preserve pre-existing destination memberships on undo.
        for (let start = 0; start < moves.length; start += 20) {
          const chunk = moves.slice(start, start + 20);
          const target = chunk[0].target;
          if (target && !revert) {
            for (const type of new Set(chunk.map(move => move.item.entityType))) {
              const group = chunk.filter(move => move.item.entityType === type);
              const ids = group.map(move => move.item.entityPublicId);
              const summary = await loadFavoriteMembershipSummary(token, type, ids, [target.id], signal);
              for (const move of group) move.added = !summary.collectionIdsByEntity[move.item.entityPublicId]?.includes(target.id);
            }
          }
          for (const move of chunk) {
            signal.throwIfAborted();
            if (!session.isCurrent()) return;
            const { item, added } = move;
            setProgress(`${done.length} / ${moves.length}`);
            await saveFavoriteMembershipChanges(token, item.entityType, item.entityPublicId,
              revert ? [folder.id] : target ? [target.id] : [],
              revert ? target && added ? [target.id] : [] : [folder.id], signal);
            done.push(move);
            remaining.delete(itemKey(item));
          }
        }
      } finally {
        if (done.length && !signal.aborted) {
          invalidateFavoriteReads(session.signal);
          setUndo(revert ? moves.slice(done.length) : done);
          setSelectedAll(false);
          if (!revert) setSelection(remaining);
          if (revert || moves.length > 1) pages.reset();
          else if (items.length === 1 && pages.canGoBack) pages.previous();
          else pages.refresh();
        }
      }
    });
  }

  return <>
    <header className="flex min-w-0 flex-wrap items-center gap-2">
      <h3 className="min-w-0 font-bold">{name}</h3>
      {rename && <IconButton icon="edit" label={t("social.rename")} disabled={locked} onClick={rename} />}
      <Badge>{folder.isPublic ? t("favorites.public") : t("favorites.private")}</Badge>
      <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
        <Button aria-pressed={multi} disabled={locked} onClick={() => { clear(); setMulti(!multi); }}>
          <Icon name="checkAll" size={16} />{t(multi ? "common.cancel" : "favorites.multiSelect")}
        </Button>
        {!multi && <FavoriteModpackExport collectionId={folder.id} collectionName={name} initialTaskId={exportTaskId} token={token} />}
      </div>
    </header>
    {multi && <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--panel-subtle)] p-2">
      <Button disabled={locked} onClick={selectAll}>{t(all ? "favorites.deselectAll" : "favorites.selectAll")}</Button>
      <span role="status"><Badge tone="accent">{t("favorites.selectedCount", { count: selection.size })}</Badge></span>
      <Button disabled={locked || !selection.size} onClick={() => setMoving([...selection.values()])}>
        <Icon name="folder" size={16} />{t("favorites.batchMove")}
      </Button>
      <Button className="text-[var(--danger)]" disabled={locked || !selection.size} onClick={() => {
        if (window.confirm(t("favorites.removeSelected", { count: selection.size }))) change([...selection.values()].map(item => ({ item })));
      }}><Icon name="trash" size={16} />{t("favorites.batchRemove")}</Button>
    </div>}
    {progress && <p role="status" className="mt-2 text-sm tabular-nums">{progress}</p>}
    {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
    {!!undo.length && <div role="status" className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      {undo[0].target ? t("social.moved", { name: undo[0].target.isDefault ? t("favorites.defaultFolder") : undo[0].target.name }) : t("social.removed")} · {undo.length}
      <Button disabled={locked} onClick={() => change(undo, true)}>{t("social.undo")}</Button>
    </div>}
    {pages.page && <p className="mt-3 text-xs text-[var(--muted)]">{items.length ? t("social.pageItems", { count: items.length }) : t("favorites.empty")}</p>}
    <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-2">
      {items.map(item => {
        const key = itemKey(item);
        const checked = selection.has(key);
        const title = favoriteName(item);
        return <article key={key} className={`interactive-card flex min-w-0 items-center gap-1 rounded-xl border p-2 ${checked ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--line)]"}`}>
          {multi ? <label className="focus-group flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-1" title={title}>
            <input className="shrink-0 accent-[var(--accent)]" type="checkbox" aria-label={title} checked={checked} disabled={locked}
              onChange={() => {
                const next = new Map(selection);
                if (checked) next.delete(key);
                else next.set(key, item);
                setSelection(next);
                setSelectedAll(false);
              }} />
            <FavoriteIdentity item={item} />
          </label> : <>
            <Link className="focus-ring flex min-w-0 flex-1 items-center gap-2 rounded-lg hover:text-[var(--accent)]" title={title} href={favoriteItemHref(item)}>
              <FavoriteIdentity item={item} />
            </Link>
            <IconButton icon="folder" label={t("social.move")} tooltip={`${t("social.move")} · ${title}`} aria-haspopup="dialog" disabled={locked} onClick={() => setMoving([item])} />
            <IconButton icon="trash" tone="danger" label={t("social.remove")} tooltip={`${t("social.remove")} · ${title}`} disabled={locked} onClick={() => change([{ item }])} />
          </>}
        </article>;
      })}
    </div>
    <FavoritePages pages={pages} busy={busy} />
    {moving && <Dialog aria-label={t("social.move")} className="max-w-md p-4" onDismiss={() => setMoving(undefined)}>
      <MoveTargets token={token} source={folder.id} busy={locked} cancel={() => setMoving(undefined)}
        move={target => change(moving.map(item => ({ item, target })))} />
    </Dialog>}
  </>;
}

function MoveTargets({ token, source, busy, cancel, move }: { token: string; source: string; busy: boolean; cancel: () => void; move: (target: FavoriteCollection) => void }) {
  const { t } = useI18n();
  const pages = useHistoryPage(true, useCallback((cursor, signal) => loadFavoriteCollections(token, cursor, signal), [token]), t("favorites.loadFailed"));
  const targets = pages.page?.items.filter(item => item.id !== source);
  return <fieldset disabled={busy} className="grid min-w-0 gap-2">
    <legend className="mb-3 font-bold">{t("social.move")}</legend>
    {targets?.map(item => <Button key={item.id} className="min-w-0 whitespace-normal [overflow-wrap:anywhere]" onClick={() => move(item)}>{item.isDefault ? t("favorites.defaultFolder") : item.name}</Button>)}
    {targets && !targets.length && !pages.hasPagination && <p>{t("favorites.noDestination")}</p>}
    <FavoritePages pages={pages} busy={busy} />
    <Button onClick={cancel}>{t("common.cancel")}</Button>
  </fieldset>;
}
