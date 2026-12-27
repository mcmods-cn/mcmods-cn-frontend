"use client";

import { apiErrorMessage, readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { ReadError } from "./read-failure";
import { useSearchParams } from "next/navigation";
import { pageNumber, readCursorPage, updateLocation } from "../_lib/page-location.mts";
import Link from "next/link";
import { apiRequest } from "../_lib/api";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CommentWatchListItem,
  loadMyCommentWatches,
  markCommentWatchRead,
  setCommentWatch,
  updateCommentWatchMute,
} from "../_lib/comment-api";
import { useI18n } from "../_lib/i18n-provider";
import { resolveCommentWatchMute } from "../_lib/comment-watch-mute.mts";

export function UserCommentWatchesPanel({ token }: { token: string }) {
  const { locale, t } = useI18n();
  const params = useSearchParams();
  const sort = ["created", "unread"].find(v => v === params.get("watchSort")) ?? "activity";
  const filter = ["unread", "unavailable", "muted"].find(v => v === params.get("watchFilter")) ?? "all";
  const number = pageNumber(params.get("watchPage"));
  const cursors = useRef({ scope: "", chain: [""] });
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<{ key: string; items: CommentWatchListItem[]; nextCursor: string; error?: ReadFailure }>();
  const [actionError, setActionError] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState(new Set<string>());
  const inFlight = useRef(new Set<string>());
  const anchor = useRef<{ ids: string[]; top: number } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const key = JSON.stringify([filter, sort, number, revision]);
  const current = page?.key === key ? page : undefined;
  const locationKey = JSON.stringify([filter, sort, number]);
  const [priorLocation, setPriorLocation] = useState(locationKey);
  if (priorLocation !== locationKey) {
    setPriorLocation(locationKey);
    setSelected([]);
    setActionError("");
  }

  useEffect(() => {
    const controller = new AbortController();
    const scope = JSON.stringify([filter, sort, token, revision]);
    if (cursors.current.scope !== scope) cursors.current = { scope, chain: [""] };
    readCursorPage(cursors.current.chain, number, controller.signal, (cursor, signal) =>
      loadMyCommentWatches(token, { sort, filter, cursor }, signal)).then(({ page: result, number: actual }) => {
      if (controller.signal.aborted) return;
      if (actual !== number) { updateLocation({ watchPage: actual }, true); return; }
      setPage({ ...result, key });
    }).catch(error => {
      if (!controller.signal.aborted) setPage({ key, items: [], nextCursor: "", error: readFailure(error) });
    });
    return () => controller.abort();
  }, [number, revision, filter, key, sort, token]);

  useLayoutEffect(() => {
    if (!current || !anchor.current) return;
    const { ids, top } = anchor.current;
    anchor.current = null;
    const rows = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-watch]") ?? []);
    const target = ids.map(id => rows.find(row => row.dataset.watch === id)).find(Boolean) ?? rows[0];
    target?.focus({ preventScroll: true });
    if (target) window.scrollBy(0, target.getBoundingClientRect().top - top);
  }, [current]);

  async function updateWatch(ids: string[], action: () => Promise<unknown>) {
    if (!ids.length || ids.some(id => inFlight.current.has(id))) return;
    ids.forEach(id => inFlight.current.add(id));
    setPending(new Set(inFlight.current));
    setActionError("");
    const rows = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-watch]") ?? []);
    const index = Math.max(0, rows.findIndex(row => ids.includes(row.dataset.watch || "")));
    const neighbors = [...rows.slice(index), ...rows.slice(0, index).reverse()];
    try {
      await action();
      anchor.current = { ids: neighbors.map(row => row.dataset.watch!), top: rows[index]?.getBoundingClientRect().top ?? 80 };
      setSelected(previous => previous.filter(id => !ids.includes(id)));
      setRevision(value => value + 1);
    } catch (error) {
      setActionError(apiErrorMessage(error, t, t("commentWatches.actionFailed")));
    } finally {
      ids.forEach(id => inFlight.current.delete(id));
      setPending(new Set(inFlight.current));
    }
  }

  return (
    <section className="surface rounded-lg p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-black">{t("commentWatches.title")}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("commentWatches.description")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select disabled={!!pending.size} className="field" aria-label={t("commentWatches.filter")} value={filter} onChange={(event) => { setSelected([]); updateLocation({ watchPage: null, watchFilter: event.target.value }); }}>
            <option value="all">{t("commentWatches.all")}</option>
            <option value="unread">{t("commentWatches.unread")}</option>
            <option value="unavailable">{t("social.unavailableWatches")}</option>
            <option value="muted">{t("commentWatches.muted")}</option>
          </select>
          <select disabled={!!pending.size} className="field" aria-label={t("commentWatches.sort")} value={sort} onChange={(event) => { setSelected([]); updateLocation({ watchPage: null, watchSort: event.target.value }); }}>
            <option value="activity">{t("commentWatches.sortActivity")}</option>
            <option value="created">{t("commentWatches.sortCreated")}</option>
            <option value="unread">{t("commentWatches.sortUnread")}</option>
          </select>
        </div>
      </div>
      {actionError ? <p className="mt-4 text-sm font-bold" role="alert">{actionError}</p> : null}
      {current?.error && <ReadError error={current.error} retry={() => setRevision(value => value + 1)} />}
      {!!selected.length && <button type="button" className="button-secondary focus-ring mt-3" disabled={!!pending.size || !current} onClick={() => void updateWatch(selected, () =>
        apiRequest("/api/v1/users/me/comment-watches/cancel", { method: "POST", body: JSON.stringify({ watchIds: selected }) }, token))}>{t("social.cancelSelected")} ({selected.length})</button>}
      <div ref={list} className="mt-5 grid grid-cols-1 gap-3 [overflow-wrap:anywhere]">
        {current?.items.map((item) => {
          const saving = pending.has(item.id);
          const checkbox = <input type="checkbox" aria-label={item.id} disabled={saving} checked={selected.includes(item.id)} onChange={event =>
            setSelected(event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))} />;
          if (item.unavailable) return <article key={item.id} tabIndex={-1} data-watch={item.id} className="flex gap-2">
            {checkbox}{t("social.unavailableWatches")} · {item.id}
            <button className="button-secondary focus-ring" disabled={saving} type="button" onClick={() => void updateWatch([item.id], () =>
              apiRequest(`/api/v1/comment-watches/${encodeURIComponent(item.id)}`, { method: "DELETE" }, token))}>{t("commentWatches.unwatch")}</button>
          </article>;
          const floor = item.comment.floorNumber;
          const href = floor ? `${item.target.url.split("#")[0]}#floor-${floor}` : `/comments/${encodeURIComponent(item.comment.id)}#comment-${encodeURIComponent(item.comment.id)}`;
          const authorName = item.comment.author.username;
          const muteState = resolveCommentWatchMute(item.mutedForever, item.mutedUntil);
          return <article tabIndex={-1} data-watch={item.id} className={`rounded-lg border bg-[var(--panel)] p-4 ${item.unreadCount ? "border-[var(--accent)]" : "border-[var(--line)]"}`} key={item.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              {checkbox}
              <div className="min-w-0 flex-1">
                <Link className="font-black hover:text-[var(--accent)]" href={href}>{item.target.title}</Link>
                <p className="mt-1 text-xs text-[var(--muted)]">{t("commentWatches.watchedCommentBy", { name: authorName })} · {new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(item.createdAt))}</p>
              </div>
              {item.unreadCount ? <span className="rounded-full bg-[var(--accent)] px-2.5 py-1 text-xs font-black text-[var(--on-accent)]">{t("commentWatches.unreadCount", { count: item.unreadCount })}</span> : null}
            </div>
            <p className="mt-3 line-clamp-3 whitespace-pre-wrap text-sm leading-6 text-[var(--muted)]">{item.comment.deleted ? t("mods.comments.deleted") : item.comment.body}</p>
            <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-[var(--muted)]">
              <div><dt className="inline">{t("commentWatches.totalReplies")}: </dt><dd className="inline font-bold">{item.watchedReplies}</dd></div>
              <div><dt className="inline">{t("commentWatches.lastActivity")}: </dt><dd className="inline font-bold">{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.lastActivityAt))}</dd></div>
            </dl>
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
              <Link className="button-secondary focus-ring px-3 py-2 text-sm" href={href}>{t("commentWatches.view")}</Link>
              <button className="button-secondary focus-ring px-3 py-2 text-sm" disabled={saving || !item.unreadCount} type="button" onClick={() => void updateWatch([item.id], () => markCommentWatchRead(item.id, token))}>{t("commentWatches.markRead")}</button>
              <label className="flex items-center gap-2 text-xs font-bold text-[var(--muted)]">
                {t("commentWatches.mute")}
                <select className="field" disabled={saving} value={muteState.selection} onChange={(event) => {
                  const value = event.target.value;
                  if (value === "until" || value === "invalid") return;
                  void updateWatch([item.id], () => updateCommentWatchMute(item.id, value as "none" | "1h" | "24h" | "7d" | "forever", token));
                }}>
                  <option value="none">{t("commentWatches.muteNone")}</option>
                  {muteState.selection === "until" ? <option disabled value="until">{t("commentWatches.mutedUntil", { date: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(muteState.expiresAt)) })}</option> : null}
                  {muteState.selection === "invalid" ? <option disabled value="invalid">{t("commentWatches.muteInvalid")}</option> : null}
                  <option value="1h">{t("commentWatches.mute1h")}</option>
                  <option value="24h">{t("commentWatches.mute24h")}</option>
                  <option value="7d">{t("commentWatches.mute7d")}</option>
                  <option value="forever">{t("commentWatches.muteForever")}</option>
                </select>
              </label>
              <button className="ml-auto text-sm font-bold text-[var(--red)] hover:underline" disabled={saving} type="button" onClick={() => void updateWatch([item.id], () => setCommentWatch(item.comment.id, false, token))}>{t("commentWatches.unwatch")}</button>
            </div>
          </article>;
        })}
        {current && !current.error && !current.items.length ? <p className="rounded-lg border border-dashed border-[var(--line)] p-8 text-center text-sm font-bold text-[var(--muted)]">{t("commentWatches.empty")}</p> : null}
        {!current ? <p className="p-6 text-center text-sm font-bold text-[var(--muted)]">{t("common.loading")}</p> : null}
      </div>
      {(number > 1 || current?.nextCursor) ? <div className="mt-4 flex justify-end gap-2">
        <button className="button-secondary focus-ring" disabled={!!pending.size || number === 1} type="button" onClick={() => { setSelected([]); updateLocation({ watchPage: number - 1 }); }}>{t("common.previous")}</button>
        <button className="button-secondary focus-ring" disabled={!!pending.size || number >= 50 || !current?.nextCursor} type="button" onClick={() => { setSelected([]); if (current?.nextCursor) updateLocation({ watchPage: number + 1 }); }}>{t("common.next")}</button>
      </div> : null}
    </section>
  );
}
