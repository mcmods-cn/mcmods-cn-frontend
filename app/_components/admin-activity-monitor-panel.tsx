"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { type ActivityEvent } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import { AdminPanel, Field, PanelState, formatDateTime } from "./admin-community-fields";
import { activityActions, activityObjectTypes } from "../_lib/activity-filters";

export function ActivityMonitorPanel({ token }: { token: string }) {
  const { t } = useI18n();
  const [items, setItems] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [offset, setOffset] = useState(0);
  const [filters, setFilters] = useState({
    userId: "",
    action: "",
    objectType: "",
    objectPublicId: "",
    from: "",
    to: "",
  });
  const [appliedFilters, setAppliedFilters] = useState(filters);
  const pageSize = 100;

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setItems([]);
    setFailure(null);
    try {
      const query = new URLSearchParams({ limit: String(pageSize), offset: String(offset) });
      if (appliedFilters.userId.trim()) query.set("userId", appliedFilters.userId.trim());
      if (appliedFilters.action) query.set("action", appliedFilters.action);
      if (appliedFilters.objectType) query.set("objectType", appliedFilters.objectType);
      if (appliedFilters.objectPublicId.trim()) query.set("objectPublicId", appliedFilters.objectPublicId.trim());
      if (appliedFilters.from) query.set("from", new Date(appliedFilters.from).toISOString());
      if (appliedFilters.to) query.set("to", new Date(appliedFilters.to).toISOString());
      const response = await apiRequest<{ items: ActivityEvent[] }>(
        `/api/v1/admin/activity?${query.toString()}`,
        { signal },
        token,
      );
      if (!signal.aborted) setItems(response.items);
    } catch (error) {
      if (!signal.aborted) setFailure(error);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [appliedFilters, offset, token]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [attempt, load]);

  function submit(event: FormEvent) {
    event.preventDefault();
    setAppliedFilters(filters);
    setOffset(0);
  }

  return (
    <AdminPanel title={t("admin.community.activity")} description={t("admin.community.activityDescription")}>
      <form className="grid gap-3 border-b border-[var(--line)] pb-5 lg:grid-cols-4" onSubmit={submit}>
        <Field label={t("admin.community.userId")}>
          <input
            className="field"
            value={filters.userId}
            onChange={(event) => setFilters({ ...filters, userId: event.target.value })}
          />
        </Field>
        <Field label={t("admin.community.action")}>
          <select
            className="field"
            value={filters.action}
            onChange={(event) => setFilters({ ...filters, action: event.target.value })}
          >
            <option value="">{t("common.all")}</option>
            {activityActions.map((value) => (
              <option key={value} value={value}>
                {t(`admin.community.actions.${value}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("admin.community.objectType")}>
          <select
            className="field"
            value={filters.objectType}
            onChange={(event) => setFilters({ ...filters, objectType: event.target.value })}
          >
            <option value="">{t("common.all")}</option>
            {activityObjectTypes.map((value) => (
              <option key={value} value={value}>
                {t(`admin.community.objects.${value}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("admin.community.objectPublicId")}>
          <input
            className="field font-mono"
            value={filters.objectPublicId}
            onChange={(event) => setFilters({ ...filters, objectPublicId: event.target.value })}
          />
        </Field>
        <Field label={t("admin.community.from")}>
          <input
            className="field"
            type="datetime-local"
            value={filters.from}
            onChange={(event) => setFilters({ ...filters, from: event.target.value })}
          />
        </Field>
        <Field label={t("admin.community.to")}>
          <input
            className="field"
            type="datetime-local"
            value={filters.to}
            onChange={(event) => setFilters({ ...filters, to: event.target.value })}
          />
        </Field>
        <div className="flex items-end gap-2 lg:col-span-2">
          <button className="button-primary focus-ring" type="submit">
            {t("common.search")}
          </button>
          <button
            className="button-secondary focus-ring"
            type="button"
            onClick={() => {
              const cleared = { userId: "", action: "", objectType: "", objectPublicId: "", from: "", to: "" };
              setFilters(cleared);
              setAppliedFilters(cleared);
              setOffset(0);
            }}
          >
            {t("common.clear")}
          </button>
        </div>
      </form>

      <div className="mt-5 overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--line)] text-[var(--muted)]">
              <th className="px-3 py-3">{t("admin.community.time")}</th>
              <th className="px-3 py-3">{t("admin.community.user")}</th>
              <th className="px-3 py-3">{t("admin.community.action")}</th>
              <th className="px-3 py-3">{t("admin.community.objectType")}</th>
              <th className="px-3 py-3">{t("admin.community.objectPublicId")}</th>
              <th className="px-3 py-3">{t("admin.community.markdownAddedBytes")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr className="border-b border-[var(--line)] align-top" key={item.id}>
                <td className="px-3 py-3 whitespace-nowrap">{formatDateTime(item.occurredAt)}</td>
                <td className="px-3 py-3">
                  <span className="font-bold">{item.username || t("admin.community.anonymous")}</span>
                  {item.userId ? <span className="block text-xs text-[var(--muted)]">UID {item.userId}</span> : null}
                </td>
                <td className="px-3 py-3">{item.actionName || item.action}</td>
                <td className="px-3 py-3">{item.objectTypeName || item.objectType}</td>
                <td className="px-3 py-3 font-mono text-xs">{item.objectPublicId || "-"}</td>
                <td className="px-3 py-3">{item.markdownAddedBytes.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {loading ? <PanelState>{t("common.loading")}</PanelState> : null}
        {failure ? <div role="alert" className="flex items-center justify-center gap-3 py-6">
          <span>{apiErrorMessage(failure, t, t("admin.community.loadFailed"))}</span>
          <button className="button-secondary focus-ring" type="button" onClick={() => setAttempt(value => value + 1)}>{t("common.retry")}</button>
        </div> : null}
        {!loading && !failure && items.length === 0 ? <PanelState>{t("admin.community.noActivity")}</PanelState> : null}
      </div>
      <div className="mt-4 flex items-center justify-between">
        <span className="text-sm text-[var(--muted)]">
          {items.length > 0 ? t("admin.community.activityRange", { start: offset + 1, end: offset + items.length }) : null}
        </span>
        <div className="flex gap-2">
          <button
            className="button-secondary focus-ring"
            disabled={offset === 0 || loading}
            type="button"
            onClick={() => setOffset(Math.max(0, offset - pageSize))}
          >
            {t("common.previous")}
          </button>
          <button
            className="button-secondary focus-ring"
            disabled={items.length < pageSize || loading}
            type="button"
            onClick={() => setOffset(offset + pageSize)}
          >
            {t("common.next")}
          </button>
        </div>
      </div>
    </AdminPanel>
  );
}
