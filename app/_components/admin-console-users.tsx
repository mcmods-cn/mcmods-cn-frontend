"use client";

import { PasswordInput } from "./ui/password-input";

import { UserAvatar } from "./user-avatar";
import { Icon } from "./ui/icon";
import { loadPublicUserCard } from "../_lib/user-api";
import { formatCountryDisplay, getCountry } from "../_lib/countries.mts";
import { Badge, Button, Input, Select, Textarea } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
import { CompactLocaleTabs } from "./ui/compact-locale-tabs";
import { aiTranslationTaskTypes, runAITranslationTask } from "../_lib/admin-ai-tasks";
import { FormEvent, type ReactNode, use, useEffect, useId, useRef, useState } from "react";
import { CatalogPagination } from "./catalog-list-ui";
import { commitOverrides } from "../_lib/i18n-provider";
import { balanceAfterRead, pendingEdit } from "../_lib/editor-state.mts";
import { AdminPanelHeading, updateAdminQuery, useAdminDirty, useAdminFormDraft, useAdminLanguage, useAdminQuery } from "./admin-navigation";
import { usePickerDialog, keepFocusInDialog } from "./picker-dialog-focus";
import { usePanelRead, ReadStatus } from "./admin-panel-read";
import { submitAdminIntent } from "../_lib/verified-intent";
import { ApiError, apiRequest } from "../_lib/api";
import { apiErrorMessage } from "../_lib/api-error.mts";
import { translationProgress } from "../_lib/translation-progress.mts";
import { loadTranslationKeys } from "../_lib/admin-translation-resources.mts";
import { loadLocaleDictionary, readMessage } from "../_lib/locale-dictionaries.mts";
import { hasSameI18nPlaceholders, readI18nOverride, validI18nOverride } from "../_lib/i18n-message.mts";
import { Locale, supportedLocales, useI18n } from "../_lib/i18n-provider";
import { AdminUserBalance, AdminUserDetails, EmptyState, InlineMessage, PanelShell, PermissionCatalog, User, cleanError, formatDateTime, notifyAdminNotice } from "./admin-console-shared";

const userStatuses = ["active", "banned", "system", "disabled", "deleted"];

