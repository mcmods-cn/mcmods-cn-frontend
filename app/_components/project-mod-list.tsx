"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { projectModPageSize as pageSize } from "../_lib/server-preview.mts";
import { useI18n } from "../_lib/i18n-provider";

type Mod = { resolved: boolean; clientRequired?: boolean; serverRequired?: boolean };

export function ProjectModList<T extends Mod>({ mods: initial, searchText, children, sides = false, total = initial.length, hasMore = false, loadAll }: {
  mods: T[];
  searchText: (mod: T) => string;
  children: (mod: T, index: number) => ReactNode;
  sides?: boolean;
  total?: number;
  hasMore?: boolean;
  loadAll?: (signal: AbortSignal) => Promise<T[]>;
}) {
  const { t } = useI18n();
  const [full, setFull] = useState(false);
  const [query, setQuery] = useState("");
  const [side, setSide] = useState("");
  const [resolution, setResolution] = useState("");
  const [page, setPage] = useState(0);
  const [loaded, setLoaded] = useState<T[]>();
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState<number>();
  const showPages = !!(full || query.trim() || side || resolution);
  const needsAll = showPages && (hasMore || total > initial.length) && !loaded;
  useEffect(() => {
    if (!needsAll || !loadAll) return;
    const controller = new AbortController();
    const { signal } = controller;
    void loadAll(signal).then(items => {
      if (signal.aborted) return;
      // A probe may have reordered the list since the first render. Never
      // jump over matches that were absent from the original first page.
      if (initial.some((item, index) => !items[index] || searchText(item) !== searchText(items[index]))) setPage(0);
      setLoaded(items);
    }).catch(() => { if (!signal.aborted) setFailed(attempt); });
    return () => controller.abort();
  }, [attempt, initial, loadAll, needsAll, searchText]);
  const mods = loaded ?? initial;
  const matched = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle && !side && !resolution) return mods;
    return mods.filter(mod =>
      (!needle || searchText(mod).toLowerCase().includes(needle)) &&
      (!resolution || mod.resolved === (resolution === "resolved")) &&
      (!side || (side === "client" ? mod.clientRequired : mod.serverRequired)));
  }, [mods, query, searchText, side, resolution]);
  const count = !loaded && total > initial.length ? total : matched.length;
  const start = Math.min(page, Math.max(0, Math.ceil(matched.length / pageSize) - 1)) * pageSize;
  const visible = matched.slice(start, start + pageSize);
  return <section className="mt-4 min-w-0 space-y-3" data-mod-list="">
    <div className="flex flex-wrap items-center gap-2">
      <input className="field min-w-0 flex-[1_1_16rem]" aria-label={t("interaction.modSearch")} type="search" placeholder={t("interaction.modSearch")}
        value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
      {sides && <select className="field" aria-label={t("interaction.side")} value={side} onChange={event => { setSide(event.target.value); setPage(0); }}>
        <option value="">{t("interaction.side")}</option>
        <option value="client">{t("modpacks.detail.clientRequired")}</option>
        <option value="server">{t("modpacks.detail.serverRequired")}</option>
      </select>}
      <select className="field" aria-label={t("interaction.resolution")} value={resolution} onChange={event => { setResolution(event.target.value); setPage(0); }}>
        <option value="">{t("interaction.resolution")}</option>
        <option value="resolved">{t("interaction.resolved")}</option>
        <option value="unresolved">{t("interaction.unresolved")}</option>
      </select>
    </div>
    {needsAll ? failed === attempt ? <div role="alert">{t("servers.detail.loadFailed")} <button type="button" className="button-secondary focus-ring" onClick={() => setAttempt(n => n + 1)}>{t("common.retry")}</button></div>
      : <p role="status">{t("common.loading")}</p> : <>
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span role="status">{visible.length ? t("interaction.modCount", { total: !loaded && hasMore ? count + "+" : count, start: start + 1, end: start + visible.length }) : t("interaction.noResults")}</span>
      {(count > pageSize || (!loaded && hasMore)) && (showPages ? <div className="flex flex-wrap gap-2">
        <button type="button" className="button-secondary focus-ring" disabled={!start} onClick={() => setPage(page - 1)}>{t("common.previous")}</button>
        <button type="button" className="button-secondary focus-ring" disabled={start + pageSize >= matched.length} onClick={() => setPage(page + 1)}>{t("common.next")}</button>
        {full && !side && !query && !resolution && <button type="button" className="button-secondary focus-ring" onClick={() => { setPage(0); setFull(false); }}>{t("interaction.previewList")}</button>}
      </div> : <button type="button" className="button-secondary focus-ring" onClick={() => { setFull(true); setPage(1); }}>{t("interaction.openList")}</button>)}
    </div>
    <div className="grid grid-cols-1 gap-2 [overflow-wrap:anywhere] sm:grid-cols-2">{visible.map((item, index) => children(item, start + index))}</div>
    </>}
  </section>;
}
