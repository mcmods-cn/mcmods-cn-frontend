"use client";

import { useEffect, useRef, useState } from "react";
import { captureAuthenticatedSession, useAuthSnapshot } from "../_lib/auth";
import { favoritePageKey, favoriteRetryDelay, invalidateFavoriteReads, readFavoritePage } from "../_lib/favorite-summary.mts";
import { loadFavoriteMembershipSummary } from "../_lib/favorite-api";
import { useI18n } from "../_lib/i18n-provider";
import type { SimpleProjectType } from "../_lib/simple-project-api";
import { ApiError } from "../_lib/api-error.mts";
import { IconButton } from "./ui/icon-button";

type Page = { key: string; values: Map<string, boolean>; unsupported?: boolean; failed?: boolean; retry?: number };

export function useFavoriteStatus(type: "mod" | "modpack" | "blueprint" | SimpleProjectType, ids: string[]) {
  const { token, user, generation } = useAuthSnapshot();
  const actor = user?.id;
  const page = favoritePageKey(ids);
  const key = JSON.stringify([actor, generation, type, page]);
  const [state, setState] = useState<Page>();
  const [revision, refresh] = useState(0);
  const writes = useRef(new Map<string, boolean>());

  useEffect(() => {
    if (!token || !actor || page === "[]") return;
    const session = captureAuthenticatedSession(token, actor);
    let active = true;
    let attempt = 0;
    let timer = 0;
    let nextRead = 0;
    let pending = false;
    const ids: string[] = JSON.parse(page);
    const committed = new Map<string, boolean>();
    writes.current = committed;
    const current = () => active && session.isCurrent();
    async function read() {
      if (!current() || pending || document.hidden) return;
      if (committed.size === ids.length) {
        document.removeEventListener("visibilitychange", read);
        return;
      }
      clearTimeout(timer);
      const wait = nextRead - Date.now();
      if (wait > 0) {
        timer = window.setTimeout(read, Math.min(wait, 2_147_483_647));
        return;
      }
      pending = true;
      try {
        const selected = await readFavoritePage(session.signal, type, page, (ids, signal) =>
          loadFavoriteMembershipSummary(token, type, ids, [], signal));
        if (!current()) return;
        const values = new Map<string, boolean>();
        for (const id of ids) values.set(id, committed.get(id) ?? selected.has(id));
        setState({ key, values });
        document.removeEventListener("visibilitychange", read);
      } catch (error) {
        if (!current()) return;
        if (committed.size === ids.length) {
          document.removeEventListener("visibilitychange", read);
          return;
        }
        if (error instanceof ApiError && error.status === 400 && !["mod", "modpack", "blueprint"].includes(type)) {
          setState({ key, values: new Map(), unsupported: true });
          document.removeEventListener("visibilitychange", read);
          return;
        }
        const retry = favoriteRetryDelay(error, attempt++);
        setState({ key, values: new Map(committed), failed: true, retry });
        if (!retry) document.removeEventListener("visibilitychange", read);
        else {
          nextRead = Date.now() + retry * 1000;
          timer = window.setTimeout(read, Math.min(retry * 1000, 2_147_483_647));
        }
      } finally {
        pending = false;
      }
    }
    document.addEventListener("visibilitychange", read);
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [actor, key, page, revision, token, type]);

  const visible = state?.key === key ? state : undefined;
  function commit(id: string, selected: boolean) {
    const session = captureAuthenticatedSession(token, actor);
    if (!session.isCurrent()) return;
    invalidateFavoriteReads(session.signal);
    writes.current.set(id, selected);
    setState(previous => {
      const current = previous?.key === key ? previous : undefined;
      const values = new Map(current?.values).set(id, selected);
      return values.size === JSON.parse(page).length ? { key, values } : { ...current, key, values };
    });
  }
  return {
    unsupported: visible?.unsupported,
    value: (id: string) => visible?.values.get(id),
    commit,
    notice: visible?.failed && <FavoriteNotice retry={visible.retry} refresh={() => refresh(value => value + 1)} />,
  };
}

function FavoriteNotice({ retry, refresh }: { retry?: number; refresh: () => void }) {
  const { t } = useI18n();
  return <div role="status" className="mt-3 flex items-center gap-2 rounded-lg bg-[var(--warning-soft)] p-3 text-sm text-[var(--warning)]">
    <span>{t("browse.failed")} {retry ? t("browse.retry", { seconds: retry }) : ""}</span>
    {!retry && <IconButton icon="refresh" label={t("common.retry")} onClick={refresh} />}
  </div>;
}

export function FavoriteAction({ value, title, onClick }: {
  value: boolean | undefined; title: string; onClick: () => void;
}) {
  const { t } = useI18n();
  const label = t(value === undefined ? "browse.unknown" : value ? "mods.card.favorited" : "mods.card.favorite");
  return <IconButton icon={value === undefined ? "help" : value ? "bookmarkCheck" : "bookmark"}
    label={label} tooltip={`${label} · ${title}`} pressed={value} onClick={onClick} />;
}
