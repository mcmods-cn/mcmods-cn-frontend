import { isBackendUnavailable } from "./backend-status";

export type SiteNoticeTone = "danger" | "success" | "info";

export function notifySite(message: string, title?: string, tone: SiteNoticeTone = "info", source: "local" | "outage" = "local") {
  if (typeof window === "undefined" || (source === "outage" && isBackendUnavailable())) return;
  window.dispatchEvent(new CustomEvent("mcmods-site-notice", { detail: { message, title, tone } }));
}
