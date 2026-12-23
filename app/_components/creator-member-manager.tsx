"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { captureAuthenticatedSession, useAuthSnapshot } from "../_lib/auth";
import { withAdminWriteLock } from "../_lib/checked-admin-write.mts";
import { mergeTeamMembers, sameTeamMemberships, validTeamMembers } from "../_lib/creator-member-edits.mts";
import { CreatorDetail, CreatorKind, CreatorRole } from "../_lib/community-api";
import { useI18n } from "../_lib/i18n-provider";
import type { BackendModAuthor } from "../_lib/mod-api";
import { notifySite } from "../_lib/site-notice";
import { CreatorPicker } from "./creator-picker";
import { LoginRequiredState, PageFeedback } from "./page-feedback";

const authorCreatorKinds: CreatorKind[] = ["author"];

function teamMembers(detail: CreatorDetail): BackendModAuthor[] {
  return detail.members.map((member) => ({
    creatorId: member.creatorId, kind: "author", name: member.name, avatarUrl: member.avatarUrl,
    roleId: member.role.id, role: member.role.name, title: member.title,
  }));
}

export function CreatorMemberManager({ publicId }: { publicId: string }) {
  const { token, user } = useAuthSnapshot();
  return <CreatorMemberManagerContent key={`${user?.id || "guest"}:${publicId}:${token}`} publicId={publicId} />;
}

