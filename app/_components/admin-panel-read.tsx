import { IconButton } from "./ui/icon-button";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { useI18n } from "../_lib/i18n-provider";

type ReadState<T> = {
  path?: string;
  token?: string;
  value?: T;
  error?: unknown;
};

export function usePanelRead<T>(path: string, token?: string, normalize?: (value: T) => T) {
  const [state, setState] = useState<ReadState<T>>({});
  const pending = useRef<AbortController | null>(null);
  const active = useRef<{ path: string; token?: string } | null>(null);
  useLayoutEffect(() => {
    active.current = { path, token };
    return () => { active.current = null; pending.current?.abort(); };
  }, [path, token]);

  const refresh = useCallback(async () => {
    if (!token || active.current?.path !== path || active.current.token !== token) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setState(current => ({ path, token, value: current.path === path && current.token === token ? current.value : undefined }));
    try {
      const data = await apiRequest<T>(path, { signal: controller.signal }, token);
      if (path === "/api/v1/admin/permissions") {
        type Page = { roles: unknown[]; permissionVersion?: number; hasMore?: boolean; nextCursor?: string; limit?: number };
        const first = data as Page;
        let page = first;
        const seen = new Set<string>();
        while (page.hasMore) {
          if (!page.nextCursor || seen.has(page.nextCursor)) throw new Error("Invalid role continuation");
          seen.add(page.nextCursor);
          const query = new URLSearchParams({ cursor: page.nextCursor, limit: String(first.limit || 50) });
          if (first.permissionVersion) query.set("permissionVersion", String(first.permissionVersion));
          page = await apiRequest<Page>(path + "?" + query, { signal: controller.signal }, token);
          if (page.permissionVersion !== first.permissionVersion) throw new Error("Role dictionary changed");
          first.roles.push(...page.roles);
        }
      }
      if (data == null) throw new Error("Missing panel data");
      const value = normalize ? normalize(data) : data;
      if (!controller.signal.aborted) setState({ path, token, value });
    } catch (error) {
      if (!controller.signal.aborted) setState(current => ({ path, token, value: current.path === path && current.token === token ? current.value : undefined, error }));
    }
  }, [normalize, path, token]);

  useEffect(() => {
    void refresh();
    return () => {
      pending.current?.abort();
    };
  }, [refresh]);
  return { ...(state.path === path && state.token === token ? state : {} as ReadState<T>), refresh };
}

export function ReadStatus({ error, retry }: { error?: unknown; retry: () => void }) {
  const { t } = useI18n();
  if (!error) return <p role="status" className="p-3 text-sm text-[var(--muted)]">{t("common.loading")}</p>;
  return <div role="alert" className="surface flex flex-wrap items-center gap-3 p-3 text-sm">
    <span>{apiErrorMessage(error, t, t("common.loadFailed"))}</span>
    <IconButton icon="refresh" label={t("common.retry")} onClick={retry} />
  </div>;
}
