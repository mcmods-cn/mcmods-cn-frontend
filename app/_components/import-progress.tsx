"use client";

import { useI18n } from "../_lib/i18n-provider";
import type { ModExportUploadProgress } from "../_lib/mod-export-api";
import { formatBytes } from "../_lib/oss-upload";

export function ImportProgress({ label, percent, upload }: { label: string; percent: number; upload?: ModExportUploadProgress }) {
  const { t } = useI18n();
  const details = upload?.phase === "uploading" && upload.totalBytes
    ? t("mods.exportImport.uploadStats", {
      loaded: formatBytes(upload.loadedBytes || 0),
      total: formatBytes(upload.totalBytes),
      speed: formatBytes(upload.bytesPerSecond || 0),
      eta: formatUploadETA(upload.etaSeconds) || t("editorFlow.calculating"),
    })
    : "";
  return <div className="mt-4"><div className="flex justify-between gap-3 text-sm font-bold"><span>{label}</span><span>{percent}%</span></div>{details ? <p className="mt-1 text-xs text-[var(--muted)]">{details}{upload?.multipart ? ` · ${t("mods.exportImport.multipartMode")}` : ""}{upload?.retryCount ? ` · ${t("mods.exportImport.retrying", { count: upload.retryCount })}` : ""}{upload?.stalled ? ` · ${t("mods.exportImport.stalled")}` : ""}</p> : null}<div className="mt-2 h-2 overflow-hidden rounded bg-[var(--panel-subtle)]"><div className="h-full bg-[var(--accent)] transition-[width]" style={{ width: `${percent}%` }} /></div></div>;
}

function formatUploadETA(seconds?: number) {
  if (seconds===undefined || !Number.isFinite(seconds) || seconds<0) return "";
  const total=Math.ceil(seconds);
  return total<60 ? total+"s" : Math.floor(total/60)+"m "+total%60+"s";
}