function CreatorMemberManagerContent({ publicId }: { publicId: string }) {
  const { t } = useI18n();
  const { ready, token } = useAuthSnapshot();
  const [detail, setDetail] = useState<CreatorDetail | null>(null);
  const [roles, setRoles] = useState<CreatorRole[]>([]);
  const [members, setMembers] = useState<BackendModAuthor[]>([]);
  const [conflict, setConflict] = useState<{ latest: CreatorDetail; merged: BackendModAuthor[] }>();
  const [customRole, setCustomRole] = useState("");
  const [creatingRole, setCreatingRole] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const initialized = useRef(false);
  const mutationInFlight = useRef(false);

  const load = useCallback(async (force = false, signal?: AbortSignal) => {
    if (!token || (!force && initialized.current)) return;
    setLoading(true);
    setError("");
    try {
      const [loadedDetail, roleResult] = await Promise.all([
        apiRequest<CreatorDetail>(`/api/v1/creators/${encodeURIComponent(publicId)}`, { signal }, token),
        apiRequest<{ items: CreatorRole[] }>("/api/v1/creator-roles", { signal }, token),
      ]);
      if (signal?.aborted) return;
      const detail = loadedDetail;
      if (detail.creator.kind !== "team" || !detail.canManageMembers) {
        throw new Error(t("creators.membersDenied"));
      }
      setDetail(detail);
      setRoles(roleResult.items);
      setMembers(teamMembers(detail));
      setConflict(undefined);
      initialized.current = true;
    } catch (loadError) {
      if (!signal?.aborted) setError(loadError instanceof Error ? loadError.message : t("creators.loadFailed"));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [publicId, t, token]);

  useEffect(() => {
    if (!ready || !token) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(false, controller.signal), 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [load, ready, token]);

  async function saveMembers(event: FormEvent) {
    event.preventDefault();
    if (!token || mutationInFlight.current || saving || creatingRole || conflict || !detail || !validTeamMembers(members)) return;
    mutationInFlight.current = true;
    setSaving(true);
    const session = captureAuthenticatedSession(token);
    try {
      const path = `/api/v1/creators/${encodeURIComponent(publicId)}`;
      const saved = await withAdminWriteLock(path, async () => {
        if (!session.isCurrent()) return false;
        const latest = await apiRequest<CreatorDetail>(path, {}, token);
        if (!session.isCurrent()) return false;
        if (!latest.canManageMembers) throw new Error(t("creators.membersDenied"));
        const previous = teamMembers(detail);
        const latestMembers = teamMembers(latest);
        const merged = mergeTeamMembers(previous, members, latestMembers);
        if (merged.conflicts.length) {
          setConflict({ latest, merged: merged.members });
          return false;
        }
        let confirmed = latest;
        if (!sameTeamMemberships(merged.members, latestMembers)) {
          await apiRequest(path + "/members", {
            method: "PUT",
            body: JSON.stringify({ members: merged.members.map(({ creatorId, roleId, title }) => ({ creatorId, roleId, title: title?.trim() || "" })) }),
          }, token);
          if (!session.isCurrent()) return false;
          confirmed = await apiRequest<CreatorDetail>(path, {}, token);
          if (!session.isCurrent()) return false;
          const stored = teamMembers(confirmed);
          const expected = mergeTeamMembers(previous, members, stored);
          if (!sameTeamMemberships(stored, expected.members)) {
            setConflict({ latest: confirmed, merged: expected.members });
            return false;
          }
        }
        setDetail(confirmed);
        setMembers(teamMembers(confirmed));
        return true;
      });
      if (!saved || !session.isCurrent()) return;
      notifySite(t("creators.membersSaved"), t("creators.members"), "success");
    } catch (saveError) {
      notifySite(saveError instanceof Error ? saveError.message : t("creators.membersSaveFailed"), t("creators.members"), "danger");
    } finally {
      mutationInFlight.current = false;
      setSaving(false);
    }
  }

  async function createRole() {
    if (!token || mutationInFlight.current || saving || creatingRole || !detail?.canCreateRoles || !customRole.trim()) return;
    mutationInFlight.current = true;
    setCreatingRole(true);
    try {
      const result = await apiRequest<{ id: string; code: string; name: string }>("/api/v1/creator-roles", {
        method: "POST",
        body: JSON.stringify({ name: customRole.trim(), description: "", translations: {} }),
      }, token!);
      setRoles((current) => [...current, { ...result, description: "", translations: {}, custom: true }]);
      setCustomRole("");
    } catch (roleError) {
      notifySite(roleError instanceof Error ? roleError.message : t("creators.roleCreateFailed"), t("creators.members"), "danger");
    } finally {
      mutationInFlight.current = false;
      setCreatingRole(false);
    }
  }

  const nextPath = `/teams/${encodeURIComponent(publicId)}/members`;
  if (!ready || (token && loading)) return <PageFeedback title={t("common.loading")} />;
  if (!token) return <LoginRequiredState nextPath={nextPath} description={t("creators.editLoginRequired")} />;
  if (error || !detail) return <PageFeedback title={error || t("creators.notFound")} tone="danger" action={<div className="flex gap-2"><button className="button-secondary focus-ring" type="button" onClick={() => void load(true)}>{t("common.retry")}</button><Link className="button-secondary focus-ring" href={`/teams/${encodeURIComponent(publicId)}`}>{t("creators.backToDetail")}</Link></div>} />;

  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-7 text-[var(--foreground)]">
      <form className="mx-auto max-w-5xl" onSubmit={saveMembers}>
        <Link className="focus-ring inline-flex rounded-sm text-sm font-bold text-[var(--accent)] hover:underline" href={`/teams/${encodeURIComponent(publicId)}`}>← {t("creators.backToDetail")}</Link>
        <header className="mt-4 flex flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5">
          <div>
            <h1 className="text-3xl font-black">{t("creators.manageMembersTitle", { name: detail.creator.name })}</h1>
            <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("creators.memberManagementDescription")}</p>
          </div>
          <button className="button-primary focus-ring" disabled={saving || creatingRole || Boolean(conflict) || !validTeamMembers(members)} type="submit">{saving ? t("common.loading") : t("creators.saveMembers")}</button>
        </header>

        <section className="mt-6 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
          <h2 className="font-black">{t("creators.members")}</h2>
          <fieldset className="mt-3" disabled={saving || creatingRole || Boolean(conflict)}><CreatorPicker allowTitle allowMultipleRoles allowedKinds={authorCreatorKinds} initialRoles={roles} value={members} onChange={setMembers} /></fieldset>
          {conflict && <div className="mt-4 grid gap-2" role="alert">
            <p>{t("admin.ai.structuralConflict")}</p>
            <ul>{conflict.latest.members.map((member) => <li key={`${member.creatorId}:${member.role.id}`}>{member.name} · {member.role.name} · {member.title}</li>)}</ul>
            <button className="button-secondary" type="button" onClick={() => { setDetail(conflict.latest); setMembers(conflict.merged); setConflict(undefined); }}>{t("admin.ai.applyEdits")}</button>
            <p className="text-sm">{t("admin.ai.discardHelp")}</p>
            <button className="button-secondary focus-ring text-[var(--red)]" type="button" onClick={() => { setDetail(conflict.latest); setMembers(teamMembers(conflict.latest)); setConflict(undefined); }}>{t("admin.ai.discardEdits")}</button>
          </div>}
        </section>

        {detail.canCreateRoles ? (
          <section className="mt-6 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-4">
            <h2 className="font-black">{t("creators.customRole")}</h2>
            <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
              <input aria-label={t("creators.customRole")} className="field" disabled={creatingRole || saving} maxLength={160} value={customRole} onChange={(event) => setCustomRole(event.target.value)} />
              <button className="button-secondary focus-ring" disabled={creatingRole || saving || !customRole.trim()} type="button" onClick={() => void createRole()}>{creatingRole ? t("common.loading") : t("common.create")}</button>
            </div>
          </section>
        ) : null}
      </form>
    </main>
  );
}