function AdminUserRow({ user, token, canReadPermissions, inspect }: {
  user: User; token: string; canReadPermissions: boolean; inspect: () => void;
}) {
  const { locale, t } = useI18n();
  const row = useRef<HTMLButtonElement>(null);
  const [avatar, setAvatar] = useState<string>();
  const [grants, setDirect] = useState<User["directPermissions"]>();
  const direct = user.directPermissions ?? grants;
  const [unavailable, setUnavailable] = useState(false);
  const id = user.publicId || user.id;
  const roles = user.roleCodes?.length ? user.roleCodes : (user.roles ?? []).map(role =>
    typeof role === "string" ? role : role.name || role.code);
  // The paged endpoint omits avatars and grants. Resolve only visible rows,
  // never use the private diagnostics endpoint or infer access from a name.
  useEffect(() => {
    if (!row.current || (user.avatarUrl !== undefined && (!canReadPermissions || user.directPermissions))) return;
    const controller = new AbortController();
    const { signal } = controller;
    const observer = new IntersectionObserver(entries => {
      if (signal.aborted || !entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      if (user.avatarUrl === undefined && user.status !== "deleted") {
        void loadPublicUserCard(id, "admin", signal, token).then(card => {
          if (!signal.aborted && card.id === id) setAvatar(card.avatarUrl);
        }).catch(() => { /* Keep the initial for an unavailable profile. */ });
      }
      if (canReadPermissions && !user.directPermissions) {
        void apiRequest<{ directPermissions: User["directPermissions"] }>(
          "/api/v1/admin/users/" + encodeURIComponent(id) + "/permissions", { signal, cache: "no-store" }, token,
        ).then(result => {
          if (!signal.aborted) {
            if (Array.isArray(result.directPermissions)) setDirect(result.directPermissions);
            else setUnavailable(true);
          }
        }).catch(() => { if (!signal.aborted) setUnavailable(true); });
      }
    });
    observer.observe(row.current);
    return () => { observer.disconnect(); controller.abort(); };
  }, [canReadPermissions, id, token, user.avatarUrl, user.directPermissions, user.status]);

  const name = user.displayName?.trim() || user.username;
  const tone = user.status === "active" ? "accent" : user.status === "banned" ? "danger" : user.status === "disabled" ? "warning" : undefined;
  const dot = tone === "accent" ? "bg-[var(--success)]" : tone === "danger" ? "bg-[var(--danger)]" : tone === "warning" ? "bg-[var(--warning)]" : "bg-[var(--muted)]";
  const email = user.email ? Array.from(user.email)[0] + "***" : "—";
  return <button type="button" ref={row} onClick={inspect} aria-haspopup="dialog"
    className="focus-ring grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 rounded-lg border border-[var(--line)] p-3 text-left text-sm tabular-nums hover:bg-[var(--panel-subtle)] xl:grid-cols-[minmax(0,1.2fr)_auto_minmax(0,1fr)_minmax(0,1.1fr)_auto]">
    <span className="flex min-w-0 items-center gap-3">
      <span className="relative inline-flex shrink-0" aria-hidden="true">
        <UserAvatar username={name} avatarUrl={user.avatarUrl ?? avatar} />
        <span className={"absolute right-0 bottom-0 size-3 rounded-full border-2 border-[var(--panel)] " + dot} />
      </span>
      <span className="grid min-w-0 gap-0.5">
        <strong className="wrap-anywhere">{name}</strong>
        <span className="wrap-anywhere text-xs text-[var(--muted)]">@{user.username} · UID {id}</span>
      </span>
    </span>
    <Badge tone={tone}>{userStatuses.includes(user.status) ? t("admin." + user.status) : user.status}</Badge>
    <span className="col-span-full flex min-w-0 flex-wrap items-center gap-1 xl:col-span-1">
      {roles.map(role => <Badge key={role}>{role}</Badge>)}
      {direct?.length ? <Badge className="text-[var(--blue)]">{t("admin.directPermissions")} · {direct.length}</Badge>
        : !roles.length && <span className="text-xs text-[var(--muted)]">
          {direct ? t("admin.noRoleAssigned") : canReadPermissions && !unavailable ? t("common.loading") : t("admin.grantsUnknown")}
        </span>}
    </span>
    <span className="col-span-full grid min-w-0 gap-0.5 wrap-anywhere text-xs text-[var(--muted)] xl:col-span-1">
      <span><span className="sr-only">{t("admin.email")} </span>{email}</span>
      <span>{t("admin.registeredAt")} <time dateTime={user.createdAt}>{formatDateTime(user.createdAt, locale)}</time></span>
    </span>
    <Icon name="right" size={16} className="col-start-3 row-start-1 text-[var(--muted)] xl:col-start-5" />
  </button>;
}

function UsersPanelV2({
  search, loading, failed, canReadPermissions, page, previous, next,
  catalog,
  token,
  users,
  refreshUsers,
  canCreateUsers,
  canDiagnose,
  canReadBalances,
  canAdjustBalances,
  canAssignInitialRoles,
}: {
  search: ReactNode; loading: boolean; failed: boolean; canReadPermissions: boolean;
  page: number; previous?: () => void; next?: () => void;
  catalog: PermissionCatalog;
  token: string;
  users: User[];
  refreshUsers: () => Promise<void>;
  canCreateUsers: boolean;
  canDiagnose: boolean;
  canReadBalances: boolean;
  canAdjustBalances: boolean;
  canAssignInitialRoles: boolean;
}) {
  const { t } = useI18n();
  const filter = useAdminQuery("users").get("status") ?? "";
  const status = userStatuses.includes(filter) ? filter : "";
  const filtered = status ? users.filter(user => user.status === status) : users;
  const [creating, setCreating] = useState(false);
  const createDialog = useRef<HTMLDialogElement>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const passwordId = useId();
  const [showPassword, setShowPassword] = useState(false);
  const createDraft = useAdminFormDraft();
  const createPending = useRef(false);
  const [message, setMessage] = useState("");
  const [selection, setSelectedUserDetails] = useState<{ data: AdminUserDetails; request: AbortController; statusSaved: boolean } | null>(null);
  const selectedUserDetails = selection?.data;
  const [detailsLoading, setDetailsLoading] = useState(false);
  const detailRequest = useRef<AbortController | null>(null);
  useEffect(() => () => detailRequest.current?.abort(), []);

  async function openUserDetails(userID: string) {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setSelectedUserDetails(null);
    setDetailsLoading(true);
    try {
      const details = await apiRequest<AdminUserDetails>(`/api/v1/admin/users/${userID}`, { signal: controller.signal }, token);
      if (details.user.id !== userID) throw new Error(t("admin.userDetailsLoadFailed"));
      if (!controller.signal.aborted) setSelectedUserDetails({ data: details, request: controller, statusSaved: false });
    } catch (error) {
      if (!controller.signal.aborted) notifyAdminNotice(cleanError(error), t("admin.userDetailsLoadFailed"), "danger");
    } finally {
      if (!controller.signal.aborted) setDetailsLoading(false);
    }
  }

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreateUsers || createPending.current) return;
    createPending.current = true;
    setCreating(true);
    setMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const roles = canAssignInitialRoles
      ? String(form.get("roles") ?? "").split(",").map((role) => role.trim()).filter(Boolean)
      : [];
    const payload = {
      username: String(form.get("username") ?? "").trim(),
      email: String(form.get("email") ?? "").trim(),
      password: String(form.get("password") ?? ""),
      status: String(form.get("status") ?? "active"),
      ...(roles.length ? { roles } : {}),
    };
    try {
      await apiRequest<User>("/api/v1/admin/users", { method: "POST", body: JSON.stringify(payload) }, token);
      formElement.reset();
      createDialog.current?.close();
      setCreateOpen(false);
      setMessage(t("admin.userCreated"));
      try { await refreshUsers(); } catch (error) {
        setMessage(`${t("admin.userCreated")} ${cleanError(error)}`);
      }
    } catch (error) {
      setMessage(cleanError(error));
    } finally {
      createPending.current = false;
      setCreating(false);
    }
  }

  return (
    <PanelShell title={t("admin.userList")}>
      <div className="flex flex-wrap items-end gap-2">
        {search}
        {canCreateUsers && <button className="button-secondary focus-ring ml-auto" type="button" onClick={() => {
          setMessage("");
          setCreateOpen(true);
          createDialog.current?.showModal();
        }}>{t("admin.createUser")}</button>}
      </div>
      <div className="my-3 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap" role="group" aria-label={t("admin.status")}>
        {["", ...userStatuses].map(value => <button type="button" key={value} aria-pressed={status === value}
          className="button-secondary min-h-9 min-w-0 px-2 py-1 text-xs wrap-anywhere aria-pressed:border-[var(--accent)] sm:px-3"
          onClick={() => updateAdminQuery({ status: value || undefined })}>
          {value ? t("admin." + value) : t("common.all")}
        </button>)}
      </div>
      {canCreateUsers ? <>
        {!createOpen && message && <InlineMessage text={message} />}
        <dialog ref={createDialog} className="surface m-auto max-h-[90dvh] w-[min(46rem,92vw)] rounded-xl p-3 text-[var(--foreground)] backdrop:bg-black/50"
          aria-label={t("admin.createUser")} onKeyDown={event => keepFocusInDialog(event)}
          onCancel={event => { if (creating) event.preventDefault(); }} onClose={() => { setShowPassword(false); setCreateOpen(false); }}>
        <IconButton icon="close" className="mb-3" label={t("common.close")} disabled={creating} onClick={() => createDialog.current?.close()} />
        <fieldset disabled={!createOpen || creating} className="min-w-0">
        <form className="mb-5 grid gap-3 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-4" {...createDraft} onSubmit={createUser}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">{t("admin.createUser")}</h3>
          <button className="button-primary focus-ring" disabled={creating} type="submit">
            {creating ? t("admin.saving") : t("admin.createUser")}
          </button>
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          <label className="text-sm font-semibold">
            {t("admin.username")}
            <input className="field mt-2" name="username" autoComplete="off" spellCheck={false} placeholder="steve…" required />
          </label>
          <label className="text-sm font-semibold">
            {t("admin.email")}
            <input className="field mt-2" name="email" autoComplete="off" spellCheck={false} inputMode="email" placeholder="name@example.com…" required type="email" />
          </label>
          <div className="grid content-start gap-2">
            <label className="text-sm font-semibold" htmlFor={passwordId}>{t("admin.initialPassword")}</label>
            <PasswordInput id={passwordId} minLength={8} name="password" required autoComplete="new-password"
              visible={showPassword} onToggle={() => setShowPassword(value => !value)} />
          </div>
        </div>
        <div className="grid gap-3 lg:grid-cols-[180px_1fr]">
          <label className="text-sm font-semibold">
            {t("admin.status")}
            <select className="field mt-2" defaultValue="active" name="status">
              <option value="active">{t("admin.active")}</option>
              <option value="banned">{t("admin.banned")}</option>
              <option value="deleted">{t("admin.deleted")}</option>
            </select>
          </label>
          {canAssignInitialRoles ? <label className="text-sm font-semibold">
            {t("admin.roleList")}
            <input className="field mt-2" list="create-user-role-options" name="roles" />
          </label> : null}
        </div>
        {canAssignInitialRoles ? <datalist id="create-user-role-options">
          {catalog.roles.map((role) => (
            <option key={role.code} value={role.code} />
          ))}
        </datalist> : null}
        {createOpen && message && <p role="alert" className="text-[var(--danger)]" tabIndex={-1} ref={node => { node?.focus(); }}>{message}</p>}
        </form>
        </fieldset>
        </dialog>
      </> : null}
      {loading ? <ReadStatus retry={refreshUsers} /> : failed && !users.length ? null : !filtered.length ? (
        <EmptyState text={t("admin.noUsers")} />
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-2">
          {filtered.map(user => <AdminUserRow key={user.id} user={user} token={token} canReadPermissions={canReadPermissions}
            inspect={() => void openUserDetails(user.id)} />)}
        </div>
      )}
      {(previous || next) && <div className="mt-3 flex flex-wrap items-center justify-end gap-2 text-xs tabular-nums">
        <span className="mr-auto text-[var(--muted)]">{t("admin.statusPageHint")}</span>
        <Button disabled={loading || !previous} onClick={previous}>{t("common.previous")}</Button>
        <span aria-current="page">{page}</span>
        <Button disabled={loading || !next} onClick={next}>{t("common.next")}</Button>
      </div>}
      {detailsLoading ? <UserDetailsLoadingDialog onClose={() => {
        detailRequest.current?.abort();
        setDetailsLoading(false);
      }} /> : null}
      {selectedUserDetails ? (
        <AdminUserDetailsDialog
          key={selectedUserDetails.user.id}
          details={selectedUserDetails}
          canDiagnose={canDiagnose}
          lifetime={selection.request.signal}
          statusSaved={selection.statusSaved}
          canWriteStatus={canCreateUsers}
          canReadBalances={canReadBalances}
          canAdjustBalances={canAdjustBalances}
          token={token}
          onClose={() => { detailRequest.current?.abort(); setSelectedUserDetails(null); }}
          onStatusChanged={async status => {
            const request = selection.request;
            const userID = selectedUserDetails.user.id;
            const update = (data: AdminUserDetails) => setSelectedUserDetails(current =>
              current?.request === request && !request.signal.aborted ? { request, data, statusSaved: true } : current);
            update({ ...selectedUserDetails, user: { ...selectedUserDetails.user, status } });
            void refreshUsers();
            const data = await apiRequest<AdminUserDetails>(`/api/v1/admin/users/${userID}`, { signal: request.signal }, token);
            if (data.user.id !== userID || data.user.status !== status) throw new Error(t("admin.userDetailsLoadFailed"));
            update(data);
          }}
        />
      ) : null}
    </PanelShell>
  );
}

function UserDetailsLoadingDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const dialog = usePickerDialog(true);
  return <dialog ref={dialog} className="surface m-auto rounded-lg p-5 text-[var(--foreground)] backdrop:bg-black/50" aria-label={t("admin.loadingUserDetails")}
    onKeyDown={keepFocusInDialog} onCancel={onClose}>
    <p role="status">{t("admin.loadingUserDetails")}</p>
    <button className="button-secondary focus-ring mt-3" type="button" onClick={onClose}>{t("common.cancel")}</button>
  </dialog>;
}

