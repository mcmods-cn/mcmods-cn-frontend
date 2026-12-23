"use client";

import { FavoritePages } from "./favorite-pages";
import { useHistoryPage } from "./use-history-page";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  createFavoriteCollection,
  FavoriteCollection,
  loadFavoriteCollections,
  loadFavoriteMembershipSummary,
  saveFavoriteMembershipChanges,
} from "../_lib/favorite-api";
import {
  appendCreatedFavoriteCollection,
  changeFavoriteSelection,
  favoriteSelectionChecked,
  favoriteSelectionDelta,
} from "../_lib/favorite-selection";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";

type FavoritePickerProps = {
  entityType: string;
  entityPublicId: string;
  title: string;
  token: string;
  onClose: () => void;
  onSaved: (selected: boolean) => void;
};

export function FavoritePickerModal(props: FavoritePickerProps) {
  const { user } = useAuthSnapshot();
  return <FavoritePickerContent key={`${user?.id || "guest"}:${props.entityType}:${props.entityPublicId}:${props.token}`} {...props} />;
}

function FavoritePickerContent({ entityType, entityPublicId, title, token, onClose, onSaved }: FavoritePickerProps) {
  const { t } = useI18n();
  const [created, setCreated] = useState<FavoriteCollection[]>([]);
  const pages = useHistoryPage(true, useCallback(async (cursor: string, signal: AbortSignal) => {
    const page = await loadFavoriteCollections(token, cursor, signal);
    const summary = await loadFavoriteMembershipSummary(token, entityType, [entityPublicId], page.items.map(item => item.id), signal);
    return { ...page, selected: new Set(summary.collectionIdsByEntity[entityPublicId] ?? []) };
  }, [token, entityType, entityPublicId]), t("favorites.loadFailed"));
  const serverSelected = pages.committed?.selected ?? new Set<string>();
  const collections = created.reduce(appendCreatedFavoriteCollection, pages.committed?.items ?? []);
  const { loading } = pages;
  const loadSucceeded = !!pages.committed && !pages.message;
  const [selectionChanges, setSelectionChanges] = useState<Map<string, boolean>>(new Map());
  const [newName, setNewName] = useState("");
  const mutationInFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const busy = saving || creating;

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const [error, setError] = useState("");

  async function createCollection() {
    const name = newName.trim();
    if (!name || loading || busy || mutationInFlight.current || !loadSucceeded) return;
    mutationInFlight.current = true;
    setCreating(true);
    setError("");
    try {
      const created = await createFavoriteCollection(token, name);
      setCreated((current) => appendCreatedFavoriteCollection(current, created));
      setSelectionChanges((current) => changeFavoriteSelection(current, created.id, true));
      setNewName("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("favorites.createFailed"));
    } finally {
      mutationInFlight.current = false;
      setCreating(false);
    }
  }

  async function save() {
    if (loading || busy || mutationInFlight.current || !loadSucceeded || !selectionChanges.size) return;
    mutationInFlight.current = true;
    setSaving(true);
    setError("");
    try {
      const changes = favoriteSelectionDelta(selectionChanges);
      const result = await saveFavoriteMembershipChanges(
        token,
        entityType,
        entityPublicId,
        changes.addCollectionIds,
        changes.removeCollectionIds,
      );
      onSaved(result.selected);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("favorites.saveFailed"));
    } finally {
      mutationInFlight.current = false;
      setSaving(false);
    }
  }

  return <dialog aria-label={t("favorites.chooseFolders")} className="fixed m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-lg border-0 bg-transparent p-0 text-[var(--foreground)] backdrop:bg-black/55" ref={dialogRef} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    <section className="w-full max-w-lg overflow-hidden rounded-lg bg-[var(--panel)] shadow-2xl">
      <header className="flex items-center justify-between gap-3 border-b border-[var(--line)] p-4">
        <div className="min-w-0 [overflow-wrap:anywhere]"><h2 className="text-xl font-black">{t("favorites.chooseFolders")}</h2><p className="mt-1 max-h-[22dvh] overflow-y-auto text-sm text-[var(--muted)]">{title}</p></div>
        <button className="button-secondary focus-ring shrink-0" type="button" disabled={busy} onClick={onClose}>{t("common.close")}</button>
      </header>
      <div className="p-4">
        {error ? <p role="alert" className="mb-3 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm font-bold text-red-700 dark:text-red-300">{error}</p> : null}
        {!loading && <div className="grid gap-2">{collections.map((collection) => <label className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] p-3" key={collection.id}><span className="min-w-0 font-bold [overflow-wrap:anywhere]">{collection.isDefault ? t("favorites.defaultFolder") : collection.name}</span><input disabled={busy || !loadSucceeded} checked={favoriteSelectionChecked(serverSelected, selectionChanges, collection.id)} type="checkbox" onChange={(event) => setSelectionChanges((current) => changeFavoriteSelection(current, collection.id, event.target.checked))} /></label>)}</div>}
        <FavoritePages pages={pages} busy={busy} />
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-2"><input aria-label={t("favorites.newFolderName")} disabled={busy} className="field" placeholder={t("favorites.newFolderName")} value={newName} onChange={(event) => setNewName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void createCollection(); } }} /><button className="button-secondary focus-ring" disabled={loading || busy || !loadSucceeded || !newName.trim()} type="button" onClick={() => void createCollection()}>{t("favorites.createFolder")}</button></div>
      </div>
      <footer className="flex justify-end border-t border-[var(--line)] p-4"><button className="button-primary focus-ring" disabled={loading || busy || !loadSucceeded || !selectionChanges.size} type="button" onClick={() => void save()}>{saving ? t("common.loading") : t("common.save")}</button></footer>
    </section>
  </dialog>;
}
