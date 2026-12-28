import { formatBytes } from "../_lib/oss-upload";
import { Badge } from "./ui/controls";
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
    <summary className="focus-ring min-h-11 cursor-pointer content-center text-sm font-bold">{t("admin.dashboard.systemState")}</summary>
    {open && (flags.value && !flags.error ? <div className="mt-3 flex flex-wrap gap-2">
      {Object.entries(flags.value).map(([key, enabled]) => <Badge key={key} tone={enabled ? "accent" : undefined}>{key} · {t(enabled ? "common.enabled" : "admin.disabled")}</Badge>)}
    </div> : <ReadStatus error={flags.error} retry={flags.refresh} />)}
  </details>;
}

type StorageObservation = {
  observedAt: string; basis: string; issuedBytes: number; pendingRawBytes: number; pendingDeletionBytes: number;
  multipartCeilingBytes: number; holdCount: number; oldestDueAt: string | null;
  oldestDeletionDueAt?: string | null; oldestRawDueAt?: string | null; oldestOrdinaryDueAt?: string | null;
  oldestMultipartDueAt?: string | null; oldestRawHoldAt?: string | null;
  locations: { locationId: string; reservedBytes: number; limitBytes: number; providerBytes: number | null;
    untrackedBytes: number | null; sizeConflicts: number | null; reconciledAt: string | null }[];
};

function StorageInventory({ token }: { token: string }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const inventory = usePanelRead<StorageObservation>("/api/v1/admin/infrastructure/oss-storage", open ? token : undefined);
  const value = inventory.value;
  const date = (time?: string | null) => time ? new Date(time).toLocaleString(locale) : "—";
  return <details className="mt-4 min-w-0 border-t border-[var(--line)] pt-2" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="focus-ring min-h-11 cursor-pointer content-center text-sm font-bold">{t("admin.dashboard.storage.details")}</summary>
    {open && (!value || inventory.error ? <ReadStatus error={inventory.error} retry={inventory.refresh} /> :
      <div className="grid min-w-0 gap-3 text-sm tabular-nums">
        <p>{date(value.observedAt)} · {value.basis}</p>
        <dl className="grid gap-2 sm:grid-cols-2">
          {(["issuedBytes", "pendingRawBytes", "pendingDeletionBytes", "multipartCeilingBytes"] as const).map(key =>
            <div key={key}><dt className="text-[var(--muted)]">{t("admin.dashboard.storage." + key)}</dt><dd>{formatBytes(value[key])}</dd></div>)}
        </dl>
        {value.locations.map(row => <div className="grid gap-1 border-t border-[var(--line)] pt-3" key={row.locationId}>
          <code className="wrap-anywhere">{row.locationId}</code>
          <p>{formatBytes(row.reservedBytes)} / {formatBytes(row.limitBytes)} · {row.reconciledAt ? new Date(row.reconciledAt).toLocaleString(locale) : "—"}</p>
          <p>{t("admin.dashboard.storage.provider")} {row.providerBytes == null ? "—" : formatBytes(row.providerBytes)} · {t("admin.dashboard.storage.untracked")} {row.untrackedBytes == null ? "—" : formatBytes(row.untrackedBytes)} · {t("admin.dashboard.storage.conflicts")} {row.sizeConflicts ?? "—"}</p>
        </div>)}
        <p>{t("admin.dashboard.storage.holds")} {value.holdCount} · {t("admin.dashboard.storage.oldest")} {date(value.oldestDueAt)}</p>
    <dl className="grid gap-2 sm:grid-cols-2">
      {(["oldestDeletionDueAt", "oldestRawDueAt", "oldestOrdinaryDueAt", "oldestMultipartDueAt", "oldestRawHoldAt"] as const).map(key =>
        value[key] && <div key={key}><dt className="text-[var(--muted)]">{t("admin.dashboard.storage." + key)}</dt><dd>{date(value[key])}</dd></div>)}
    </dl>
      </div>)}
  </details>;
}

export function AdminOverview({ token, canReadConfig }: { token: string; canReadConfig: boolean }) {
  const dashboard = usePanelRead<AdminDashboardData>("/api/v1/admin/dashboard", token);
  if (!dashboard.value) return <ReadStatus error={dashboard.error} retry={dashboard.refresh} />;
  return <AdminDashboardPanel initialData={dashboard.value} token={token} featureStatus={canReadConfig && <DashboardFeatures token={token} />}
    storageInventory={canReadConfig && <StorageInventory token={token} />} />;
}
