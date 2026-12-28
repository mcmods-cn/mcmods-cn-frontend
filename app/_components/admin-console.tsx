"use client";

import { AdminSidebar } from "./admin-sidebar";
import { Badge } from "./ui/controls";
import { useRouter } from "next/navigation";
import { AdminPageTitle, AdminDraftContext, adminURL, navigateAdmin, useAdminQuery, DraftState } from "./admin-navigation";
import { Activity, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { canAccessAdmin, clearAuth, hasPermission, retryAuthentication, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { AdminGateMessage, AdminNotice, AdminNoticeDialog } from "./admin-console-shared";

import { adminPanels, panelAccess, type PanelId } from "./admin-panels";

export function AdminConsole({ stickerLimits }: { stickerLimits: import("../_lib/sticker-preflight.mts").StickerLimits }) {
  const router = useRouter();
  const { t } = useI18n();
  const auth = useAuthSnapshot();
  const query = useAdminQuery();
  const requested = query.get("panel") ?? (query.has("project") ? "projects" : "overview");
  const activePanel = Object.hasOwn(adminPanels, requested) ? requested as PanelId : "overview";
  const grants = JSON.stringify([auth.loginRevision, auth.user?.id, auth.user?.permissionRules, auth.user?.roleCodes, auth.user?.projectAclVersion]);
  const [drafts, setDrafts] = useState(() => ({ scope: grants, user: auth.user, panels: {} as Partial<Record<PanelId, DraftState>> }));
  // Saving a permission node advances RBAC and temporarily invalidates every grant.
  // Keep only this non-secret form mounted and inert across its own refresh. Every
  // following node awaits continueVerifiedLogin, and changed grants replace the scope.
  const checkingCatalog = !!(auth.permissionsStale && !auth.error && auth.user && auth.token &&
    drafts.user?.id === auth.user.id && activePanel === "permission-list" && drafts.panels[activePanel]);
  const scope = checkingCatalog ? drafts.scope : grants;
  if (scope !== drafts.scope) setDrafts({ scope, user: auth.user, panels: {} });
  const [compact, setCompact] = useState(false);
  const [noticeDialog, setNoticeDialog] = useState<AdminNotice | null>(null);
  // Invalidate sensitive panels immediately, but wait for the authoritative
  // permission read before deciding whether to redirect or reopen read-only.
  const authReady = auth.ready && !auth.permissionsStale;
  const allowed = canAccessAdmin(auth.user);
  const visiblePanel = checkingCatalog || panelAccess(auth.user, activePanel).read ? activePanel : "overview";

  const selected = adminPanels[visiblePanel];
  const panels = drafts.scope === scope ? drafts.panels : {};
  const draft = panels[visiblePanel];
  if (!draft && drafts.scope === scope) {
    setDrafts({ scope, user: auth.user, panels: { ...panels, [visiblePanel]: new DraftState(
      ["mail", "nats", "auth", "users", "oss-config", "ai-providers", "reports", "anti-abuse", "mod-import-settings", "yggdrasil"].includes(visiblePanel),
    ) } });
  }
  const address = adminURL(visiblePanel, query);
  const requestedAddress = adminURL(activePanel, query);
  const currentAddress = useRef(address);
  useEffect(() => {
    if (!authReady || !allowed || !auth.token) return;
    currentAddress.current = address;
    if (location.pathname === "/admin" && location.pathname + location.search !== address) {
      navigateAdmin(visiblePanel, Object.fromEntries(new URL(address, location.origin).searchParams), true);
    }
  }, [address, allowed, auth.token, authReady, visiblePanel]);

  function hasDrafts() {
    return Object.values(panels).some(item => item === draft ? item.dirty : item.retained);
  }

  function leave() {
    if (draft?.dirty && !window.confirm(t(draft.sensitive ? "admin.flow.discard" : "admin.flow.leave"))) return false;
    if (draft) draft.retained = draft.dirty && !draft.sensitive;
    setDrafts(current => ({ ...current, panels: Object.fromEntries(Object.entries(current.panels)
      .filter(([, item]) => item.retained)) }));
    return true;
  }

  useEffect(() => {
    function back(event: PopStateEvent) {
      if (location.pathname !== "/admin" || new URLSearchParams(location.search).get("panel") !== visiblePanel) {
        if (location.pathname === "/admin" ? !leave() : !confirmExit()) {
          event.stopImmediatePropagation();
          history.pushState(null, "", currentAddress.current);
        }
      }
    }
    function warn(event: BeforeUnloadEvent) {
      if (hasDrafts()) event.preventDefault();
    }
    window.addEventListener("popstate", back, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("popstate", back, true);
      window.removeEventListener("beforeunload", warn);
    };
  });

  useEffect(() => {
    function handlePermissionDenied(event: Event) {
      const detail = event instanceof CustomEvent ? event.detail : null;
      const message = typeof detail?.message === "string" ? detail.message : "";
      setNoticeDialog({
        title: t("admin.permissionDeniedTitle"),
        message: message || t("admin.permissionDeniedBody"),
        tone: "danger",
      });
    }
    function handleAdminNotice(event: Event) {
      const detail = event instanceof CustomEvent ? event.detail : null;
      const message = typeof detail?.message === "string" ? detail.message : "";
      if (!message) return;
      const title = typeof detail?.title === "string" ? detail.title : t("admin.noticeTitle");
      const tone = detail?.tone === "danger" ? "danger" : "info";
      setNoticeDialog({ title, message, tone });
    }
    window.addEventListener("mcmods-permission-denied", handlePermissionDenied);
    window.addEventListener("mcmods-admin-notice", handleAdminNotice);
    return () => {
      window.removeEventListener("mcmods-permission-denied", handlePermissionDenied);
      window.removeEventListener("mcmods-admin-notice", handleAdminNotice);
    };
  }, [t]);

  useEffect(() => {
    if (!authReady || auth.logoutStatus) return;
    if (!auth.token) {
      router.replace("/login?next=" + encodeURIComponent(requestedAddress));
      return;
    }
    if (!allowed) {
      router.replace("/");
      return;
    }
  }, [requestedAddress, allowed, auth.token, auth.logoutStatus, authReady, router]);

  function confirmExit() {
    return !hasDrafts() || window.confirm(t("admin.flow.discard"));
  }

  function logout() {
    if (confirmExit()) void clearAuth();
  }

  const noticeModal = (
    <AdminNoticeDialog
      notice={noticeDialog}
      onClose={() => setNoticeDialog(null)}
    />
  );

  if ((!authReady && !checkingCatalog) || !auth.token) {
    return (
      <>
        {auth.error ? <div role="alert" className="surface mx-auto my-8 max-w-lg space-y-3 p-5">
          <p>{t("common.loadFailed")}</p>
          <button type="button" className="button-secondary" onClick={() => void retryAuthentication()}>{t("common.retry")}</button>
        </div> : <AdminGateMessage text={t("admin.checkingAuth")} />}
        {noticeModal}
      </>
    );
  }

  if (!allowed && !checkingCatalog) {
    return (
      <>
        <AdminGateMessage text={t("admin.noPermissionReturning")} />
        {noticeModal}
      </>
    );
  }

  return (
    <main className="admin-console" data-compact={compact} inert={checkingCatalog} aria-busy={checkingCatalog}>
      <a className="admin-skip" href="#admin-title">{t("adminUI.skip")}</a>
      {auth.user && <AdminSidebar user={auth.user} panel={visiblePanel} compact={compact} setCompact={setCompact}
        confirmExit={confirmExit} logout={logout} select={panel => {
          if (panel === visiblePanel) return true;
          if (!leave()) return false;
          navigateAdmin(panel);
          return true;
        }} />}
      <section className="admin-workspace" aria-labelledby="admin-title">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h1 id="admin-title" tabIndex={-1}>{t(selected.title)}</h1>
            {draft && <DirtyIndicator state={draft} />}
          </div>
          {auth.user && <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            <strong>{auth.user.username}</strong>
            <Badge>{auth.user.roleCodes.length
              ? t("adminUI.assigned") + " · " + auth.user.roleCodes.join(", ")
              : t(hasPermission(auth.user, "admin.*") ? "editorFlow.adminGrant" : "editorFlow.directGrant")}</Badge>
          </div>}
        </header>

          {(Object.keys(panels) as PanelId[]).map(panel => {
            const state = panels[panel]!;
            const access = panelAccess(auth.user, panel);
            if (!access.read && !(checkingCatalog && panel === activePanel)) return null;
            const entry = adminPanels[panel];
            return <Activity key={scope + panel} mode={panel === visiblePanel ? "visible" : "hidden"}>
              <AdminDraftContext.Provider value={state}>
                <div className="min-w-0" hidden={checkingCatalog}>
                  <AdminPageTitle value={t(entry.title)}>
                    {entry.render({ stickerLimits, user: checkingCatalog ? drafts.user : auth.user, token: auth.token, access, title: t(entry.title) })}
                  </AdminPageTitle>
                </div>
              </AdminDraftContext.Provider>
            </Activity>;
          })}
      </section>
      {noticeModal}
    </main>
  );
}

function DirtyIndicator({ state }: { state: DraftState }) {
  const { t } = useI18n();
  const dirty = useSyncExternalStore(state.subscribe, () => state.dirty, () => false);
  return dirty ? <Badge tone="warning" role="status">{t("adminUI.draft")}</Badge> : null;
}
