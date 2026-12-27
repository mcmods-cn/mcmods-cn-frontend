"use client";

import { PickerDialog } from "./picker-dialog";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { apiRequest } from "../_lib/api";
import { clearAuth, retryAuthentication, signOutCurrentBrowserSession, type AuthSnapshot, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { realtimeQueryCoordinator, realtimeQueryKeys } from "../_lib/realtime-query-cache.mts";
import { SitePresence } from "./site-presence";
import { BackendStatusBanner } from "./backend-status-banner";
import { RealtimeBridge } from "./realtime-bridge";
import type { UnreadSummary } from "./header-account";
import { SiteHeader } from "./site-header";
import { SiteFooter } from "./site-footer";

type SiteShellProps = {
  children: React.ReactNode;
};

export function SiteShell({ children }: SiteShellProps) {
  const pathname = usePathname();
  const { t } = useI18n();
  const admin = pathname === "/admin" || pathname?.startsWith("/admin/");
  const auth = useAuthSnapshot();
  if (auth.logoutStatus && pathname !== "/login") return <main><h1 className="sr-only">{t("user.title")}</h1><AuthenticationRecovery auth={auth} /></main>;
  return (
    <>
      <AuthenticationRecovery auth={auth} />
      <SitePresence />
      <RealtimeBridge routeEvent={realtimeQueryCoordinator.routeRealtimeEvent} />
      {admin ? <><BackendStatusBanner />{children}</> : (
        <div className="flex min-h-screen flex-col">
          <HeaderWithUnread />
          {/* Routes own the main landmark. Keep sticky headers and footers in normal flow. */}
          <div className="min-w-0 flex-1">{children}</div>
          <SiteFooter />
        </div>
      )}
      <SiteNoticeDialog />
    </>
  );
}

function AuthenticationRecovery({ auth: { error, retryAt, logoutStatus } }: { auth: AuthSnapshot }) {
  const { t } = useI18n();
  const [retryReady, setRetryReady] = useState(false);
  useEffect(() => {
    if (!error || !retryAt) return;
    let cancelled = false;
    let timer = 0;
    const check = () => {
      if (cancelled) return;
      const remaining = retryAt - Date.now();
      if (remaining <= 0) setRetryReady(true);
      else timer = window.setTimeout(check, Math.min(remaining, 2_147_000_000));
    };
    queueMicrotask(() => { if (!cancelled) { setRetryReady(false); check(); } });
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [error, retryAt]);
  if (logoutStatus) {
    const pending = logoutStatus === "pending" || logoutStatus === "checking";
    const check = logoutStatus === "check" || logoutStatus === "choose";
    const key = {
      pending: "site.logoutPending", checking: "common.loading", retry: "site.logoutUnconfirmed",
      revoked: "site.logoutRevoked", check: "site.logoutCheckHelp", choose: "site.logoutCheckHelp",
      source: "site.logoutOriginalTab",
    }[logoutStatus];
    return <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] bg-[var(--panel)] p-4" role="status">
      <span>{t(key)}</span>
      {pending || logoutStatus === "source" ? null : <button className="button-secondary focus-ring" type="button" onClick={() => void clearAuth()}>{t(check ? "site.logoutCheck" : "common.retry")}</button>}
      {logoutStatus === "choose" && <button className="button-secondary focus-ring" type="button" onClick={() => void signOutCurrentBrowserSession()}>{t("site.logoutBrowserSession")}</button>}
      <Link className="text-link focus-ring" href="/login">{t("common.login")}</Link>
    </div>;
  }
  if (!error) return null;
  const wait = Boolean(retryAt) && !retryReady;
  return <div className="border-b border-[var(--warning)] bg-[var(--panel)] p-3" role="status">{t("site.authTemporarilyUnavailable")} <button className="button-secondary focus-ring" disabled={wait} type="button" onClick={() => void retryAuthentication()}>{t("common.retry")}</button></div>;
}

type SiteNotice = { message: string; title?: string; tone?: "danger" | "success" | "info" };

function SiteNoticeDialog() {
  const { t } = useI18n();
  const [notice, setNotice] = useState<SiteNotice | null>(null);
  const titleId = useId();
  const messageId = useId();
  useEffect(() => {
    const receive = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (detail && typeof detail.message === "string") setNotice(detail as SiteNotice);
    };
    window.addEventListener("mcmods-site-notice", receive);
    return () => window.removeEventListener("mcmods-site-notice", receive);
  }, []);

  if (!notice) return null;
  const danger = notice.tone === "danger";
  return (
    <PickerDialog layout="panel" role="alertdialog" onDismiss={() => setNotice(null)} aria-labelledby={titleId} aria-describedby={messageId} className="surface fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-lg rounded-lg border border-[var(--line)] p-6 shadow-2xl backdrop:bg-black/45">
        <h2 id={titleId} className={`text-xl font-black ${danger ? "text-[var(--red)]" : ""}`}>{notice.title || t("common.notice")}</h2>
        <p id={messageId} className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[var(--muted)]">{notice.message}</p>
        <div className="mt-6 flex justify-end"><button className="button-primary focus-ring" type="button" onClick={() => setNotice(null)}>{t("common.close")}</button></div>
    </PickerDialog>
  );
}

function HeaderWithUnread() {
  const { token, user, generation } = useAuthSnapshot();
  const unreadScope = `${user?.id || "guest"}:${generation}`;
  const [unreadSnapshot, setUnreadSnapshot] = useState<{scope: string; data: UnreadSummary }>();
  const unread = unreadSnapshot?.scope === unreadScope ? unreadSnapshot.data : undefined;
  useEffect(() => {
    if (!token || !user) return;
    let cancelled = false;
    const queryKey = realtimeQueryKeys.unreadSummary(user.id);
    const load = (force = false) => {
      if (document.visibilityState !== "visible") return;
      void realtimeQueryCoordinator.readQuery(
        queryKey,
        () => apiRequest<UnreadSummary>("/api/v1/me/unread-summary", {}, token),
        { maxAgeMs: force ? 0 : 1_000 },
      )
        .then((result) => {
          if (!cancelled) setUnreadSnapshot({ scope: unreadScope, data: result });
        })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(() => load(true), 300_000);
    const unsubscribe = realtimeQueryCoordinator.subscribe(queryKey, load);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [token, unreadScope, user]);

  return <SiteHeader unread={unread} />;
}
