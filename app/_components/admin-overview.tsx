import { useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { AdminDashboardPanel, type AdminDashboardData } from "./admin-dashboard-panel";
import { ReadStatus, usePanelRead } from "./admin-panel-read";

function readFeatures(value: Record<string, boolean>) {
  if (typeof value !== "object" || Array.isArray(value) || Object.values(value).some(flag => typeof flag !== "boolean")) {
    throw new Error("Invalid dashboard feature flags");
  }
  return value;
}

function DashboardFeatures({ token }: { token: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const flags = usePanelRead("/api/v1/admin/config/features", open ? token : undefined, readFeatures);
  return <details className="surface rounded-xl p-4" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="focus-ring cursor-pointer text-sm font-black">{t("admin.dashboard.systemState")}</summary>
    {open && (flags.value && !flags.error ? <div className="mt-3 flex flex-wrap gap-2">
      {Object.entries(flags.value).map(([key, enabled]) => <span key={key} className={`max-w-full rounded-full px-2.5 wrap-anywhere py-1 text-xs font-bold ${enabled ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}><span aria-hidden="true">{enabled ? "✓" : "×"}</span> {key} · {t(enabled ? "common.enabled" : "admin.disabled")}</span>)}
    </div> : <ReadStatus error={flags.error} retry={flags.refresh} />)}
  </details>;
}

export function AdminOverview({ token, canReadConfig }: { token: string; canReadConfig: boolean }) {
  const dashboard = usePanelRead<AdminDashboardData>("/api/v1/admin/dashboard", token);
  if (!dashboard.value) return <ReadStatus error={dashboard.error} retry={dashboard.refresh} />;
  return <AdminDashboardPanel initialData={dashboard.value} token={token} featureStatus={canReadConfig && <DashboardFeatures token={token} />} />;
}