function AdminUserDetailsDialog({
  details,
  lifetime,
  statusSaved,
  token,
  canWriteStatus,
  canDiagnose,
  canReadBalances,
  canAdjustBalances,
  onClose,
  onStatusChanged,
}: {
  details: AdminUserDetails;
  lifetime: AbortSignal;
  statusSaved: boolean;
  canWriteStatus: boolean;
  canDiagnose: boolean;
  canReadBalances: boolean;
  canAdjustBalances: boolean;
  token: string;
  onClose: () => void;
  onStatusChanged: (status: User["status"]) => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const user = details.user;
  const [status, setStatus] = useState(user.status);
  const [savedStatus, setSavedStatus] = useState(user.status);
  const [balanceDirty, setBalanceDirty] = useState(false);
  const dirty = status !== savedStatus || balanceDirty;
  useAdminDirty(dirty);
  function dismiss() {
    if (!dirty || window.confirm(t("common.discardChangesConfirm"))) onClose();
  }
  const [savingStatus, setSavingStatus] = useState(false);
  const dialog = usePickerDialog(true);
  const [diagnostics, setDiagnostics] = useState<Partial<AdminUserDetails> & { email: string }>();
  const [purpose, setPurpose] = useState("");
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  async function diagnose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canDiagnose || reading || lifetime.aborted) return;
    setReading(true);
    setError("");
    try {
      const result = await apiRequest<Partial<AdminUserDetails> & { email: string }>("/api/v1/admin/users/" + user.id + "/diagnostics",
        { method: "POST", cache: "no-store", signal: lifetime, body: JSON.stringify({ purpose }) }, token);
      if (!lifetime.aborted) setDiagnostics(result);
    } catch (error) {
      if (!lifetime.aborted) setError(cleanError(error));
    } finally { setReading(false); }
  }

  async function saveStatus() {
    if (!canWriteStatus || savingStatus || status === savedStatus) return;
    setSavingStatus(true);
    try {
      await apiRequest(`/api/v1/admin/users/${user.id}/status`, { method: "PUT", body: JSON.stringify({ status }) }, token);
      if (lifetime.aborted) return;
      setSavedStatus(status);
      await onStatusChanged(status);
    } catch (error) {
      if (!lifetime.aborted) setError(cleanError(error));
    } finally {
      setSavingStatus(false);
    }
  }

  return (
    <dialog ref={dialog} className="m-auto w-[min(64rem,94vw)] max-w-none rounded-lg bg-transparent text-[var(--foreground)] backdrop:bg-black/50"
      aria-labelledby="admin-user-details-title" onKeyDown={keepFocusInDialog} onCancel={event => { event.preventDefault(); dismiss(); }}>
      <section
        className="surface flex max-h-[calc(100vh-2rem)] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-[var(--line)] shadow-2xl"

      >
        <header className="flex items-start justify-between gap-4 border-b border-[var(--line)] px-5 py-4">
          <div>
            <p className="text-sm font-semibold text-[var(--muted)]">UID {user.id}</p>
            <h2 id="admin-user-details-title" className="text-xl font-bold">{user.username}</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">{user.email}</p>
          </div>
          <button className="focus-ring grid h-10 w-10 shrink-0 place-items-center rounded-md text-xl hover:bg-[var(--panel-subtle)]" title={t("common.close")} type="button" onClick={dismiss}>
            ×
          </button>
        </header>

        <div className="min-h-0 overflow-y-auto">
          {error && <p role="alert" className="p-3">{error}</p>}
          {statusSaved && !error && status === user.status && <p role="status" className="px-5">{t("admin.userStatusSaved")}</p>}
          {canWriteStatus && <section className="flex flex-wrap items-end gap-3 border-b border-[var(--line)] px-5 py-4">
            <label className="min-w-52 text-sm font-semibold">{t("admin.status")}
              <select className="field mt-2" disabled={savingStatus} value={status} onChange={(event) => setStatus(event.target.value)}>
                <option value="active">{t("admin.active")}</option>
                <option value="banned">{t("admin.banned")}</option>
                <option value="disabled">{t("admin.disabled")}</option>
                <option value="deleted">{t("admin.deleted")}</option>
              </select>
            </label>
            <button className="button-primary focus-ring" disabled={savingStatus || status === savedStatus} type="button" onClick={() => void saveStatus()}>{savingStatus ? t("admin.saving") : t("common.save")}</button>
          </section>}
          <section className="grid gap-x-8 gap-y-4 px-5 py-5 sm:grid-cols-2 lg:grid-cols-3">
            <UserDetailValue label={t("admin.status")} value={user.status} />
            <UserDetailValue label={t("admin.registeredAt")} value={formatDateTime(user.createdAt)} />

            <UserDetailValue label={t("admin.timezone")} value={details.timezone || "-"} />
            <UserDetailValue label={t("admin.primaryLanguage")} value={details.primaryLanguage || "-"} />
            <UserDetailValue label={t("admin.secondaryLanguage")} value={details.secondaryLanguage || "-"} />

            <UserDetailValue label={t("admin.emailVerified")} value={user.emailVerified ? t("common.yes") : t("common.no")} />
            <UserDetailValue label={t("admin.oauthBound")} value={details.oauthProviders?.length > 0 ? details.oauthProviders.join(", ") : t("common.no")} />

          </section>

          {canDiagnose && <form className="grid gap-2 p-4" onSubmit={diagnose}>
            <label>{t("admin.flow.purpose")}<input required className="field" value={purpose} onChange={event => {
              setDiagnostics(undefined);
              setPurpose(event.target.value);
            }} disabled={reading} /></label>
            <button type="submit" className="button-secondary focus-ring" disabled={reading || new TextEncoder().encode(purpose.trim()).length < 3 || new TextEncoder().encode(purpose).length > 500}>{t("admin.flow.diagnostics")}</button>
            {diagnostics && <>
              <UserDetailValue label={t("admin.email")} value={diagnostics.email} />
              <UserDetailValue label={t("admin.selectedCountry")} value={selectedCountryLabel(diagnostics.country, locale)} />
              <UserDetailValue label={t("admin.registrationIp")} value={diagnostics.registrationIp || "-"} />
              <UserDetailValue label={t("admin.registrationLocation")} value={formatUserLocation(diagnostics.registrationCountryCode, diagnostics.registrationCity)} />
              <UserDetailValue label={t("admin.lastLoginAt")} value={formatDateTime(diagnostics.lastLogin?.at)} />
              <UserDetailValue label={t("admin.lastLoginIp")} value={diagnostics.lastLogin?.ip || "-"} />
              <UserDetailValue label={t("admin.lastLoginLocation")} value={formatUserLocation(diagnostics.lastLogin?.countryCode, diagnostics.lastLogin?.city)} />
              <UserDetailValue label={t("admin.lastLoginDevice")} value={diagnostics.lastLogin?.userAgent || "-"} wide />
            </>}
          </form>}

          {canReadBalances && <AdminUserBalanceEditor onDirty={setBalanceDirty} token={token} userID={user.id} canWrite={canAdjustBalances} />}

          <section className="border-t border-[var(--line)] px-5 py-5">
            <h3 className="font-bold">{t("admin.roleList")}</h3>
            <div className="mt-3 flex flex-wrap gap-2">
              {(user.roleCodes ?? []).length > 0 ? (user.roleCodes ?? []).map((role) => (
                <span key={role} className="rounded-md bg-[var(--panel-subtle)] px-2.5 py-1 font-mono text-xs">{role}</span>
              )) : <span className="text-sm text-[var(--muted)]">{t("admin.noRoleAssigned")}</span>}
            </div>
          </section>

          <section className="border-t border-[var(--line)] px-5 py-5">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h3 className="font-bold">{t("admin.rootPermissions")}</h3>
                <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.rootPermissionsHint")}</p>
              </div>
              <span className="text-sm text-[var(--muted)]">{t("admin.permissionCount", { count: (details.rootPermissions ?? []).length })}</span>
            </div>
            {(details.rootPermissions ?? []).length === 0 ? (
              <p className="mt-4 text-sm text-[var(--muted)]">{t("admin.noRootPermissions")}</p>
            ) : (
              <div className="mt-4 max-h-80 overflow-auto rounded-lg border border-[var(--line)]">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead className="sticky top-0 bg-[var(--panel)] text-[var(--muted)]">
                    <tr>
                      <th className="border-b border-[var(--line)] px-3 py-2">{t("admin.permissionCode")}</th>
                      <th className="border-b border-[var(--line)] px-3 py-2">{t("admin.permissionValue")}</th>
                      <th className="border-b border-[var(--line)] px-3 py-2">{t("admin.permissionSource")}</th>
                      <th className="border-b border-[var(--line)] px-3 py-2">{t("admin.permissionPriority")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(details.rootPermissions ?? []).map((permission) => (
                      <tr key={permission.code}>
                        <td className="border-b border-[var(--line)] px-3 py-2 font-mono">{permission.code}</td>
                        <td className={`border-b border-[var(--line)] px-3 py-2 font-mono font-bold ${permission.allow ? "text-[var(--accent)]" : "text-red-600"}`}>
                          {String(permission.allow)}
                        </td>
                        <td className="border-b border-[var(--line)] px-3 py-2 font-mono text-xs">{permission.source === "user" ? t("admin.directUserPermission") : permission.source}</td>
                        <td className="border-b border-[var(--line)] px-3 py-2">{permission.priority >= 1_000_000_000 ? t("admin.highestPriority") : permission.priority}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </section>
    </dialog>
  );
}

function AdminUserBalanceEditor({ token, userID, canWrite, onDirty }: { token: string; userID: string; canWrite: boolean; onDirty: (value: boolean) => void }) {
  const { locale, t } = useI18n();
  const [balances, setBalances] = useState<AdminUserBalance[]>([]);
  const [currencyCode, setCurrencyCode] = useState("");
  const [mode, setMode] = useState<"set" | "adjust">("set");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  const selected = balances.find((item) => item.code === currencyCode);
  const [reviewed, setReviewed] = useState(false);
  const [reconcile, setReconcile] = useState<{ code: string; conflict?: number }>();
  const changed = saving || !!reason || (!!amount && amount !== (mode === "set" ? String(selected?.balance) : ""));
  useEffect(() => { onDirty(changed); }, [changed, onDirty]);

  useEffect(() => {
    let cancelled = false;
    void apiRequest<{ items: AdminUserBalance[] }>(`/api/v1/admin/users/${userID}/balances`, {}, token)
      .then((result) => {
        if (cancelled) return;
        const items = result.items ?? [];
        setReadError(null);
        setBalances(items);
        const form = balanceAfterRead(items, reconcile?.code);
        setCurrencyCode(form.code);
        setAmount(form.amount);
      })
      .catch((error) => {
        if (!cancelled) setReadError(error);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [attempt, reconcile, token, userID]);

  async function saveBalance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || saving || loading || readError || !reason.trim() || !amount.trim() || !currencyCode) return;
    const parsedAmount = Number(amount);
    if (!selected || !Number.isSafeInteger(parsedAmount) || (mode === "adjust" ? parsedAmount === 0 : parsedAmount < 0 || parsedAmount > 1e14) || new TextEncoder().encode(reason.trim()).length > 500) {
      notifyAdminNotice(t("admin.invalidBalanceAmount"), t("admin.noticeTitle"), "danger");
      return;
    }
    setSaving(true);
    try {
      const result = await submitAdminIntent<{ balance: number }>(token, `/api/v1/admin/users/${userID}/balances`, {
        currencyCode, mode, amount: parsedAmount, reason: reason.trim(), ...(mode === "set" && { expectedBalance: selected.balance }),
      });
      setBalances((current) => current.map((item) => item.code === currencyCode ? { ...item, balance: result.balance } : item));
      setAmount(mode === "set" ? String(result.balance) : "");
      setReason("");
      notifyAdminNotice(t("admin.userBalanceSaved"));
    } catch (error) {
      if (error instanceof ApiError && ["BALANCE_CHANGED", "RECEIPT_ARCHIVED"].includes(error.code ?? "")) {
        setAmount("");
        const archived = error.code === "RECEIPT_ARCHIVED";
        if (archived) setReason("");
        setReviewed(false);
        setReconcile({ code: currencyCode, conflict: archived ? undefined : selected.balance });
        setLoading(true);
        if (archived) {
          notifyAdminNotice(t("social.archived"));
          return;
        }
      }
      notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="border-t border-[var(--line)] px-5 py-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-bold">{t("admin.userBalances")}</h3>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.userBalancesHint")}</p>
        </div>
        {selected ? <strong className="rounded-lg bg-[var(--panel-subtle)] px-4 py-2 text-lg tabular-nums">{new Intl.NumberFormat(locale).format(selected.balance)} {selected.code}</strong> : null}
      </div>
      {!loading && !readError && !reviewed && reconcile && reconcile.code === selected?.code &&
        <p role="status" className="mt-2 text-sm font-semibold tabular-nums">{reconcile.conflict === undefined
          ? t("social.archived") : t("admin.flow.remote") + " · " + selected.code + " " + reconcile.conflict + " → " + selected.balance}</p>}
      {loading ? <p className="mt-4 text-sm text-[var(--muted)]">{t("common.loading")}</p> : readError ? (
        <div role="alert" className="mt-4 flex items-center gap-3">
          <span>{apiErrorMessage(readError, t, t("admin.userBalancesLoadFailed"))}</span>
          <IconButton icon="refresh" label={t("common.retry")} onClick={() => { setLoading(true); setAttempt(value => value + 1); }} />
        </div>
      ) : balances.length === 0 ? <p className="mt-4 text-sm text-[var(--muted)]">{t("admin.noActiveCurrencies")}</p> : (
        <form className="mt-4 grid items-end gap-3 xl:grid-cols-[minmax(0,1fr)_140px_minmax(0,1fr)_minmax(0,2fr)_auto]" onChange={() => setReviewed(true)} onSubmit={saveBalance}>
          <label className="text-sm font-semibold">{t("admin.currency")}
            <select className="field mt-2" disabled={saving} value={currencyCode} onChange={(event) => {
              const nextCode = event.target.value;
              setCurrencyCode(nextCode);
              const nextBalance = balances.find((item) => item.code === nextCode)?.balance ?? 0;
              setAmount(mode === "set" ? String(nextBalance) : "");
            }}>
              {!selected && <option value="" disabled>{t("admin.currency")}</option>}
            {balances.map((item) => <option key={item.publicId} value={item.code}>{item.name || item.code} ({item.code})</option>)}
            </select>
          </label>
          {canWrite && <fieldset className="contents" disabled={saving}>
          <label className="text-sm font-semibold">{t("admin.balanceMode")}
            <select className="field mt-2" value={mode} onChange={(event) => {
              const nextMode = event.target.value as "set" | "adjust";
              setMode(nextMode);
              setAmount(nextMode === "set" ? String(selected?.balance ?? 0) : "");
            }}>
              <option value="set">{t("admin.setBalance")}</option>
              <option value="adjust">{t("admin.adjustBalance")}</option>
            </select>
          </label>
          <label className="text-sm font-semibold">{mode === "set" ? t("admin.targetBalance") : t("admin.balanceDelta")}
            <input className="field mt-2" required step="1" type="number" value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <label className="text-sm font-semibold">{t("admin.adjustmentReason")}
            <input className="field mt-2" maxLength={500} required value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <button className="button-primary focus-ring self-end" disabled={saving || !selected || !amount.trim() || !reason.trim()} type="submit">{saving ? t("admin.saving") : t("common.save")}</button>
          </fieldset>}
        </form>
      )}
    </section>
  );
}

function UserDetailValue({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2 lg:col-span-3" : ""}>
      <p className="text-xs font-semibold text-[var(--muted)]">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold">{value}</p>
    </div>
  );
}

function selectedCountryLabel(value: string | undefined, locale: Locale) {
  const country = value && getCountry(value);
  return country ? `${formatCountryDisplay(country.code, locale)} (${country.code})` : value || "-";
}

function formatUserLocation(countryCode?: string, city?: string) {
  return [countryCode, city].filter(Boolean).join(" / ") || "-";
}

function SystemNotificationPanel({ token }: { token: string }) {
  const { locale, t } = useI18n();
  const [initial] = useState(locale);
  const [sourceLocale, setSourceLocale] = useAdminLanguage(initial);
  const panelId = useId();
  const [drafts, setDrafts] = useState<Partial<Record<Locale, NotificationTemplateTranslation>>>({});
  const { title = "", body = "" } = drafts[sourceLocale] ?? {};
  function change(patch: Partial<NotificationTemplateTranslation>) {
    setDrafts(previous => ({ ...previous, [sourceLocale]: { title, body, ...patch } }));
  }
  const [sendEmail, setSendEmail] = useState(false);
  const publishPending = useRef(false);
  const [publishing, setPublishing] = useState(false);

  useAdminDirty(sendEmail || Object.values(drafts).some(draft => !!(draft?.title || draft?.body)));
  const preview = [t("admin.flow.email"), sourceLocale, title, body].join("\n");

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (publishPending.current || (sendEmail && !window.confirm(preview))) return;
    publishPending.current = true;
    setPublishing(true);
    try {
      const receipt = await submitAdminIntent<{ queued: boolean; taskId: string }>(token, "/api/v1/admin/notifications", { title, body, sourceLocale, sendEmail });
      if (!receipt.queued || !receipt.taskId) throw new Error(t("common.loadFailed"));
      setSendEmail(false);
      change({ title: "", body: "" });
      notifyAdminNotice(t("admin.notifications.queued"));
    } catch (error) {
      notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      publishPending.current = false;
      setPublishing(false);
    }
  }

  return (
    <section className="surface rounded-lg p-5">
      <div className="mb-5">
        <AdminPanelHeading className="text-xl font-bold">{t("admin.notifications.title")}</AdminPanelHeading>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.notifications.description")}</p>
      </div>
      <form onSubmit={publish}>
        <fieldset disabled={publishing} className="grid min-w-0 grid-cols-1 gap-4">
          <p className="text-sm text-[var(--muted)]">{t("adminUI.sourceOnly")}</p>
          <CompactLocaleTabs panelId={panelId} label={t("admin.notifications.sourceLanguage")} value={sourceLocale}
            disabled={publishing} defaultLocale={initial} onChange={setSourceLocale}
            locales={supportedLocales.map(item => ({ ...item, complete: !!(drafts[item.code]?.title.trim() && drafts[item.code]?.body.trim()) }))}>
            <div className="grid gap-4" lang={sourceLocale}>
              <label className="grid gap-2 text-sm font-semibold">{t("admin.notifications.notificationTitle")}
                <Input name="title" maxLength={200} required value={title} onChange={event => change({ title: event.target.value })} />
              </label>
              <label className="grid gap-2 text-sm font-semibold">{t("admin.notifications.body")}
                <Textarea name="body" rows={6} maxLength={10000} required value={body} onChange={event => change({ body: event.target.value })} />
              </label>
            </div>
          </CompactLocaleTabs>
        <label className="flex items-start gap-3 rounded-lg border border-[var(--line)] p-4">
          <input checked={sendEmail} type="checkbox" onChange={(event) => setSendEmail(event.target.checked)} />
          <span>
            <span className="block font-semibold">{t("admin.notifications.sendEmail")}</span>
            <span className="mt-1 block text-sm text-[var(--muted)]">{t("admin.notifications.sendEmailDescription")}</span>
          </span>
        </label>
          <details open={sendEmail}><summary>{t("adminUI.preview")} · {sourceLocale}</summary>
            <p className="whitespace-pre-wrap p-3 [overflow-wrap:anywhere]">{sendEmail ? preview : [title, body].join("\n")}</p>
          </details>
          <div className="flex justify-end">
            <Button variant="primary" busy={publishing} type="submit">{t("admin.notifications.publish")}</Button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}

type NotificationTemplateTranslation = { title: string; body: string };

type NotificationTemplateDefinition = {
  version: number;
  code: string;
  translations: Record<string, NotificationTemplateTranslation>;
};

type LocaleConflict = NotificationTemplateDefinition & { locale: string };

function NotificationTemplatePanel({ token }: { token: string }) {
  const { locale, t } = useI18n();
  const [original, setOriginal] = useState<NotificationTemplateDefinition[]>([]);
  const [collision, setCollision] = useState<LocaleConflict>();
  const [repairs, setRepairs] = useState<NotificationTemplateDefinition[]>([]);
  function handleCollision(error: unknown) {
    if (!(error instanceof ApiError) || error.code !== "TEMPLATE_LOCALE_CONFLICT") return false;
    const value = error.details as LocaleConflict;
    if (!value?.code || !value.locale || !value.version || !value.translations) return false;
    setCollision(value);
    return true;
  }
  async function resolveCollision(item: LocaleConflict, choice: NotificationTemplateTranslation) {
    if (savePending.current) return;
    const edits = [...repairs];
    const index = edits.findIndex(row => row.code === item.code);
    const row = { code: item.code, version: item.version, translations: { ...edits[index]?.translations, [item.locale]: choice } };
    if (index === -1) edits.push(row); else edits[index] = row;
    savePending.current = true;
    setSaving(true);
    try {
      const data = await apiRequest<{ templates: NotificationTemplateDefinition[] }>("/api/v1/admin/config/notifications",
        { method: "PUT", body: JSON.stringify({ templates: edits }) }, token);
      setOriginal(data.templates);
      setTemplates(data.templates.map(template => {
        const local = changes.find(change => change.code === template.code);
        return local ? { ...template, translations: { ...template.translations, ...local.translations } } : template;
      }));
      setLoadedToken(token);
      setCollision(undefined);
      setRepairs([]);
      setLoadError("");
    } catch (error) {
      if (handleCollision(error)) setRepairs(edits);
      else notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }
  const [remote, setRemote] = useState<NotificationTemplateDefinition>();
  const [templates, setTemplates] = useState<NotificationTemplateDefinition[]>([]);
  const [sourceLocale, setSourceLocale] = useAdminLanguage("zh-CN", "source");
  const panelId = useId();
  const [targetLocale, setTargetLocale] = useAdminLanguage(locale === "zh-CN" ? "en-US" : locale);
  const selected = useAdminQuery("notification-templates").get("template");
  const index = Math.max(0, templates.findIndex(template => template.code === selected));
  const template = templates[index];
  const source = template?.translations?.[sourceLocale] ?? { title: "", body: "" };
  const target = template?.translations?.[targetLocale] ?? { title: "", body: "" };
  const changes = templates.flatMap(({ code, version, translations }) => {
    const prior = original.find(row => row.code === code)?.translations;
    const edited = Object.entries(translations).filter(([key, value]) => JSON.stringify(prior?.[key]) !== JSON.stringify(value));
    return edited.length ? [{ code, version, translations: Object.fromEntries(edited) }] : [];
  });
  useAdminDirty(changes.length > 0);
  const [loadedToken, setLoadedToken] = useState<string>();
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const savePending = useRef(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (loadedToken === token) return;
    apiRequest<{ templates: NotificationTemplateDefinition[] }>("/api/v1/admin/config/notifications", {}, token)
      .then((result) => {
        if (!Array.isArray(result.templates)) throw new Error("Invalid notification templates response");
        if (!cancelled) { setTemplates(result.templates); setOriginal(result.templates); setLoadedToken(token); setLoadError(""); }
      })
      .catch((error) => { if (!cancelled && !handleCollision(error)) setLoadError(cleanError(error)); });
    return () => { cancelled = true; };
  }, [loadAttempt, token, loadedToken]);

  function updateTemplate(index: number, language: string, field: keyof NotificationTemplateTranslation, value: string) {
    setTemplates((current) => current.map((template, templateIndex) => {
      if (templateIndex !== index) return template;
      const translation = template.translations?.[language] ?? { title: "", body: "" };
      return { ...template, translations: { ...template.translations, [language]: { ...translation, [field]: value } } };
    }));
  }

  async function save() {
    if (!changes.length || remote || loadedToken !== token || savePending.current) return;
    savePending.current = true;
    setSaving(true);
    try {
      const result = await apiRequest<{ templates: NotificationTemplateDefinition[] }>(
        "/api/v1/admin/config/notifications",
        { method: "PUT", body: JSON.stringify({ templates: changes }) },
        token,
      );
      setOriginal(result.templates);
      setTemplates(result.templates);
      notifyAdminNotice(t("admin.notificationTemplates.saved"));
    } catch (error) {
      if (handleCollision(error)) return;
      if (error instanceof ApiError && error.code === "TEMPLATE_VERSION_CONFLICT") {
        setRemote(error.details as NotificationTemplateDefinition);
        return;
      }
      notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }

  if (collision) return <section className="surface grid gap-4 p-5">
    <h2 className="text-xl font-bold">{t("admin.notificationTemplates.title")}</h2>
    <p role="alert">{t("admin.flow.templateConflict")} · {collision.code} · {collision.locale} · v{collision.version}</p>
    {Object.entries(collision.translations).filter(([key]) => key.replaceAll("_", "-").toLowerCase() === collision.locale.toLowerCase())
      .map(([key, value]) => <article key={key} className="grid gap-2 border-t border-[var(--line)] pt-3">
        <strong>{key} · {value.title}</strong>
        <p className="whitespace-pre-wrap wrap-anywhere">{value.body}</p>
        <button type="button" disabled={saving} className="button-secondary justify-self-start"
          onClick={() => void resolveCollision(collision, value)}>{t("common.save")} · {key}</button>
      </article>)}
  </section>;
  if (loadedToken !== token) return <section className="surface rounded-lg p-5" role="status"><p>{loadError || t("common.loading")}</p>{loadError ? <IconButton icon="refresh" label={t("common.retry")} onClick={() => { setLoadError(""); setLoadAttempt((value) => value + 1); }} /> : null}</section>;

  if (!template) return <p role="status">{t("admin.emptyTranslation")}</p>;
  return <fieldset disabled={saving} className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-prose"><AdminPanelHeading>{t("admin.notificationTemplates.title")}</AdminPanelHeading>
        <p className="text-sm text-[var(--muted)]">{t("admin.notificationTemplates.description")}</p></div>
      <Button variant="primary" busy={saving} disabled={!!remote} onClick={() => void save()}>{t("common.save")}</Button>
    </header>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="grid min-w-0 gap-2 text-sm font-semibold">{t("adminUI.template")}
        <Select name="template" value={template.code} onChange={event => updateAdminQuery({ template: event.target.value })}>
          {templates.map(row => <option key={row.code} value={row.code}>{row.code}{changes.some(change => change.code === row.code) ? " •" : ""}</option>)}
        </Select>
      </label>
      <label className="grid min-w-0 gap-2 text-sm font-semibold">{t("admin.notificationTemplates.sourceLanguage")}
        <Select name="source" value={sourceLocale} onChange={event => setSourceLocale(event.target.value as Locale)}>
          {supportedLocales.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
        </Select>
      </label>
    </div>
    <CompactLocaleTabs panelId={panelId} label={t("admin.notificationTemplates.targetLanguage")} value={targetLocale}
      defaultLocale="zh-CN" disabled={saving} onChange={setTargetLocale} locales={supportedLocales.map(item => {
        const text = template.translations?.[item.code];
        const complete = !!(text?.title.trim() && text.body.trim());
        const mismatch = complete && source.title && source.body && !hasSameI18nPlaceholders(source.title + source.body, text.title + text.body);
        return { ...item, complete: complete && !mismatch, error: mismatch ? t("adminUI.templateFields") : undefined };
      })}>
    <div className="grid min-w-0 grid-cols-1 gap-4">
    {remote && <div role="alert" className="p-3">
      {t("admin.flow.templateConflict")}
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap">{JSON.stringify(remote, null, 2)}</pre>
      <button type="button" className="button-secondary focus-ring" onClick={() => {
        const patch = changes.find(row => row.code === remote.code);
        setOriginal(current => current.map(row => row.code === remote.code ? remote : row));
        setTemplates(current => current.map(row => row.code === remote.code
          ? { ...remote, translations: { ...remote.translations, ...patch?.translations } } : row));
        setRemote(undefined);
      }}>{t("admin.compareGrant")}</button>
    </div>}
    <section className="surface grid min-w-0 grid-cols-1 gap-4 rounded-lg p-4">
      <div className={sourceLocale === targetLocale ? "grid gap-4" : "grid grid-cols-1 gap-4 lg:grid-cols-2"}>
        {sourceLocale !== targetLocale && <TemplateTranslationEditor column="source" language={sourceLocale} value={source} onChange={(field, value) => updateTemplate(index, sourceLocale, field, value)} />}
        <TemplateTranslationEditor column="target" language={targetLocale} value={target} onChange={(field, value) => updateTemplate(index, targetLocale, field, value)} />
      </div>
      <details><summary>{t("adminUI.preview")} · {targetLocale}</summary>
        <div lang={targetLocale} className="grid gap-2 whitespace-pre-wrap p-3 [overflow-wrap:anywhere]"><strong>{target.title}</strong>{target.body}</div>
      </details>
    </section>
    </div>
    </CompactLocaleTabs>
  </fieldset>;
}

function TemplateTranslationEditor({ column, language, value, onChange }: {
  column: "source" | "target"; language: Locale; value: NotificationTemplateTranslation;
  onChange: (field: keyof NotificationTemplateTranslation, value: string) => void;
}) {
  const { t } = useI18n();
  return <fieldset className="grid min-w-0 gap-3">
    <legend className="mb-3 font-semibold">{t(column === "source" ? "admin.notificationTemplates.sourceColumn" : "admin.notificationTemplates.targetColumn")} · {language}</legend>
    <label className="grid gap-2 text-sm">{t("admin.notificationTemplates.templateTitle")}
      <Input name={column + "Title"} lang={language} value={value.title} onChange={event => onChange("title", event.target.value)} />
    </label>
    <label className="grid gap-2 text-sm">{t("admin.notificationTemplates.templateBody")}
      <Textarea name={column + "Body"} lang={language} value={value.body} onChange={event => onChange("body", event.target.value)} />
    </label>
  </fieldset>;
}

type ReviewSettings = {
  blueprintCreate: boolean;
  blueprintEdit: boolean;
  serverCreate: boolean;
  tutorialCreate: boolean;
  tutorialEdit: boolean;
  issueCreate: boolean;
  issueEdit: boolean;
  newsCreate: boolean;
  newsEdit: boolean;
  discussionCreate: boolean;
  discussionEdit: boolean;
  changelogCreate: boolean;
  changelogEdit: boolean;
  modCreate: boolean;
  modEdit: boolean;
  modpackCreate: boolean;
  modpackEdit: boolean;
  pluginCreate: boolean;
  pluginEdit: boolean;
  mapCreate: boolean;
  mapEdit: boolean;
  resourcePackCreate: boolean;
  resourcePackEdit: boolean;
  shaderPackCreate: boolean;
  shaderPackEdit: boolean;
  datapackCreate: boolean;
  datapackEdit: boolean;
  addonCreate: boolean;
  addonEdit: boolean;
  authorCreate: boolean;
  authorEdit: boolean;
  teamCreate: boolean;
  teamEdit: boolean;
  modContentSectionCreate: boolean;
};

function ReviewSettingsPanel({ token, canWrite }: { token: string; canWrite: boolean }) {
  const { t } = useI18n();
  type Snapshot = ReviewSettings & { revision?: number };
  const read = usePanelRead<Snapshot>("/api/v1/admin/config/reviews", token);
  const [edits, setEdits] = useState<Partial<ReviewSettings>>({});
  const [baseline, setBaseline] = useState<Snapshot>();
  const [saving, setSaving] = useState(false);
  const original = baseline ?? read.value;
  const settings = original && { ...original, ...edits };
  const changed = Object.keys(edits).filter(key => edits[key as keyof ReviewSettings] !== original?.[key as keyof ReviewSettings]);
  useAdminDirty(changed.length > 0);
  async function save() {
    if (!canWrite || !settings || saving) return;
    setSaving(true);
    try {
      const { revision, ...switches } = settings;
      if (options.some(({ key }) => typeof switches[key] !== "boolean")) throw new Error(t("common.loadFailed"));
      setBaseline(await apiRequest<Snapshot>("/api/v1/admin/config/reviews", { method: "PUT", body: JSON.stringify({ ...switches, expectedRevision: revision ?? 0 }) }, token));
      setEdits({});
      notifyAdminNotice(t("admin.reviewSettings.saved"));
    } catch (error) {
      const current = error instanceof ApiError && error.code === "SETTINGS_CHANGED"
        ? (error.details as { current?: Snapshot })?.current : undefined;
      if (current && Number.isSafeInteger(current.revision)) {
        setBaseline(current);
        setEdits(Object.fromEntries(changed.map(key => [key, edits[key as keyof ReviewSettings]])));
      }
      notifyAdminNotice(current ? t("admin.ai.configConflict") : cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      setSaving(false);
    }
  }
  if (!settings) return <ReadStatus error={read.error} retry={read.refresh} />;
  const options: Array<{ key: keyof ReviewSettings; title: string; description: string }> = [
    { key: "blueprintCreate", title: t("admin.reviewSettings.blueprintCreate"), description: t("admin.reviewSettings.blueprintCreateDescription") },
    { key: "blueprintEdit", title: t("admin.reviewSettings.blueprintEdit"), description: t("admin.reviewSettings.blueprintEditDescription") },
    { key: "serverCreate", title: t("admin.reviewSettings.serverCreate"), description: t("admin.reviewSettings.serverCreateDescription") },
    { key: "tutorialCreate", title: t("admin.reviewSettings.tutorialCreate"), description: t("admin.reviewSettings.tutorialCreateDescription") },
    { key: "tutorialEdit", title: t("admin.reviewSettings.tutorialEdit"), description: t("admin.reviewSettings.tutorialEditDescription") },
    { key: "issueCreate", title: t("admin.reviewSettings.issueCreate"), description: t("admin.reviewSettings.issueCreateDescription") },
    { key: "issueEdit", title: t("admin.reviewSettings.issueEdit"), description: t("admin.reviewSettings.issueEditDescription") },
    { key: "newsCreate", title: t("admin.reviewSettings.newsCreate"), description: t("admin.reviewSettings.newsCreateDescription") },
    { key: "newsEdit", title: t("admin.reviewSettings.newsEdit"), description: t("admin.reviewSettings.newsEditDescription") },
    { key: "discussionCreate", title: t("admin.reviewSettings.discussionCreate"), description: t("admin.reviewSettings.discussionCreateDescription") },
    { key: "discussionEdit", title: t("admin.reviewSettings.discussionEdit"), description: t("admin.reviewSettings.discussionEditDescription") },
    { key: "changelogCreate", title: t("admin.reviewSettings.changelogCreate"), description: t("admin.reviewSettings.changelogCreateDescription") },
    { key: "changelogEdit", title: t("admin.reviewSettings.changelogEdit"), description: t("admin.reviewSettings.changelogEditDescription") },
    { key: "modCreate", title: t("admin.reviewSettings.modCreate"), description: t("admin.reviewSettings.modCreateDescription") },
    { key: "modEdit", title: t("admin.reviewSettings.modEdit"), description: t("admin.reviewSettings.modEditDescription") },
    { key: "modpackCreate", title: t("admin.reviewSettings.modpackCreate"), description: t("admin.reviewSettings.modpackCreateDescription") },
    { key: "modpackEdit", title: t("admin.reviewSettings.modpackEdit"), description: t("admin.reviewSettings.modpackEditDescription") },
    { key: "pluginCreate", title: t("admin.reviewSettings.pluginCreate"), description: t("admin.reviewSettings.pluginCreateDescription") },
    { key: "pluginEdit", title: t("admin.reviewSettings.pluginEdit"), description: t("admin.reviewSettings.pluginEditDescription") },
    { key: "mapCreate", title: t("admin.reviewSettings.mapCreate"), description: t("admin.reviewSettings.mapCreateDescription") },
    { key: "mapEdit", title: t("admin.reviewSettings.mapEdit"), description: t("admin.reviewSettings.mapEditDescription") },
    { key: "resourcePackCreate", title: t("admin.reviewSettings.resourcePackCreate"), description: t("admin.reviewSettings.resourcePackCreateDescription") },
    { key: "resourcePackEdit", title: t("admin.reviewSettings.resourcePackEdit"), description: t("admin.reviewSettings.resourcePackEditDescription") },
    { key: "shaderPackCreate", title: t("admin.reviewSettings.shaderPackCreate"), description: t("admin.reviewSettings.shaderPackCreateDescription") },
    { key: "shaderPackEdit", title: t("admin.reviewSettings.shaderPackEdit"), description: t("admin.reviewSettings.shaderPackEditDescription") },
    { key: "datapackCreate", title: t("admin.reviewSettings.datapackCreate"), description: t("admin.reviewSettings.datapackCreateDescription") },
    { key: "datapackEdit", title: t("admin.reviewSettings.datapackEdit"), description: t("admin.reviewSettings.datapackEditDescription") },
    { key: "addonCreate", title: t("admin.reviewSettings.addonCreate"), description: t("admin.reviewSettings.addonCreateDescription") },
    { key: "addonEdit", title: t("admin.reviewSettings.addonEdit"), description: t("admin.reviewSettings.addonEditDescription") },
    { key: "authorCreate", title: t("admin.reviewSettings.authorCreate"), description: t("admin.reviewSettings.authorCreateDescription") },
    { key: "authorEdit", title: t("admin.reviewSettings.authorEdit"), description: t("admin.reviewSettings.authorEditDescription") },
    { key: "teamCreate", title: t("admin.reviewSettings.teamCreate"), description: t("admin.reviewSettings.teamCreateDescription") },
    { key: "teamEdit", title: t("admin.reviewSettings.teamEdit"), description: t("admin.reviewSettings.teamEditDescription") },
    { key: "modContentSectionCreate", title: t("admin.reviewSettings.modContentSectionCreate"), description: t("admin.reviewSettings.modContentSectionCreateDescription") },
  ];
  const groups = Object.groupBy(options, option => option.key.replace(/(Create|Edit)$/, ""));
  return <section className="min-w-0 space-y-3">
    <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-[var(--panel)] p-3">
      <AdminPanelHeading className="text-xl font-bold">{t("admin.reviewSettings.title")}</AdminPanelHeading>
      <span role="status">{t("admin.flow.changed", { count: changed.length })}</span>
      <button className="button-primary focus-ring" disabled={!canWrite || saving || !changed.length} type="button"
        onClick={() => void save()}>{saving ? t("admin.saving") : t("common.save")}</button>
    </header>
    <p>{t("admin.reviewSettings.description")}</p>
    {Object.entries(groups).map(([name, group]) => <fieldset key={name} className="surface grid min-w-0 gap-2 p-2 sm:grid-cols-2">
      {group?.map(option => <label key={option.key} className="flex min-h-12 items-center gap-3 p-2">
        <input className="size-5 shrink-0" disabled={!canWrite || saving} type="checkbox" checked={settings[option.key]} onChange={event =>
          setEdits({ ...edits, [option.key]: event.target.checked })} />
        <span><strong>{option.title} {changed.includes(option.key) && t("admin.flow.unsaved")}</strong>
          <span className="block text-sm text-[var(--muted)]">{option.description}</span></span>
      </label>)}
    </fieldset>)}
  </section>;
}

function isResourceDataPageTranslationKey(key: string) {
  return key.startsWith("mods.detail.dataCategories.") || key.startsWith("mods.detail.dataDescriptions.");
}

const translationPageSize = 50;

function TranslationManagerPanel({ token, canTranslate }: { token: string; canTranslate: boolean }) {
  const {
    locale,
    t,
    overrides,
    getTranslationEditVersion,
    setTranslationsIfUnchanged,
    resetTranslation,
  } = useI18n();
  const [sourceLocale] = useAdminLanguage("zh-CN", "source");
  const panelId = useId();
  const [targetLocale] = useAdminLanguage(locale);
  const translationKeys = use(loadTranslationKeys());
  const sourceDictionary = use(loadLocaleDictionary(sourceLocale));
  const targetDictionary = use(loadLocaleDictionary(targetLocale));
  const sourceText = (key: string) => readI18nOverride(readMessage(sourceDictionary.default, key), overrides[sourceLocale], key) ?? readMessage(sourceDictionary.default, key) ?? key;
  const targetText = (key: string) => readI18nOverride(readMessage(targetDictionary.default, key), overrides[targetLocale], key) ?? readMessage(targetDictionary.ownMessages ?? targetDictionary.default, key) ?? "";
  const params = useAdminQuery("i18n");
  const query = params.get("q") ?? "";
  const missingOnly = params.get("missing") === "1";
  const page = Math.max(1, Number.parseInt(params.get("page") || "1", 10) || 1);
  const [editingKey, setEditingKey] = useState("");
  const [aiCompleting, setAICompleting] = useState(false);
  const completionGeneration = useRef(0);
  useEffect(() => () => { completionGeneration.current += 1; }, [token]);

  const [unsaved, setUnsaved] = useState<Record<string, string>>({});
  const keyword = query.trim().toLowerCase();
  const filteredKeys = translationKeys.filter((key) => {
    if (isResourceDataPageTranslationKey(key)) return false;
    if (!keyword && !missingOnly) return true;
    const local = unsaved[targetLocale + ":" + key];
    const targetOwn = local !== undefined && validI18nOverride(readMessage(targetDictionary.default, key), local) ? local : targetText(key);
    if (key === editingKey) return true;
    if (missingOnly && targetOwn.trim() !== "") return false;
    if (!keyword) return true;
    return (
      key.toLowerCase().includes(keyword) ||
      sourceText(key).toLowerCase().includes(keyword) ||
      targetOwn.toLowerCase().includes(keyword)
    );
  });

  const totalPages = Math.max(1, Math.ceil(filteredKeys.length / translationPageSize));
  const currentPage = Math.min(page, totalPages);
  const offset = (currentPage - 1) * translationPageSize;
  const pageKeys = filteredKeys.slice(offset, offset + translationPageSize);

  const [range, setRange] = useState("page");
  const [selected, setSelected] = useState<string[]>([]);
  const [editingValue, setEditingValue] = useState("");
  const [selectionLocale, setSelectionLocale] = useState(targetLocale);
  if (selectionLocale !== targetLocale) {
    setSelectionLocale(targetLocale);
    setSelected([]);
    setEditingKey("");
  }
  type Edit = { locale: Locale; key: string; value: string; base?: string };
  const [queue, setQueue] = useState<Record<string, Edit>>({});
  const [writing, setWriting] = useState(false);
  const batch = Object.keys(queue).length > 0 || writing;
  useAdminDirty(Object.keys(unsaved).length > 0);
  useEffect(() => {
    if (writing || !batch) return;
    const timer = window.setTimeout(async () => {
      setWriting(true);
      // Check only edited keys under the storage lock so independent locales can commit.
      for (const edits of Object.values(Object.groupBy(Object.values(queue), edit => edit.locale))) {
        if (!edits) continue;
        const saved = await commitOverrides(edits[0].locale,
          Object.fromEntries(edits.map(edit => [edit.key, edit.value])),
          Object.fromEntries(edits.map(edit => [edit.key, edit.base])));
        if (saved !== true) notifyAdminNotice(t(saved || "admin.ai.protectedEdits"));
        else setUnsaved(current => {
          const next = { ...current };
          for (const edit of edits) {
            const id = edit.locale + ":" + edit.key;
            if (next[id] === edit.value) delete next[id];
          }
          return next;
        });
        setQueue(current => {
          const next = { ...current };
          for (const edit of edits) {
            const id = edit.locale + ":" + edit.key;
            if (next[id] === edit) delete next[id];
            else if (next[id] && saved === true) next[id] = { ...next[id], base: edit.value };
          }
          return next;
        });
      }
      setWriting(false);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [batch, queue, writing, t]);

  function saveTranslation(key: string, value: string) {
    completionGeneration.current++;
    setEditingValue(value);
    const id = targetLocale + ":" + key;
    setUnsaved(current => ({ ...current, [id]: value }));
    const valid = validI18nOverride(readMessage(targetDictionary.default, key), value);
    setQueue(current => pendingEdit(current, id, valid ? {
      locale: targetLocale, key, value, base: current[id] ? current[id].base : overrides[targetLocale]?.[key],
    } : undefined));
  }
  const candidates = (range === "page" ? pageKeys : range === "selected" ? filteredKeys.filter(key => selected.includes(key)) : filteredKeys)
    .filter(key => unsaved[targetLocale + ":" + key] === undefined && targetText(key).trim() === "" && sourceText(key).trim() !== "")
    .slice(0, 100);

  const translationRequest = useRef<AbortController | null>(null);
  useEffect(() => () => translationRequest.current?.abort(), []);

  async function completeMissingTranslations() {
    if (!canTranslate || translationRequest.current) return;
    if (sourceLocale === targetLocale) {
      notifyAdminNotice(t("admin.ai.sameLanguage"), t("admin.noticeTitle"), "danger");
      return;
    }
    if (candidates.length === 0) {
      notifyAdminNotice(t("admin.ai.noMissingTranslations"));
      return;
    }
    const requestedGeneration = completionGeneration.current;
    const editVersion = getTranslationEditVersion();
    const sourceTexts = new Map(candidates.map((key) => [key, sourceText(key)]));
    const controller = new AbortController();
    translationRequest.current = controller;
    setAICompleting(true);
    try {
      const result = await runAITranslationTask(token, aiTranslationTaskTypes.i18n, {
        sourceLocale,
        targetLocale,
        items: candidates.map((key) => ({ key, text: sourceText(key) })),
      }, controller.signal);
      if (controller.signal.aborted) return;
      if (requestedGeneration !== completionGeneration.current || editVersion !== getTranslationEditVersion()) {
        notifyAdminNotice(t("admin.ai.protectedEdits"));
        return;
      }
      const translations: Record<string, string> = {};
      for (const item of result.items ?? []) {
        const value = item.text?.trim() ?? "";
        const source = sourceTexts.get(item.key);
        if (source && value && hasSameI18nPlaceholders(source, value)) translations[item.key] = value;
      }
      if (!Object.keys(translations).length) {
        notifyAdminNotice(t("admin.ai.noUsableTranslations"), t("admin.noticeTitle"), "danger");
        return;
      }
      const saved = await setTranslationsIfUnchanged(editVersion, targetLocale, translations);
      if (saved === true) {
        notifyAdminNotice(t("admin.ai.translationCompleted", { count: Object.keys(translations).length }));
      } else notifyAdminNotice(t(saved || "admin.ai.protectedEdits"));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (requestedGeneration === completionGeneration.current) notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      translationRequest.current = null;
      setAICompleting(false);
    }
  }

  return (
    <section className="surface rounded-lg">
      <div className="grid gap-3 border-b border-[var(--line)] p-4 lg:grid-cols-[1fr_220px]">
        <div>
          <h2 className="text-lg font-bold">{t("admin.translationManager")}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.i18nDesc")}</p>
        </div>
        <label className="text-sm font-semibold">
          {t("admin.sourceLanguage")}
          <select
            className="field mt-2"
            value={sourceLocale}
            onChange={(event) => { updateAdminQuery({ page: undefined, source: event.target.value }); }}
          >
            {supportedLocales.map((item) => (
              <option key={item.code} value={item.code}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="min-w-0 p-4">
      <CompactLocaleTabs panelId={panelId} label={t("admin.targetLanguage")} defaultLocale={sourceLocale} value={targetLocale}
        disabled={aiCompleting} onChange={code => { updateAdminQuery({ page: undefined, lang: code }); }}
        locales={supportedLocales.map(item => ({
          ...item, complete: translationProgress[item.code] === 100,
          hint: t("site.progress", { percent: translationProgress[item.code] }),
        }))}>
      <div className="border-b border-[var(--line)] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            className="field min-w-0 flex-1"
            value={query}
            onChange={(event) => { updateAdminQuery({ page: undefined, q: event.target.value }, true); }}
            type="search" name="translationSearch" aria-label={t("common.search")} placeholder="key…"
          />
          <label className="flex items-center gap-2 rounded-lg border border-[var(--line)] px-3 py-2 text-sm font-semibold">
            <input checked={missingOnly} type="checkbox" onChange={(event) => { updateAdminQuery({ page: undefined, missing: event.target.checked ? "1" : undefined }); }} />
            {t("admin.missingOnly")}
          </label>
          <select aria-label={t("admin.flow.range")} className="field max-w-full" value={range} onChange={event => setRange(event.target.value)}>
            {["page", "selected", "filtered"].map(name => <option key={name} value={name}>{t("admin.flow." + name)}</option>)}
          </select>
          <span>{t("admin.flow.candidate", { count: candidates.length })}</span>
          <button className="button-primary focus-ring whitespace-nowrap" disabled={!canTranslate || aiCompleting || !!batch} type="button" onClick={completeMissingTranslations}>
            {aiCompleting ? t("admin.ai.completingTranslation") : t("admin.ai.completeTranslation")}
          </button>
        </div>
      </div>

      <div className="max-h-[calc(100vh-18rem)] overflow-auto">
        <table className="w-full min-w-[960px] table-fixed text-left text-sm">
          <colgroup>
            <col className="w-64" />
            <col />
            <col />
            <col className="w-28" />
          </colgroup>
          <thead className="sticky top-0 bg-[var(--panel)] text-[var(--muted)]">
            <tr>
              <th className="border-b border-[var(--line)] px-4 py-3 align-bottom">{t("admin.translationKey")}</th>
              <th className="border-b border-[var(--line)] px-4 py-3 align-bottom">{t("admin.sourceText")}</th>
              <th className="border-b border-[var(--line)] px-4 py-3 align-bottom">{t("admin.targetText")}</th>
              <th className="whitespace-nowrap border-b border-[var(--line)] px-4 py-3 align-bottom">{t("common.edit")}</th>
            </tr>
          </thead>
          <tbody>
            {pageKeys.map((key) => {
              const baseTarget = readMessage(targetDictionary.default, key) ?? key;
              const target = targetText(key);
              const edited = target !== "" && target !== baseTarget;
                const invalid = !validI18nOverride(baseTarget, unsaved[targetLocale + ":" + key] ?? target) && (editingKey === key || unsaved[targetLocale + ":" + key] !== undefined);
              return (
                <tr key={key}>
                  <td className="break-all border-b border-[var(--line)] px-4 py-4 align-top font-mono text-xs leading-5"><label className="flex min-h-10 items-center gap-2"><input className="size-5 shrink-0" type="checkbox" checked={selected.includes(key)}
                    onChange={event => setSelected(event.target.checked ? [...selected, key] : selected.filter(item => item !== key))} />{key}</label></td>
                  <td className="whitespace-pre-wrap break-words border-b border-[var(--line)] px-4 py-4 align-top leading-6">{sourceText(key)}</td>
                  <td className="border-b border-[var(--line)] px-4 py-4 align-top">
                    <textarea
                      key={`${targetLocale}:${key}`} name={key} lang={targetLocale}
                      aria-label={key + " · " + targetLocale + " · " + t("admin.targetLanguage")}
                      className="field min-h-24 resize-y leading-6"
                      onFocus={() => { setEditingKey(key); setEditingValue(unsaved[`${targetLocale}:${key}`] ?? target); }}
                      onBlur={() => setEditingKey("")}
                      aria-invalid={invalid}
                      value={editingKey === key ? editingValue : unsaved[`${targetLocale}:${key}`] ?? target}
                      placeholder={target ? "" : t("admin.missingTranslation")}
                      onChange={(event) => saveTranslation(key, event.currentTarget.value)}
                    />
                    {unsaved[targetLocale + ":" + key] !== undefined && !queue[targetLocale + ":" + key] && !invalid &&
                      <button type="button" className="button-secondary focus-ring" onClick={() => saveTranslation(key, unsaved[targetLocale + ":" + key])}>{t("admin.flow.unsaved")} · {t("common.retry")}</button>}
                    {invalid ? <span role="status">{t("admin.invalidOverride")}</span> : null}
                    {edited ? <span className="mt-1 block text-xs text-[var(--accent)]">{t("admin.editedLocally")}</span> : null}
                  </td>
                  <td className="border-b border-[var(--line)] px-4 py-4 align-top">
                    <IconButton icon="reset" disabled={writing} label={t("admin.resetTranslation") + " · " + key} onClick={async () => {
                      if (!window.confirm(t("admin.resetTranslation") + " · " + key + "?")) return;
                      setQueue(current => pendingEdit(current, targetLocale + ":" + key));
                      const saved = await resetTranslation(targetLocale, key);
                      if (saved !== true) notifyAdminNotice(t(saved || "admin.ai.protectedEdits"));
                      else setUnsaved(current => {
                        const drafts = { ...current };
                        delete drafts[`${targetLocale}:${key}`];
                        return drafts;
                      });
                    }} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {totalPages > 1 && <div className="px-4 pb-4">
        <CatalogPagination
          currentPage={currentPage}
          totalPages={totalPages}
          pageSize={translationPageSize}
          labels={{
            previous: t("common.previous"),
            next: t("common.next"),
            pageSize: t("mods.pagination.pageSize"),
            pageSummary: t("mods.pagination.pageSummary", { page: currentPage, pages: totalPages }),
            itemSummary: t("mods.pagination.itemSummary", { start: offset + 1, end: offset + pageKeys.length, total: filteredKeys.length }),
          }}
          onPageChange={value => updateAdminQuery({ page: String(value) })}
        />
      </div>}
      </CompactLocaleTabs>
      </div>
    </section>
  );
}

export { UsersPanelV2, SystemNotificationPanel, NotificationTemplatePanel, ReviewSettingsPanel, TranslationManagerPanel };
