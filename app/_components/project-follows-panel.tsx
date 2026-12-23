"use client";

import { useAuthSnapshot } from "../_lib/auth";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  FollowedProject,
  loadFollowedProjects,
  setProjectFollowNotifications,
  unfollowProject,
} from "../_lib/project-follow-api";
import { mergeFollowedProjectPage } from "../_lib/project-follow-pagination";
import { useI18n } from "../_lib/i18n-provider";

export function ProjectFollowsPanel({ token }: { token: string }) {
  const { user, generation } = useAuthSnapshot();
  return <FollowsSession key={JSON.stringify([token, user?.id, generation])} token={token} />;
}
function FollowsSession({ token }: { token: string }) {
  const { locale, t } = useI18n();
  const [items, setItems] = useState<FollowedProject[]>([]);
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [nextCursor, setNextCursor] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(new Set<string>());
  const [selected, setSelected] = useState<string[]>([]);
  const [failedCursor, setFailedCursor] = useState("");
  const [failed, setFailed] = useState<Record<string, { action: boolean | null; message: string }>>({});
  const version = useRef(0);
  const changes = useRef(new Map<string, { version: number; value: boolean | null }>());
  const typeLabel = (type: string) =>
    ["mod", "modpack", "plugin", "map", "resource_pack", "shader_pack", "datapack", "addon"].includes(type)
      ? t("largeProjects.types." + type)
      : ["minecraft_server", "community_post", "blueprint", "skin"].includes(type)
        ? t("editorFlow." + type)
        : type.replaceAll("_", " ");
  const [error, setError] = useState("");
  const requestGeneration = useRef(0);
  const mutationInFlight = useRef(new Set<string>());
  const requestController = useRef<AbortController | null>(null);

  const load = useCallback(
    async (cursor = "") => {
      const at = version.current;
      const append = Boolean(cursor);
      const generation = ++requestGeneration.current;
      requestController.current?.abort();
      const controller = new AbortController();
      requestController.current = controller;
      if (append) setLoadingMore(true);
      else {
        setLoading(true);
        setItems([]);
        setSelected([]);
        setError("");
        setFailedCursor("");
        setLoadingMore(false);
        setNextCursor("");
      }
      try {
        const result = await loadFollowedProjects(token, query, type, cursor, controller.signal);
        if (requestGeneration.current !== generation) return;
        const rows = result.items.flatMap((item) => {
          const change = changes.current.get(item.id);
          if (!change || change.version <= at) return [item];
          return change.value === null ? [] : [{ ...item, notificationsEnabled: change.value }];
        });
        setItems((current) => (append ? mergeFollowedProjectPage(current, rows) : rows));
        setNextCursor(result.hasMore ? result.nextCursor : "");
        setError("");
      } catch (reason) {
        if (requestGeneration.current !== generation || (reason as { name?: string }).name === "AbortError") return;
        setFailedCursor(cursor);
        setError(reason instanceof Error ? reason.message : t("projectFollows.loadFailed"));
      } finally {
        if (requestGeneration.current === generation) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [query, t, token, type],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 180);
    return () => {
      window.clearTimeout(timer);
      requestGeneration.current += 1;
      requestController.current?.abort();
    };
  }, [load]);

  async function mutate(item: FollowedProject, action: boolean | null) {
    const id = item.id,
      active = mutationInFlight.current;
    if (active.has(id)) return;
    active.add(id);
    setSaving(new Set(active));
    setFailed((old) => {
      const next = { ...old };
      delete next[id];
      return next;
    });
    try {
      const value =
        action === null
          ? await unfollowProject(token, id).then(() => null)
          : (await setProjectFollowNotifications(token, id, action)).notificationsEnabled;
      changes.current.set(id, { version: ++version.current, value });
      setItems((old) =>
        old.flatMap((row) => (row.id !== id ? [row] : value === null ? [] : [{ ...row, notificationsEnabled: value }])),
      );
      setSelected((old) => old.filter((key) => key !== id));
    } catch (e) {
      const message = e instanceof Error ? e.message : t("projectFollows.saveFailed");
      setFailed((old) => ({ ...old, [id]: { message, action } }));
    } finally {
      active.delete(id);
      setSaving(new Set(active));
    }
  }
  async function batch(enabled: boolean) {
    const pending = items.filter((row) => selected.includes(row.id) && !saving.has(row.id));
    for (let i = 0; i < pending.length; i += 4)
      await Promise.all(pending.slice(i, i + 4).map((item) => mutate(item, enabled)));
  }
  return (
    <section className="surface p-5 sm:p-6">
      <h2 className="text-xl font-black">{t("projectFollows.title")}</h2>
      <p className="mt-1 text-sm text-[var(--muted)]">{t("projectFollows.description")}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
        <input
          aria-label={t("projectFollows.search")}
          className="field"
          type="search"
          value={query}
          onChange={(event) => {
            setLoading(true);
            setQuery(event.target.value);
          }}
          placeholder={t("projectFollows.search")}
        />
        <select
          aria-label={t("projectFollows.allTypes")}
          className="field"
          value={type}
          onChange={(event) => {
            setLoading(true);
            setType(event.target.value);
          }}
        >
          <option value="">{t("projectFollows.allTypes")}</option>
          {[
            "mod",
            "modpack",
            "plugin",
            "map",
            "resource_pack",
            "shader_pack",
            "datapack",
            "addon",
            "minecraft_server",
            "community_post",
            "blueprint",
            "skin",
          ].map((value) => (
            <option key={value} value={value}>
              {typeLabel(value)}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p
          className="mt-4 rounded-lg border border-[var(--danger)] bg-[var(--danger-soft)] p-3 font-bold text-[var(--danger)]"
          role="alert"
        >
          {error}
        </p>
      ) : null}
      {error && !loading ? (
        <button className="button-secondary focus-ring mt-3" type="button" onClick={() => void load(failedCursor)}>
          {t("common.retry")}
        </button>
      ) : null}
      {!!selected.length && (
        <div className="flex flex-wrap gap-2">
          {[true, false].map((enabled) => (
            <button
              className="button-secondary focus-ring"
              key={String(enabled)}
              type="button"
              disabled={selected.some((id) => saving.has(id))}
              onClick={() => void batch(enabled)}
            >
              {t(enabled ? "editorFlow.notifyOn" : "editorFlow.notifyOff")} ({selected.length})
            </button>
          ))}
        </div>
      )}
      {loading ? (
        <p className="py-10 text-center text-[var(--muted)]">{t("common.loading")}</p>
      ) : items.length ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <article className="rounded-lg border border-[var(--line)] p-4" key={`${item.type}:${item.id}`}>
              <input
                type="checkbox"
                disabled={saving.has(item.id)}
                aria-label={t("editorFlow.select") + " " + (item.unavailable ? item.id : item.name)}
                checked={selected.includes(item.id)}
                onChange={(e) =>
                  setSelected(e.target.checked ? [...selected, item.id] : selected.filter((key) => key !== item.id))
                }
              />
              {item.unavailable ? (
                <span className="font-black text-[var(--muted)]">{t("projectFollows.unavailable")}</span>
              ) : (
                <Link className="font-black hover:text-[var(--accent)]" href={item.url}>
                  {item.name}
                </Link>
              )}
              <p className="mt-1 text-xs text-[var(--muted)]">
                {typeLabel(item.type)}
                {item.unavailable ? null : ` · ${new Date(item.updatedAt).toLocaleString(locale)}`}
              </p>
              <label className="mt-3 flex items-center gap-2 text-sm font-bold">
                <input
                  checked={item.notificationsEnabled}
                  disabled={saving.has(item.id)}
                  type="checkbox"
                  onChange={(event) => void mutate(item, event.target.checked)}
                />
                {t("projectFollows.notifications")}
              </label>
              <button
                className="focus-ring mt-3 rounded px-2 py-1 text-sm font-bold text-[var(--danger)]"
                disabled={saving.has(item.id)}
                type="button"
                onClick={() => void mutate(item, null)}
              >
                {t("projectFollows.unfollow")}
              </button>
              {failed[item.id] && (
                <div role="alert">
                  {failed[item.id].message}{" "}
                  <button
                    type="button"
                    className="button-secondary focus-ring"
                    onClick={() => void mutate(item, failed[item.id].action)}
                  >
                    {t("common.retry")}
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      ) : (
        <p className="py-10 text-center text-[var(--muted)]">{t("projectFollows.empty")}</p>
      )}
      {nextCursor && !loading && !error ? (
        <button
          className="button-secondary focus-ring mt-5 w-full"
          disabled={loadingMore}
          type="button"
          onClick={() => void load(nextCursor)}
        >
          {loadingMore ? t("common.loading") : t("projectFollows.loadMore")}
        </button>
      ) : null}
    </section>
  );
}
