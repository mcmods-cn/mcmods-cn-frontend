"use client";

import { CompactLocaleTabs } from "./ui/compact-locale-tabs";
import { aiTranslationTaskTypes, runAITranslationTask } from "../_lib/admin-ai-tasks";
import { FormEvent, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { captureAuthenticatedSession, continueVerifiedLogin } from "../_lib/auth";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { appendPermissionEntries, normalizeGrantCode, permissionTokens, validGrantCodes, isRoleBinding, saveChangedPermissionNodes } from "../_lib/permission-editor.mts";
import { withAdminWriteLock } from "../_lib/checked-admin-write.mts";
import { hasSameI18nPlaceholders } from "../_lib/i18n-message.mts";
import { Locale, supportedLocales, useI18n } from "../_lib/i18n-provider";
import { EmptyState, InlineMessage, LocalizedTextPairEditor, Permission, PermissionCatalog, Role, RolePermissionEntry, User, UserPermissionDetails, UserPermissionEntry, isTemplatePermissionCode, cleanError, cloneRole, editableLocalizedText, localizedText, normalizeLocalizedTexts, normalizePermissionCatalog, notifyAdminNotice, permissionInfoForCode, permissionModule, permissionSuggestions, setLocalizedText, splitCodes, withFallbackLocalizedText } from "./admin-console-shared";

import { IconButton } from "./ui/icon-button";
import { AdminPanelHeading, useAdminDirty } from "./admin-navigation";

function confirmGrants(entries: RolePermissionEntry[], original: RolePermissionEntry[], catalog: PermissionCatalog, t: ReturnType<typeof useI18n>["t"], user = false) {
  const codes = entries.map(row => normalizeGrantCode(row.code));
  if (!validGrantCodes(codes) || (user && codes.some(code => isRoleBinding(code) &&
      !catalog.roles.some(role => "group." + role.code === code)))) return false;
  const known = new Set([...original, ...catalog.permissions].map(entry => normalizeGrantCode(entry.code)));
  const missing = codes.filter(code => !(user && isRoleBinding(code)) && !known.has(code));
  return !missing.length || window.confirm(t("admin.flow.newNodes") + "\n" + missing.join("\n")) ? true : null;
}

function validVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function writableEntries(entries: RolePermissionEntry[], user = false) {
  return entries.map(({ code, allow, expiresAt }) => ({
    code: normalizeGrantCode(code), allow: user && isRoleBinding(code) ? true : allow, expiresAt: expiresAt || undefined,
  }));
}

type PermissionConflictData = { version: number; [key: string]: unknown };

function permissionConflict(error: unknown, code: string) {
  if (!(error instanceof ApiError) || error.status !== 409 || error.code !== code) return;
  const remote = error.details as PermissionConflictData | undefined;
  if (validVersion(remote?.version)) return remote;
}

function PermissionConflict({ local, remote, onCompare }: {
  local: Record<string, unknown>; remote: PermissionConflictData; onCompare: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), [remote]);
  const fields = Object.keys(local).filter(key => JSON.stringify(local[key]) !== JSON.stringify(remote[key]));
  return <div ref={ref} role="alert" tabIndex={-1} className="focus-ring grid min-w-0 gap-3 border border-[var(--red)] p-3">
    <strong>{t("admin.governance.editConflict")}</strong>
    <div className="grid max-h-72 min-w-0 gap-2 overflow-auto sm:grid-cols-2">
      {[local, remote].map((value, i) => <div className="min-w-0" key={i}>
        <h3>{t(i ? "admin.remoteGrant" : "admin.localGrant")}</h3>
        <pre className="whitespace-pre-wrap break-all text-xs">{JSON.stringify(Object.fromEntries(fields.map(key => [key, value[key]])), null, 2)}</pre>
      </div>)}
    </div>
    <button className="button-secondary focus-ring" type="button" onClick={onCompare}>{t("admin.compareGrant")}</button>
  </div>;
}

function roleFields(draft: Role) {
  const { name, description, translations, code, weight, parents, permissionEntries, version } = withFallbackLocalizedText(draft);
  return { code, name, description, translations, weight, parents: splitCodes(parents.join(",")), version,
    permissionEntries: writableEntries(permissionEntries) };
}

function PermissionGroupEditor({
  canWrite,
  catalog,
  token,
  refreshCatalog,
}: {
  canWrite: boolean;
  catalog: PermissionCatalog;
  token: string;
  refreshCatalog: () => Promise<void>;
}) {
  const { locale, t } = useI18n();
  const firstRole = catalog.roles[0]?.code ?? "";
  const [selectedCode, setSelectedCode] = useState(firstRole);
  const selectedRole = catalog.roles.find((role) => role.code === selectedCode) ?? catalog.roles[0];
  const [draft, setDraft] = useState<Role | null>(selectedRole ? cloneRole(selectedRole) : null);
  const [sourceLocale, setSourceLocale] = useState<Locale>("zh-CN");
  const [targetLocale, setTargetLocale] = useState<Locale>(locale);
  const [message, setMessage] = useState("");
  const selectionVersion = useRef(0);
  const [conflict, setConflict] = useState<PermissionConflictData>();
  const savePending = useRef(false);
  useEffect(() => () => { selectionVersion.current += 1; }, [token]);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState("");
  const currentDraft = draft ?? (selectedRole ? cloneRole(selectedRole) : null);

  const [pending, setPending] = useState(false);
  const [baseline, setBaseline] = useState(draft);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline) || pending;
  useAdminDirty(dirty);

  function selectRole(role?: Role, force = false) {
    if (!force && (selectedCode === role?.code || (dirty && !window.confirm(t("admin.flow.discard"))))) return;
    selectionVersion.current += 1;
    const next = role ? cloneRole(role) : { code: "", name: "", description: "", translations: {}, weight: 0, parents: [], permissions: [], permissionEntries: [] };
    setSelectedCode(role?.code ?? "");
    setDraft(next);
    setBaseline(next);
    setPending(false);
    setConflict(undefined);
    setMessage("");
  }

  async function saveRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite) return;
    if (!currentDraft || !token) {
      setMessage(t("admin.permissionLoginRequired"));
      return;
    }
    const creating = selectedCode === "";
    if (savePending.current || conflict) return;
    if (!creating && !validVersion(currentDraft.version)) {
      setMessage(t("admin.permissionVersionMissing"));
      return;
    }
    const confirmed = !pending && confirmGrants(currentDraft.permissionEntries, baseline?.permissionEntries ?? [], catalog, t);
    if (confirmed === null) return;
    if (!confirmed) {
      setMessage(t("admin.flow.invalid"));
      return;
    }
    const clear = !creating && currentDraft.permissionEntries.length === 0;
    if (clear && !window.confirm(t("admin.clearGrants", { name: currentDraft.code }))) return;
    const payload = { ...roleFields(currentDraft), confirmClear: clear || undefined };
    savePending.current = true;
    const requestedSelectionVersion = selectionVersion.current;
    setSaving(true);
    try {
      const saved = await apiRequest<Role>(
        creating ? "/api/v1/admin/roles" : `/api/v1/admin/roles/${encodeURIComponent(currentDraft.code)}`,
        { method: creating ? "POST" : "PUT", body: JSON.stringify(payload) },
        token,
      );
      if (requestedSelectionVersion === selectionVersion.current) {
        selectRole(saved, true);
        setMessage(t("admin.roleSaved"));
      }
      await refreshCatalog();
    } catch (error) {
      if (requestedSelectionVersion !== selectionVersion.current) return;
      const remote = permissionConflict(error, "ROLE_CONFLICT");
      if (remote && remote.code === currentDraft.code) setConflict(remote);
      else setMessage(cleanError(error));
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }

  async function deleteRole() {
    if (!canWrite || savePending.current) return;
    if (!currentDraft || !selectedCode || !token) {
      setMessage(t("admin.selectExistingRole"));
      return;
    }
    const selection = selectionVersion.current;
    if (!window.confirm(t("admin.confirmDeleteRole", { code: currentDraft.code }))) return;
    savePending.current = true;
    setSaving(true);
    setDeleting(currentDraft.code);
    try {
      await apiRequest<{ ok: boolean }>(
        `/api/v1/admin/roles/${encodeURIComponent(currentDraft.code)}`,
        { method: "DELETE" },
        token,
      );
      await refreshCatalog();
      if (selection !== selectionVersion.current) return;
      selectRole(undefined, true);
      setMessage(t("admin.roleDeleted"));
    } catch (error) {
      if (selection !== selectionVersion.current) return;
      const details = error instanceof ApiError && error.code === "ROLE_IN_USE" ? error.details : undefined;
      setMessage(cleanError(error) + (details ? " " + JSON.stringify(details) : ""));
    } finally {
      savePending.current = false;
      setSaving(false);
      setDeleting("");
    }
  }

  if (!currentDraft) {
    return (
      <section className="surface max-h-64 overflow-auto rounded-lg xl:max-h-[75vh]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
          <div>
            <h2 className="text-lg font-bold">{t("admin.roleGroup")}</h2>
            <p className="text-sm text-[var(--muted)]">{t("admin.roleCount", { count: 0 })}</p>
          </div>
          <button className="button-primary focus-ring" disabled={!canWrite} type="button" onClick={() => selectRole()}>
            {t("admin.newRole")}
          </button>
        </div>
        <div className="p-4">
          <EmptyState text={t("admin.noRoles")} />
        </div>
      </section>
    );
  }

  return (
    <div className="grid min-h-[calc(100vh-8rem)] gap-4 grid-cols-[minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)]">
      <section className="surface max-h-64 overflow-auto rounded-lg xl:max-h-[75vh]">
        <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
          <div>
            <h2 className="text-lg font-bold">{t("admin.roleGroup")}</h2>
            <p className="text-sm text-[var(--muted)]">{t("admin.roleCount", { count: catalog.roles.length })}</p>
          </div>
          <button className="button-secondary focus-ring px-3 py-2" disabled={!canWrite} type="button" onClick={() => selectRole()}>
            {t("admin.newRole")}
          </button>
        </div>
        <div className="max-h-[calc(100vh-14rem)] overflow-y-auto">
          {catalog.roles.map((role) => {
            const roleText = localizedText(role, locale);
            return (
            <button
              key={role.code}
              className={`grid w-full grid-cols-[1fr_auto] gap-3 border-b border-[var(--line)] px-4 py-3 text-left ${
                selectedCode === role.code ? "bg-[var(--panel-subtle)]" : "hover:bg-[var(--panel-subtle)]"
              }`}
              type="button"
              disabled={role.code === deleting}
              aria-pressed={role.code === selectedCode}
                onClick={() => selectRole(role)}
            >
              <span>
                <span className="block font-bold">{roleText.name}</span>
                <span className="mt-1 block font-mono text-xs text-[var(--muted)]">{role.code}</span>
              </span>
              <span className="text-sm font-bold text-[var(--muted)]">{role.weight}</span>
            </button>
            );
          })}
        </div>
      </section>

      <section className="grid gap-4">
        <form className="surface overflow-hidden rounded-lg p-4" onSubmit={saveRole}>
            <fieldset disabled={!canWrite || saving} className="contents">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="grid gap-3 lg:grid-cols-[auto_minmax(220px,360px)_auto] lg:items-center">
                <span className="text-2xl font-bold">{t("admin.roleGroup")}</span>
                <div className="field text-xl font-bold">{localizedText(currentDraft, locale).name || t("admin.unnamedRole")}</div>
                <span className="break-all font-mono text-xl font-bold text-[var(--muted)]">({currentDraft.code || "new_group"})</span>
              </div>
              <div className="mt-3 grid gap-3 text-sm font-semibold md:grid-cols-[140px_minmax(220px,1fr)]">
                <label className="grid gap-1">
                  {t("admin.weight")}:
                  <input
                    className="field" data-density="compact"
                    onChange={(event) => setDraft({ ...currentDraft, weight: Number(event.target.value) })}
                    type="number"
                    value={currentDraft.weight}
                  />
                </label>
                <label className="grid gap-1">
                  {t("admin.roleId")}
                  <input
                    className="field font-mono"
                    disabled={selectedCode !== ""}
                    onChange={(event) => setDraft({ ...currentDraft, code: event.target.value })}
                    placeholder="project_editor.[ProjectID]"
                    value={currentDraft.code}
                  />
                </label>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {selectedCode ? (
                <button className="button-secondary focus-ring border-red-500/40 text-red-600" type="button" onClick={deleteRole}>
                  {t("admin.deleteRole")}
                </button>
              ) : null}
              <button className="button-primary focus-ring" type="submit" disabled={!!conflict}>
                {t("admin.saveRole")}
              </button>
            </div>
          </div>
          <div className="grid gap-3">
            <label className="text-sm font-semibold">
              {t("admin.parentGroups")}
              <ParentRolePicker key={selectedCode}
                roles={catalog.roles.filter((role) => role.code !== currentDraft.code)}
                value={currentDraft.parents}
                onChange={(parents) => setDraft({ ...currentDraft, parents })}
              />
            </label>
            <label className="text-sm font-semibold">
              {t("admin.localizedDisplay")}
              <LocalizedTextPairEditor
                description={t("admin.localizedDisplayDesc")}
                sourceLocale={sourceLocale}
                targetLocale={targetLocale}
                value={currentDraft}
                onChange={(translations) => setDraft({ ...currentDraft, translations })}
                onSourceLocaleChange={setSourceLocale}
                onTargetLocaleChange={setTargetLocale}
              />
            </label>
            {conflict && <PermissionConflict local={roleFields(currentDraft)} remote={conflict} onCompare={() => {
              setDraft({ ...currentDraft, version: conflict.version });
              setConflict(undefined);
            }} />}
            {message ? <InlineMessage text={message} /> : null}
          </div>
        </fieldset>
          </form>

        <fieldset className="min-w-0" disabled={saving || !canWrite}>
          <PermissionEntries key={selectedCode + ":" + currentDraft.version} catalog={catalog} entries={currentDraft.permissionEntries}
            onPending={setPending} onChange={permissionEntries => setDraft({ ...currentDraft, permissionEntries,
              permissions: permissionEntries.map(row => row.code) })} />
        </fieldset>
      </section>
    </div>
  );
}

function PermissionEntries({ entries, catalog, user = false, onChange, onPending }: {
  entries: RolePermissionEntry[];
  catalog: PermissionCatalog;
  user?: boolean;
  onChange: (entries: RolePermissionEntry[]) => void;
  onPending: (value: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const [module, setModule] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [allow, setAllow] = useState(true);
  const [expiresAt, setExpiresAt] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const options = [...(user ? catalog.roles.map(role => ({ ...role, module: "group", code: "group." + role.code })) : []),
    ...catalog.permissions.filter(item => !isTemplatePermissionCode(item.code))];
  const metadata = new Map(options.map(item => [item.code, item]));
  const moduleOf = (code: string) => metadata.get(code)?.module || permissionModule(code);
  const modules = Array.from(new Set([...options.map(item => item.module), ...entries.map(item => moduleOf(item.code))]));
  const visible = entries.filter(entry => !module || moduleOf(entry.code) === module);
  const codes = visible.map(entry => entry.code);
  // Selections and bulk actions span all matching entries, independent of the mounted page.
  const [page, setPage] = useState(0);
  const pageSize = 12;
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const rows = visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const checked = selected.filter(code => codes.includes(code));
  const { query, selected: tokens } = permissionTokens(input);
  const suggestions = permissionSuggestions(options.filter(item => !module || module === item.module),
    query, [...entries.map(item => item.code), ...tokens], locale);

  function updateInput(value: string) {
    setInput(value);
    setError("");
    onPending(!!value.trim());
  }

  function add() {
    const values = Array.from(new Set([...tokens, normalizeGrantCode(query)].filter(Boolean)));
    if (!values.length || !validGrantCodes(values) || (user && values.some(code => isRoleBinding(code) && !metadata.has(code)))) {
      setError(t("admin.flow.invalid"));
      field.current?.focus();
      return;
    }
    onChange(appendPermissionEntries(entries, values, allow, expiresAt, user));
    updateInput("");
    setOpen(false);
    setModule("");
    setPage(0);
    setSelected([]);
  }

  function change(targets: string[], value?: boolean) {
    if (value === undefined && !window.confirm(t("admin.flow.remove", { code: targets.join(", ") }))) return;
    const target = new Set(targets);
    onChange(value === undefined ? entries.filter(row => !target.has(row.code)) :
      entries.map(row => target.has(row.code) && !(user && isRoleBinding(row.code)) ? { ...row, allow: value } : row));
    if (value === undefined) setSelected(selected.filter(code => !target.has(code)));
  }

  const invalid = !validGrantCodes(entries.map(entry => entry.code));
  return <section className="surface min-w-0 space-y-3 rounded-lg p-3 [overflow-wrap:anywhere]">
    <h2 className="text-lg font-bold">{t("admin.permissionNodes")} ({entries.length})</h2>
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label={t("admin.module")} className="field max-w-full" value={module} onChange={event => {
        setModule(event.target.value);
        setPage(0);
        setSelected([]);
      }}>
        <option value="">{t("common.all")}</option>
        {modules.map(item => <option key={item} value={item}>{item}</option>)}
      </select>
      <label className="flex min-h-10 min-w-10 items-center gap-2 px-2">
        <input type="checkbox" className="size-5" disabled={invalid || !codes.length}
          aria-label={t("admin.flow.selectAll", { scope: module || t("common.all") })}
          checked={!!codes.length && checked.length === codes.length}
          onChange={event => setSelected(event.target.checked ? codes : [])} />
        {t("admin.selectedCount", { count: checked.length })}
      </label>
      <button type="button" className="button-secondary focus-ring" disabled={invalid || !checked.length} onClick={() => change(checked, true)}>{t("admin.bulkSetTrue")}</button>
      <button type="button" className="button-secondary focus-ring" disabled={invalid || !checked.length || (user && checked.every(isRoleBinding))} onClick={() => change(checked, false)}>{t("admin.bulkSetFalse")}</button>
      <button type="button" className="button-secondary focus-ring" disabled={invalid || !checked.length} onClick={() => change(checked)}>{t("admin.bulkDelete")}</button>
    </div>
    {invalid && <p role="alert">{t("admin.flow.invalid")}</p>}
    {pageCount > 1 && <div className="flex items-center justify-end gap-2 text-sm tabular-nums">
      <IconButton icon="left" label={t("common.previous")} disabled={!currentPage} onClick={() => setPage(currentPage - 1)} />
      <span role="status">{currentPage + 1} / {pageCount}</span>
      <IconButton icon="right" label={t("common.next")} disabled={currentPage + 1 === pageCount} onClick={() => setPage(currentPage + 1)} />
    </div>}
    {rows.map(row => {
      const info = metadata.get(row.code) ?? permissionInfoForCode(catalog, row.code);
      const binding = user && isRoleBinding(row.code);
      return <div key={entries.indexOf(row)} className="grid min-w-0 gap-2 rounded-lg border border-[var(--line)] p-2 grid-cols-[auto_minmax(0,1fr)]">
        <label className="flex min-h-10 min-w-0 items-center gap-1 font-mono text-sm">
          <span className="grid size-10 shrink-0 place-items-center">
            <input type="checkbox" className="size-5" disabled={invalid} aria-label={t("admin.flow.select", { code: row.code })}
              checked={checked.includes(row.code)} onChange={event => setSelected(event.target.checked
                ? [...selected, row.code] : selected.filter(code => code !== row.code))} />
          </span>
        </label>
        <input className="field min-w-0 font-mono" aria-label={t("admin.permission") + " " + row.code}
          spellCheck={false} autoComplete="off" name="permission" value={row.code} onChange={event => {
            const code = normalizeGrantCode(event.target.value);
            setSelected(selected.filter(item => item !== row.code));
            setModule("");
            onChange(entries.map(entry => entry === row ? { ...entry, code, allow: (user && isRoleBinding(code)) || entry.allow } : entry));
          }} />
        <div className="col-span-full flex flex-wrap items-center gap-2">
          <button className="button-secondary focus-ring" type="button" aria-pressed={row.allow} disabled={binding}
            onClick={() => onChange(entries.map(entry => entry === row ? { ...entry, allow: !entry.allow } : entry))}>{t(row.allow ? "admin.flow.allow" : "admin.flow.deny")}</button>
          <label className="min-w-0 text-sm">{t("admin.expiresAt")}
            <input className="field max-w-full" type="date" title={t("admin.emptyDateMeansNever")} value={row.expiresAt?.slice(0, 10) ?? ""}
              onChange={event => onChange(entries.map(entry => entry === row ? { ...entry, expiresAt: event.target.value } : entry))} />
          </label>
          <IconButton icon="trash" tone="danger" label={t("common.delete") + " " + row.code}
            onClick={() => {
              if (window.confirm(t("admin.flow.remove", { code: row.code }))) {
                setSelected(selected.filter(code => code !== row.code));
                onChange(entries.filter(entry => entry !== row));
              }
            }} />
        </div>
        {info && <p className="text-sm text-[var(--muted)] col-span-full">{localizedText(info, locale).name} · {localizedText(info, locale).description}</p>}
      </div>;
    })}
    {!visible.length && <p>{t("admin.noPermissionNodesInFilter")}</p>}
    <div className="space-y-2" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <div className="flex flex-wrap gap-1">{tokens.map(token => <button type="button" key={token} className="button-secondary focus-ring"
        onClick={() => updateInput([...tokens.filter(code => code !== token), query].join("\n"))}>{token} ×</button>)}</div>
      <textarea ref={field} className="field w-full" placeholder={t("admin.permissionBulkPlaceholder")} aria-label={t("admin.permissionBulkPlaceholder")}
        value={input} aria-invalid={!!error} onChange={event => { updateInput(event.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)} onKeyDown={event => { if (event.key === "Escape") setOpen(false); }} />
      {error && <p role="alert">{error}</p>}
      {open && !!suggestions.length && <div className="max-h-52 overflow-y-auto rounded-lg border border-[var(--line)]">
        {suggestions.map(option => <button className="focus-ring block w-full p-2 text-left hover:bg-[var(--panel-subtle)]"
          type="button" key={option.code} onClick={() => {
            updateInput([...tokens, option.code, ""].join("\n"));
            field.current?.focus();
          }}><strong>{option.code}</strong> · {localizedText(option, locale).name}</button>)}
      </div>}
      <div className="flex flex-wrap items-end gap-2">
        <button type="button" aria-pressed={allow} className="button-secondary focus-ring" onClick={() => setAllow(!allow)}>
          {t(allow ? "admin.flow.allow" : "admin.flow.deny")}
        </button>
        <label className="min-w-0 text-sm">{t("admin.expiresAt")}
          <input className="field max-w-full" type="date" value={expiresAt} onChange={event => setExpiresAt(event.target.value)} />
        </label>
        <button type="button" className="button-primary focus-ring" onClick={add}>{t("common.create")}</button>
      </div>
    </div>
  </section>;
}

function ParentRolePicker({
  roles,
  value,
  onChange,
}: {
  roles: Role[];
  value: string[];
  onChange: (roles: string[]) => void;
}) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [rawValue, setRawValue] = useState<string | null>(null);

  function commit(nextValue: string) {
    setRawValue(nextValue);
    onChange(splitCodes(nextValue));
  }

  function toggleRole(roleCode: string) {
    setRawValue(null);
    const next = value.includes(roleCode) ? value.filter((code) => code !== roleCode) : [...value, roleCode];
    onChange(next);
  }

  return (
    <div className="relative mt-2">
      <input
        className="field font-mono"
        onBlur={() => { setRawValue(null); window.setTimeout(() => setOpen(false), 120); }}
        onChange={(event) => commit(event.target.value)}
        onFocus={() => setOpen(true)}
        placeholder="project_editor.[ProjectID], moderator"
        value={rawValue ?? value.join(", ")}
      />
      {open ? (
        <div className="absolute z-20 mt-2 max-h-72 w-full overflow-y-auto rounded-lg border border-[var(--line)] bg-[var(--panel)] shadow-xl">
          {roles.map((role) => {
            const selected = value.includes(role.code);
            const roleText = localizedText(role, locale);
            return (
              <button
                key={role.code}
                className={`grid w-full gap-1 px-4 py-3 text-left hover:bg-[var(--panel-subtle)] ${
                  selected ? "bg-[var(--accent)]/15" : ""
                }`}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => toggleRole(role.code)}
              >
                <span className="font-mono font-bold">{role.code}</span>
                <span className="text-sm text-[var(--muted)]">{roleText.name || roleText.description}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function PermissionCatalogEditor({
  canWrite,
  canTranslate, catalog,
  token,
}: {
  canWrite: boolean;
  canTranslate: boolean;
  catalog: PermissionCatalog;
  token: string;
}) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Permission[]>(() =>
    catalog.permissions.map((permission) => ({
      ...permission,
      translations: normalizeLocalizedTexts(permission.translations),
    })),
  );
  const [sourceLocale, setSourceLocale] = useState<Locale>("zh-CN");
  const [targetLocale, setTargetLocale] = useState<Locale>(locale);
  const [saving, setSaving] = useState(false);
  const [aiCompleting, setAICompleting] = useState(false);
  const [message, setMessage] = useState("");
  const [baseline, setBaseline] = useState(() => new Map(catalog.permissions.map((permission) => [permission.code, permissionPayload(permission)])));
  useAdminDirty(draft.some(item => baseline.get(item.code) !== permissionPayload(item)));
  const savingNodes = useRef(false);
  const editVersion = useRef(0);
  useEffect(() => () => { editVersion.current += 1; }, [token]);

  const visible = draft.filter((permission) => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return true;
    const source = editableLocalizedText(permission, sourceLocale);
    const target = editableLocalizedText(permission, targetLocale);
    return `${permission.code} ${permission.module} ${permission.name} ${permission.description} ${source.name} ${source.description} ${target.name} ${target.description}`
      .toLowerCase()
      .includes(keyword);
  });

  const panel = useId();
  const [page, setPage] = useState(0);
  const pageSize = 16;
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const current = Math.min(page, pages - 1);
  const pageEntries = visible.slice(current * pageSize, (current + 1) * pageSize);
  const languages = supportedLocales.map(item => ({
    ...item,
    complete: !!draft.length && draft.every(row => {
      const text = editableLocalizedText(row, item.code);
      return text.name.trim() && text.description.trim();
    }),
  }));

  function updatePermissionDraft(code: string, patch: Partial<Permission>) {
    editVersion.current += 1;
    setDraft((current) => current.map((permission) => (permission.code === code ? { ...permission, ...patch } : permission)));
  }

  async function savePermissions() {
    if (!canWrite || savingNodes.current || aiCompleting) return;
    if (!token) {
      setMessage(t("admin.permissionLoginRequired"));
      return;
    }
    savingNodes.current = true;
    setSaving(true);
    setMessage("");
    const initial = captureAuthenticatedSession(token);
    const version = editVersion.current;
    const current = () => editVersion.current === version;
    const changes = draft.map(permission => ({ code: permission.code, body: permissionPayload(permission) }))
      .filter(item => baseline.get(item.code) !== item.body);
    const next = new Map(baseline);
    let snapshot: Permission[] = [];
    try {
      await withAdminWriteLock("permission-catalog", async () => {
        await saveChangedPermissionNodes(next, changes, async () => {
          const latest = await continueVerifiedLogin(token, initial);
          const result = await apiRequest<PermissionCatalog>("/api/v1/admin/permissions", { signal: latest.signal }, token);
          snapshot = normalizePermissionCatalog(result).permissions;
          return new Map(snapshot.map(permission => [permission.code, permissionPayload(permission)]));
        }, body => {
          if (!current()) throw new DOMException("Draft changed", "AbortError");
          const node = JSON.parse(body) as Permission;
          const revision = snapshot.find(item => item.code === node.code)?.revision;
          return apiRequest("/api/v1/admin/permissions", { method: "POST", body: JSON.stringify({ ...node, revision }) }, token);
        }, current, code => code + " · " + t("admin.governance.editConflict"), async submit => {
          const session = await continueVerifiedLogin(token, initial);
          let submitted = false;
          try {
            await withVerifiedSession(token, session, async () => {
              if (!current()) throw new DOMException("Draft changed", "AbortError");
              await submit();
              submitted = true;
            });
          } catch (error) {
            // Our own RBAC response can invalidate the authorization signal.
            // Never replay these writes. Recheck the same login before continuing.
            if (!submitted || !session.signal.aborted) throw error;
            await continueVerifiedLogin(token, initial);
          }
        });
      });
      if (!current()) return;
      if (snapshot.length) {
        setDraft(snapshot);
        setBaseline(new Map(snapshot.map(item => [item.code, permissionPayload(item)])));
      }
      setMessage(t("admin.permissionListSaved"));
    } catch (error) {
      if (!current()) return;
      setBaseline(next);
      const list = (saved: boolean) => changes.filter(item => (next.get(item.code) === item.body) === saved)
        .map(item => item.code).join(", ") || "—";
      setMessage(cleanError(error) + " " + t("admin.permissionProgress", { saved: list(true), pending: list(false) }));
    } finally {
      savingNodes.current = false;
      setSaving(false);
    }
  }

  const translationRequest = useRef<AbortController | null>(null);
  useEffect(() => () => translationRequest.current?.abort(), []);

  async function completePermissionTranslations() {
    if (!canWrite || saving || !canTranslate || translationRequest.current) return;
    if (sourceLocale === targetLocale) {
      notifyAdminNotice(t("admin.ai.sameLanguage"), t("admin.noticeTitle"), "danger");
      return;
    }
    const candidates = visible.filter((permission) => {
      const target = editableLocalizedText(permission, targetLocale);
      const source = editableLocalizedText(permission, sourceLocale);
      return (target.name.trim() === "" && source.name.trim() !== "") || (target.description.trim() === "" && source.description.trim() !== "");
    }).slice(0, 100);
    if (candidates.length === 0) {
      notifyAdminNotice(t("admin.ai.noMissingTranslations"));
      return;
    }
    const requestedEditVersion = editVersion.current;
    const controller = new AbortController();
    translationRequest.current = controller;
    setAICompleting(true);
    try {
      const result = await runAITranslationTask(token, aiTranslationTaskTypes.permission, {
        sourceLocale,
        targetLocale,
        items: candidates.map((permission) => ({ key: permission.code, ...editableLocalizedText(permission, sourceLocale) })),
      }, controller.signal);
      if (controller.signal.aborted) return;
      if (requestedEditVersion !== editVersion.current) {
        notifyAdminNotice(t("admin.ai.protectedEdits"));
        return;
      }
      const translated = new Map((result.items ?? []).map((item) => [item.key, item]));
      let completed = 0;
      const nextDraft = draft.map((permission) => {
        const item = translated.get(permission.code);
        if (!item) return permission;
        const target = editableLocalizedText(permission, targetLocale);
        const source = editableLocalizedText(permission, sourceLocale);
        const suggestedName = item.name?.trim() || "";
        const suggestedDescription = item.description?.trim() || "";
        const name = target.name || (source.name.trim() && hasSameI18nPlaceholders(source.name, suggestedName) ? suggestedName : "");
        const description = target.description || (source.description.trim() && hasSameI18nPlaceholders(source.description, suggestedDescription) ? suggestedDescription : "");
        if (name === target.name && description === target.description) return permission;
        completed += 1;
        return {
          ...permission,
          translations: setLocalizedText(permission.translations, targetLocale, { name, description }),
        };
      });
      if (!completed) {
        notifyAdminNotice(t("admin.ai.noUsableTranslations"), t("admin.noticeTitle"), "danger");
        return;
      }
      setDraft(nextDraft);
      notifyAdminNotice(t("admin.ai.translationCompleted", { count: completed }));
    } catch (error) {
      if (controller.signal.aborted) return;
      notifyAdminNotice(cleanError(error), t("admin.noticeTitle"), "danger");
    } finally {
      translationRequest.current = null;
      if (!controller.signal.aborted) setAICompleting(false);
    }
  }

  return (
    <section className="surface flex min-h-[calc(100vh-8rem)] flex-col rounded-lg p-4">
      <div className="mb-3 grid min-w-0 gap-2 bg-[var(--panel)] py-2">
        <div className="min-w-0">
          <AdminPanelHeading className="text-lg font-bold">{t("admin.permissionList")}</AdminPanelHeading>
          <p className="text-sm text-[var(--muted)]">{t("admin.permissionListI18nDesc")}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 [&>*]:max-w-full">
          <input className="field min-w-0 basis-full" type="search" aria-label={t("admin.searchPermission")} value={query} onChange={event => { setPage(0); setQuery(event.target.value); }} />
          <select className="field w-auto" aria-label={t("admin.sourceLanguage")} value={sourceLocale} onChange={(event) => setSourceLocale(event.target.value as Locale)}>
            {supportedLocales.map((item) => (
              <option key={item.code} value={item.code}>
                {t("admin.sourceLanguage")}: {item.label}
              </option>
            ))}
          </select>
          <button className="button-secondary focus-ring whitespace-nowrap" disabled={!canWrite || !canTranslate || aiCompleting || saving} type="button" onClick={completePermissionTranslations}>
            {aiCompleting ? t("admin.ai.completingTranslation") : t("admin.ai.completeTranslation")}
          </button>
          <button className="button-primary focus-ring" disabled={!canWrite || saving || aiCompleting} type="button" onClick={savePermissions}>
            {saving ? t("admin.saving") : t("admin.savePermissionList")}
          </button>
        </div>
      </div>
      {message ? <InlineMessage text={message} /> : null}
      <CompactLocaleTabs panelId={panel} value={targetLocale} defaultLocale={sourceLocale} locales={languages}
        onChange={code => { setTargetLocale(code); setPage(0); }} label={t("admin.targetLanguage")}>
      {pages > 1 && <div className="flex items-center justify-end gap-2 text-sm tabular-nums">
        <IconButton icon="left" label={t("common.previous")} disabled={!current} onClick={() => setPage(current - 1)} />
        <span role="status">{t("mods.pagination.pageSummary", { page: current + 1, pages })}</span>
        <IconButton icon="right" label={t("common.next")} disabled={current + 1 === pages} onClick={() => setPage(current + 1)} />
      </div>}
      <div className="focus-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="hidden gap-2 xl:grid border-b border-[var(--line)] bg-[var(--panel)] py-3 text-xs font-bold uppercase text-[var(--muted)] xl:grid-cols-[minmax(0,1fr)_120px_repeat(3,minmax(0,1fr))] [&>*]:min-w-0">
          <div>{t("admin.permissionNodes")}</div>
          <div>{t("admin.module")}</div>
          <div>{sourceLocale} {t("admin.reference")}</div>
          <div>{targetLocale} {t("admin.displayName")}</div>
          <div>{targetLocale} {t("admin.description")}</div>
        </div>
        {pageEntries.map((permission) => (
          <div
            key={permission.code}
            className="grid gap-2 border-b border-[var(--line)] py-3 last:border-b-0 xl:grid-cols-[minmax(0,1fr)_120px_repeat(3,minmax(0,1fr))] [&>*]:min-w-0"
          >
            <div className="font-mono text-sm font-bold">{permission.code}</div>
            <input
              className="field" data-density="compact"
              readOnly={!canWrite || saving}
              name="permissionModule" spellCheck={false} autoComplete="off" aria-label={permission.code + " · " + t("admin.module")}
              value={permission.module}
              onChange={(event) => updatePermissionDraft(permission.code, { module: event.target.value })}
            />
            <div className="rounded-md bg-[var(--panel-subtle)] px-3 py-2 text-sm text-[var(--muted)]">
              <span className="block font-semibold text-[var(--foreground)]">
                {editableLocalizedText(permission, sourceLocale).name || t("admin.emptyTranslation")}
              </span>
              <span className="mt-1 block">
                {editableLocalizedText(permission, sourceLocale).description || t("admin.emptyTranslation")}
              </span>
            </div>
            <input
              readOnly={!canWrite || saving}
              key={`${targetLocale}:${permission.code}:name`}
              className="field" data-density="compact"
              aria-label={permission.code + " · " + targetLocale + " · " + t("admin.displayName")}
              value={editableLocalizedText(permission, targetLocale).name}
              onChange={(event) =>
                updatePermissionDraft(permission.code, {
                  translations: setLocalizedText(permission.translations, targetLocale, { name: event.target.value }),
                })
              }
            />
            <input
              readOnly={!canWrite || saving}
              key={`${targetLocale}:${permission.code}:description`}
              className="field" data-density="compact"
              aria-label={permission.code + " · " + targetLocale + " · " + t("admin.description")}
              value={editableLocalizedText(permission, targetLocale).description}
              onChange={(event) =>
                updatePermissionDraft(permission.code, {
                  translations: setLocalizedText(permission.translations, targetLocale, { description: event.target.value }),
                })
              }
            />
          </div>
        ))}
      </div>
      </CompactLocaleTabs>
    </section>
  );
}

function permissionPayload(permission: Permission) {
  const { name, description } = withFallbackLocalizedText(permission);
  const translations = normalizeLocalizedTexts(permission.translations);
  return JSON.stringify({
    code: permission.code, module: permission.module.trim() || permissionModule(permission.code), name, description,
    translations: Object.fromEntries(Object.keys(translations).sort().map((locale) => [locale, translations[locale]])),
  });
}

function UserRolePanel({
  canWrite,
  catalog,
  token,
  users,
  refreshUsers,
}: {
  canWrite: boolean;
  catalog: PermissionCatalog;
  token: string;
  users: User[];
  refreshUsers: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [chosenUser, setChosenUser] = useState<User | null>(() => users[0] ?? null);
  const selectedUser = users.find((user) => user.id === chosenUser?.id) ?? chosenUser;
  const userId = selectedUser?.id;
  const identity = `${token}:${userId ?? ""}`;
  const [loadedIdentity, setLoadedIdentity] = useState<string>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const selectionVersion = useRef(0);
  useEffect(() => () => { selectionVersion.current += 1; }, [identity]);
  const [conflict, setConflict] = useState<PermissionConflictData>();
  const savePending = useRef(false);
  const [details, setDetails] = useState<UserPermissionDetails | null>(null);
  const [draft, setDraft] = useState<UserPermissionEntry[]>([]);
  const [original, setOriginal] = useState<UserPermissionEntry[]>([]);
  const [pending, setPending] = useState(false);
  const [committed, setCommitted] = useState(false);
  const dirty = pending || JSON.stringify(original) !== JSON.stringify(draft);
  useAdminDirty(dirty);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const hasLoadedPermissions = details !== null && loadedIdentity === identity;
  const savedMessage = useEffectEvent(() => t("admin.userPermissionsSaved"));
  const missingVersion = useEffectEvent(() => t("admin.permissionVersionMissing"));

  useEffect(() => {
    if (!token || !userId || loadedIdentity === identity) return;
    let cancelled = false;
    async function loadUserPermissions() {
      try {
        const data = await apiRequest<UserPermissionDetails>(
          `/api/v1/admin/users/${userId}/permissions`,
          {},
          token,
        );
        if (!validVersion(data.version)) throw new Error(missingVersion());
        if (!cancelled) {
          setLoadedIdentity(identity);
          setMessage(committed ? savedMessage() : "");
          setCommitted(false);
          setDetails(data);
          const entries = [
            ...data.roleBindings.filter((binding) => binding.editable).map((binding) => ({
              code: binding.code,
              allow: true,
              expiresAt: binding.expiresAt,
              source: binding.source,
              editable: true,
            })),
            ...data.directPermissions.filter((permission) => permission.editable).map((permission) => ({
              code: permission.code,
              allow: permission.allow,
              expiresAt: permission.expiresAt,
              source: permission.source,
              editable: true,
            })),
          ];
          setDraft(entries);
          setOriginal(entries);
        }
      } catch (error) {
        if (!cancelled) setMessage(cleanError(error));
      }
    }
    loadUserPermissions();
    return () => {
      cancelled = true;
    };
  }, [identity, loadAttempt, userId, token, loadedIdentity, committed]);

  async function saveUserPermissions() {
    if (!canWrite || !selectedUser || !hasLoadedPermissions || savePending.current || conflict) return;
    if (!token) {
      setMessage(t("admin.permissionLoginRequired"));
      return;
    }
    const confirmed = !pending && confirmGrants(draft, original, catalog, t, true);
    if (confirmed === null) return;
    if (!confirmed) {
      setMessage(t("admin.flow.invalid"));
      return;
    }
    const clear = draft.length === 0;
    if (clear && !window.confirm(t("admin.clearGrants", { name: selectedUser.username }))) return;
    savePending.current = true;
    const requestedSelectionVersion = selectionVersion.current;
    setSaving(true);
    setMessage("");
    try {
      const result = await apiRequest<{ ok: boolean; version: number }>(
        `/api/v1/admin/users/${selectedUser.id}/permissions`,
        { method: "PUT", body: JSON.stringify({
          version: details.version, permissions: writableEntries(draft, true), confirmClear: clear || undefined,
        }) }, token,
      );
      if (!result.ok || !validVersion(result.version)) throw new Error(t("admin.permissionVersionMissing"));
      if (requestedSelectionVersion === selectionVersion.current) {
        setCommitted(true);
        setOriginal(draft);
        setDetails(null);
        setLoadedIdentity(undefined);
        setLoadAttempt(attempt => attempt + 1);
      }
      await refreshUsers();
    } catch (error) {
      if (requestedSelectionVersion !== selectionVersion.current) return;
      const remote = permissionConflict(error, "GRANTS_CONFLICT");
      if (remote && Array.isArray(remote.permissions)) setConflict(remote);
      else setMessage(cleanError(error));
    } finally {
      savePending.current = false;
      setSaving(false);
    }
  }


  const roleNameMap = new Map(catalog.roles.map((role) => [role.code, role.name || role.code]));
  const assignedRoleCodes = Array.from(
    new Set([
      ...(details?.roles ?? selectedUser?.roleCodes ?? []),
      ...draft.filter((permission) => permission.code.startsWith("group.")).map((permission) => permission.code.slice("group.".length)),
    ]),
  ).filter(Boolean);
  const protectedBindings = details
    ? [...details.roleBindings, ...details.directPermissions].filter((entry) => !entry.editable)
    : [];

  return (
    <div className="grid min-h-[calc(100vh-8rem)] gap-4 grid-cols-[minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)]">
      <section className="surface max-h-64 overflow-auto rounded-lg xl:max-h-[75vh]">
        <div className="border-b border-[var(--line)] px-4 py-3">
          <h2 className="text-lg font-bold">{t("admin.users")}</h2>
          <p className="text-sm text-[var(--muted)]">{t("admin.userCount", { count: users.length })}</p>
        </div>
        <div className="max-h-[calc(100vh-14rem)] overflow-y-auto">
          {users.map((user) => (
            <button
              key={user.id}
              className={`w-full border-b border-[var(--line)] px-4 py-3 text-left ${
                selectedUser?.id === user.id ? "bg-[var(--panel-subtle)]" : "hover:bg-[var(--panel-subtle)]"
              }`}
              type="button"
              onClick={() => {
                if (user.id === userId || (dirty && !window.confirm(t("admin.flow.discard")))) return;
                selectionVersion.current += 1;
                setChosenUser(user);
                setLoadedIdentity(undefined);
                setDetails(null);
                setConflict(undefined);
                setCommitted(false);
                setPending(false);
                setDraft([]);
                setOriginal([]);
                setMessage("");
              }}
            >
              <span className="block font-bold">{user.username}</span>
              <span className="mt-1 block text-sm text-[var(--muted)]">ID {user.id}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="surface rounded-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
          <div>
            <p className="text-sm font-semibold text-[var(--muted)]">User</p>
            <h2 className="text-xl font-bold">{selectedUser ? selectedUser.username : t("admin.noUserSelected")}</h2>
            {assignedRoleCodes.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {assignedRoleCodes.map((roleCode) => (
                  <span key={roleCode} className="rounded-md bg-[var(--panel-subtle)] px-2.5 py-1 text-xs font-semibold text-[var(--muted)]">
                    {roleNameMap.get(roleCode) ?? roleCode}
                    <span className="ml-1 font-mono text-[var(--foreground)]">({roleCode})</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-sm text-[var(--muted)]">{t("admin.noRoleAssigned")}</p>
            )}
          </div>
          <button className="button-primary focus-ring" disabled={!canWrite || !selectedUser || !hasLoadedPermissions || saving || !!conflict} type="button" onClick={saveUserPermissions}>
            {saving ? t("admin.saving") : t("admin.saveUserPermissions")}
          </button>
        </div>
        {conflict && details && <PermissionConflict local={{ version: details.version, permissions: writableEntries(draft, true) }} remote={conflict} onCompare={() => {
          setDetails({ ...details, version: conflict.version });
          setConflict(undefined);
        }} />}
        {committed && message && <p role="alert">{t("admin.flow.stale")}</p>}
        {message && hasLoadedPermissions ? <div className="px-4"><InlineMessage text={message} /></div> : null}
        {!hasLoadedPermissions && selectedUser ? <div className="p-4" role="status"><p>{message || t("common.loading")}</p>{message ? <button className="button-secondary focus-ring mt-2" type="button" onClick={() => { setMessage(""); setLoadAttempt((value) => value + 1); }}>{t("common.retry")}</button> : null}</div> : null}
        <fieldset disabled={!canWrite || !hasLoadedPermissions || saving} className="contents">
      {!selectedUser ? (
        <EmptyState text={t(users.length ? "admin.chooseUser" : "admin.noUsers")} />
      ) : (
        <>
          {protectedBindings.length > 0 ? (
            <section className="border-b border-[var(--line)] p-4">
              <h3 className="font-bold">{t("admin.directPermissions")}</h3>
              <div className="mt-3 overflow-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="text-[var(--muted)]">
                    <tr>
                      <th className="border-b border-[var(--line)] px-3 py-2">{t("admin.permission")}</th>
                      <th className="border-b border-[var(--line)] px-3 py-2">{t("admin.value")}</th>
                      <th className="border-b border-[var(--line)] px-3 py-2">{t("admin.permissionSource")}</th>
                      <th className="border-b border-[var(--line)] px-3 py-2">{t("admin.expiresAt")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {protectedBindings.map((entry) => (
                      <tr key={`${entry.code}:${entry.source}:${entry.sourceKey ?? ""}`}>
                        <td className="border-b border-[var(--line)] px-3 py-2 font-mono">{entry.code}</td>
                        <td className="border-b border-[var(--line)] px-3 py-2 font-mono">{String(entry.allow)}</td>
                        <td className="border-b border-[var(--line)] px-3 py-2">
                          {entry.source}{entry.sourceKey ? ` · ${entry.sourceKey}` : ""}
                        </td>
                        <td className="border-b border-[var(--line)] px-3 py-2">{entry.expiresAt || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
          <PermissionEntries key={identity + ":" + loadAttempt} entries={draft} catalog={catalog} user
            onChange={setDraft} onPending={setPending} />
          {details ? (
            <div className="border-t border-[var(--line)] p-4 text-sm text-[var(--muted)]">
              {t("admin.effectivePermissions", { count: details.effectivePermissionRules.length })}
            </div>
          ) : null}
        </>
      )}
        </fieldset>
      </section>
    </div>
  );

}


export { PermissionGroupEditor, PermissionCatalogEditor, UserRolePanel };
