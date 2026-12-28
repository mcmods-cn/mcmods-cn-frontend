"use client";

import { ApiError } from "../_lib/api-error.mts";
import { MissingPage } from "./missing-page";

import { IconButton, IconLink } from "./ui/icon-button";
import { skinPreviewAppearance } from "../_lib/skin-preview.mts";
import dynamic from "next/dynamic";
import { useLibraryReturn } from "./use-library-location";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { loadOwnedResolvedContent, loadResolvedContent } from "../_lib/editor-api";
import {
  addToWardrobe,
  deleteSkin,
  loadMyPlayerProfiles,
  loadSkin,
  PlayerProfile,
  removeFromWardrobe,
  skinTextureURL,
  SkinTexture,
  updatePlayerTextures,
} from "../_lib/skin-api";
import { notifySite } from "../_lib/site-notice";
import { SkinPreview2D } from "./skin-preview";
import { CommentSection } from "./comment-section";
import { UnifiedReportButton } from "./unified-report-dialog";
import { ProjectFollowButton } from "./project-follow-button";
import { ProjectEditorApplicationButton } from "./project-editor-application";

const SkinViewerCanvas = dynamic(
  () => import("@/components/minecraft-skin/SkinViewerCanvas").then((module) => module.SkinViewerCanvas),
  { ssr: false },
);

export function SkinDetail({ publicId }: { publicId: string }) {
  const { token, user } = useAuthSnapshot();
  return <SkinDetailContent key={`${user?.id || "guest"}:${publicId}:${token}`} publicId={publicId} />;
}

function SkinDetailContent({ publicId }: { publicId: string }) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const library = useLibraryReturn("/skins", publicId, user?.id);
  const router = useRouter();
  const [baseTexture, setTexture] = useState<SkinTexture | null>(null);
  const [localization, setLocalization] = useState<{ locale: string; name?: string; summary?: string }>();
  const texture = baseTexture && localization?.locale === locale
    ? { ...baseTexture, name: localization.name || baseTexture.name, description: localization.summary || baseTexture.description }
    : baseTexture;
  const [profiles, setProfiles] = useState<PlayerProfile[]>([]);
  const [compatibleOnly, setCompatibleOnly] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState("");
  const [view3D, setView3D] = useState(true);
  const [outerLayer, setOuterLayer] = useState(true);
  const [rotationEnabled, setAutoRotate] = useState(true);
  const [reduced, setReduced] = useState(true);
  const autoRotate = rotationEnabled && !reduced;
  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(motion.matches);
    sync();
    motion.addEventListener("change", sync);
    return () => motion.removeEventListener("change", sync);
  }, []);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [profileError, setProfileError] = useState("");
  const [missing, setMissing] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const canWriteProfile = hasPermission(user, "skin.profile.write");
  const [loadedAttempt, setLoadedAttempt] = useState(-1);
  const [profileAttempt, setProfileAttempt] = useState(0);
  const alive = useRef(false);
  const mutating = useRef(false);
  const showFailure = useEffectEvent((reason: unknown, profiles: boolean) => {
    if (profiles) setProfileError(errorMessage(reason, t("skins.profileLoadFailed")));
    else setError(errorMessage(reason, t("skins.loadFailed")));
  });
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    loadSkin(publicId, token || undefined, controller.signal).then(value => {
      if (!controller.signal.aborted) { setTexture(value); setError(""); setMissing(false); }
    }).catch(reason => {
      if (controller.signal.aborted) return;
      const absent = reason instanceof ApiError && reason.status === 404;
      setMissing(absent);
      if (!absent) showFailure(reason, false);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [loadAttempt, publicId, ready, token]);

  const textureId = baseTexture?.publicId;
  const canEdit = baseTexture?.canEdit;
  useEffect(() => {
    if (!textureId) return;
    const controller = new AbortController();
    const content = canEdit && token
      ? loadOwnedResolvedContent("skins", textureId, locale, token, "en-US", controller.signal)
      : loadResolvedContent(textureId, locale, "en-US", token, controller.signal);
    content.then(value => {
      if (!controller.signal.aborted) setLocalization({ locale, ...value.localization?.fields });
    }).catch(() => {});
    return () => controller.abort();
  }, [canEdit, locale, textureId, token]);

  useEffect(() => {
    if (!ready || !token) return;
    if (!canWriteProfile) return;
    const controller = new AbortController();
    loadMyPlayerProfiles(token, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setLoadedAttempt(profileAttempt);
      setProfiles(value);
      setSelectedProfile(current => value.some(profile => profile.publicId === current) ? current : value[0]?.publicId || "");
      setProfileError("");
    }).catch(reason => { if (!controller.signal.aborted) showFailure(reason, true); });
    return () => controller.abort();
  }, [canWriteProfile, profileAttempt, ready, token]);

  const compatible = (profile: typeof profiles[number]) => texture?.reviewStatus === "approved" && (texture.visibility !== "private" || profile.visibility === "private");
  const options = compatibleOnly ? profiles.filter(compatible) : profiles;
  const selected = options.find(profile => profile.publicId === selectedProfile) ?? options.find(compatible);
  const privateMismatch = texture?.visibility === "private" && selected?.visibility !== "private";
  const canApply = texture?.canUse && texture.reviewStatus === "approved" && selected && !privateMismatch && canWriteProfile;

  async function toggleWardrobe() {
    if (!token || !texture?.canUse || mutating.current) return;
    mutating.current = true;
    setBusy("wardrobe");
    try {
      if (texture.inWardrobe) await removeFromWardrobe(texture.publicId, token);
      else await addToWardrobe(texture.publicId, token);
      if (!alive.current) return;
      setTexture((current) => current ? { ...current, inWardrobe: !texture.inWardrobe } : current);
      notifySite(t(texture.inWardrobe ? "skins.wardrobeRemoved" : "skins.wardrobeAdded"), texture.name, "success");
    } catch (reason) {
      if (alive.current) notifySite(errorMessage(reason, t("skins.actionFailed")), texture.name, "danger");
    } finally {
      mutating.current = false;
      if (alive.current) setBusy("");
    }
  }

  async function applyTexture() {
    if (!token || !texture || !canApply || mutating.current) return;
    mutating.current = true;
    setBusy("apply");
    try {
      const updated = await updatePlayerTextures(
        selected.publicId,
        texture.kind === "skin" ? { skinPublicId: texture.publicId } : { capePublicId: texture.publicId },
        token,
      );
      if (!alive.current) return;
      setProfiles((items) => items.map((item) => item.publicId === updated.publicId ? updated : item));
      setTexture(current => current && { ...current, inWardrobe: true });
      notifySite(t("skins.applied"), texture.name, "success");
    } catch (reason) {
      if (alive.current) notifySite(errorMessage(reason, t("skins.actionFailed")), texture.name, "danger");
    } finally {
      mutating.current = false;
      if (alive.current) setBusy("");
    }
  }

  async function removeTexture() {
    if (!token || !texture || mutating.current || !window.confirm(t("skins.deleteConfirm", { name: texture.name }))) return;
    mutating.current = true;
    setBusy("delete");
    try {
      await deleteSkin(texture.publicId, token);
      if (alive.current) router.replace("/skins");
    } catch (reason) {
      if (alive.current) notifySite(errorMessage(reason, t("skins.deleteFailed")), texture.name, "danger");
      mutating.current = false;
      if (alive.current) setBusy("");
    }
  }

  if (loading) return <StatePanel text={t("common.loading")} />;
  if (missing) return <MissingPage title={t("skins.notFound")} />;
  if (!texture) return <StatePanel text={error || t("skins.notFound")} action={error ? <button className="button-secondary focus-ring mt-4" type="button" onClick={() => { setLoading(true); setLoadAttempt(value => value + 1); }}>{t("common.retry")}</button> : undefined} />;

  const textureURL = skinTextureURL(texture);
  const ownerName = texture.owner?.username || t("skins.anonymous");
  const appearance = skinPreviewAppearance(selected, texture);

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <article className="mx-auto max-w-7xl px-4 py-7">
        {error || profileError ? <div className="mb-4"><p role="alert" className="text-sm text-[var(--red)]">{error || profileError}</p><button className="button-secondary focus-ring mt-2" type="button" onClick={() => { if (error) setLoadAttempt(value => value + 1); if (profileError) { setProfileError(""); setProfileAttempt(value => value + 1); } }}>{t("common.retry")}</button></div> : null}
        <Link className="text-sm font-black text-[var(--accent)] hover:underline" href={library}>← {t("skins.backLibrary")}</Link>
        <div className="mt-5 grid gap-7 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="space-y-5">
            <section className="surface overflow-hidden rounded-lg">
              <div className="grid min-w-0 place-items-center bg-[var(--panel-subtle)]">
                {view3D ? (
                  <SkinViewerCanvas autoRotate={autoRotate} capeUrl={skinTextureURL(appearance.cape)} className="h-[45dvh] lg:h-[520px] w-full" model={appearance.model} showOuterLayer={outerLayer} skinUrl={skinTextureURL(appearance.skin)} />
                ) : (
                  <SkinPreview2D className="h-[45dvh] lg:h-[520px] w-full p-12" kind={texture.kind} label={texture.name} model={texture.model} src={textureURL} />
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] p-3">
                <button className={`focus-ring rounded-md px-3 py-2 text-sm font-bold ${!view3D ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--panel-subtle)]"}`} type="button" aria-pressed={!view3D} onClick={() => setView3D(false)}>{t("skins.preview2D")}</button>
                <button className={`focus-ring rounded-md px-3 py-2 text-sm font-bold ${view3D ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--panel-subtle)]"}`} type="button" aria-pressed={view3D} onClick={() => setView3D(true)}>{t("skins.preview3D")}</button>
                {view3D ? <label className="ml-auto flex items-center gap-2 text-sm font-bold"><input checked={outerLayer} type="checkbox" onChange={(event) => setOuterLayer(event.target.checked)} />{t("skins.outerLayer")}</label> : null}
                {view3D ? <label className="flex items-center gap-2 text-sm font-bold"><input checked={autoRotate} disabled={reduced} type="checkbox" onChange={(event) => setAutoRotate(event.target.checked)} />{t("skins.autoRotate")}</label> : null}
              </div>
            </section>

            <details className="surface rounded-lg p-5 [overflow-wrap:anywhere]">
              <summary className="focus-ring cursor-pointer text-xl font-black">{t("skins.description")}</summary>
              <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-[var(--muted)]">{texture.description || t("skins.noDescription")}</p>
              {texture.tags.length ? <div className="mt-4 flex flex-wrap gap-2">{texture.tags.map((tag) => <span className="rounded-md bg-[var(--panel-subtle)] px-2 py-1 text-xs font-bold" key={tag}>#{tag}</span>)}</div> : null}
            </details>
          </div>

          <aside className="order-first min-w-0 [overflow-wrap:anywhere] lg:order-none space-y-4 lg:sticky lg:top-24 lg:self-start">
            <section className="surface rounded-lg p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[var(--accent)]">{texture.kind === "cape" ? t("skins.kindCape") : texture.model === "slim" ? t("skins.modelSlim") : t("skins.modelDefault")}</p>
                  <h1 className="mt-1 break-words text-3xl font-black">{texture.name}</h1>
                  <code className="mt-2 block text-xs text-[var(--muted)]">{texture.publicId}</code>
                </div>
                <StatusBadge status={texture.reviewStatus} />
              </div>
              <dl className="mt-5 grid gap-3 border-y border-[var(--line)] py-4 text-sm">
                <DetailLine label={t("skins.owner")} value={texture.owner?.id ? <Link className="font-bold text-[var(--accent)]" href={`/user/${texture.owner.id}`}>{ownerName}</Link> : ownerName} />
                <DetailLine label={t("skins.visibility")} value={t(`skins.visibility${capitalize(texture.visibility)}`)} />
                <DetailLine label={t("interaction.adopters")} value={Math.max(0, texture.downloads || 0).toLocaleString(locale)} />
                <DetailLine label={t("skins.createdAt")} value={formatDate(texture.createdAt, locale)} />
              </dl>
              <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
                <a className="button-primary focus-ring text-center" download href={textureURL} target="_blank" rel="noopener noreferrer">{t("skins.download")}</a>
                {token ? <button className="button-secondary focus-ring" disabled={!texture.canUse || Boolean(busy)} type="button" onClick={() => void toggleWardrobe()}>{texture.inWardrobe ? t("skins.removeWardrobe") : t("skins.addWardrobe")}</button> : <Link className="button-secondary focus-ring text-center" href={`/login?next=/skins/${texture.publicId}`}>{t("skins.loginToUse")}</Link>}
                <UnifiedReportButton targetAuthor={ownerName} targetId={texture.publicId} targetSummary={texture.name} targetType="skin" />
                {texture.reviewStatus === "approved" ? <ProjectEditorApplicationButton canEdit={texture.canEdit} projectId={texture.publicId} projectName={texture.name} projectType="skin" returnPath={`/skins/${texture.publicId}`} /> : null}
              </div>
            </section>

            {token && !profileError && (!canWriteProfile || loadedAttempt !== profileAttempt || !profiles.length) ? (
              <section className="surface grid gap-3 rounded-lg p-5">
                <h2 className="font-black">{t("skins.applyToProfile")}</h2>
                {!canWriteProfile ? <p>{t("interaction.noProfileWrite")}</p> : loadedAttempt !== profileAttempt ? <p role="status">{t("common.loading")}</p> : <>
                  <p>{t("interaction.noProfiles")}</p>
                  {hasPermission(user, "skin.profile.create") && <Link className="button-primary focus-ring" href="/user?section=players" target="_blank" rel="noopener">{t("skins.manageProfiles")} ↗</Link>}
                  <IconButton icon="refresh" label={t("interaction.reloadProfiles")} onClick={() => setProfileAttempt(value => value + 1)} />
                </>}
              </section>
            ) : token && !profileError && profiles.length ? (
              <section className="surface rounded-lg p-5">
                <h2 className="font-black">{t("skins.applyToProfile")}</h2>
                <p className="mt-1 text-sm text-[var(--muted)]">{t(texture.reviewStatus !== "approved" ? "skins.applyApprovalHint" : texture.visibility === "private" ? "skins.applyPrivateHint" : "skins.selectProfileHint")}</p>
                <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={compatibleOnly} onChange={e => setCompatibleOnly(e.target.checked)} />{t("skins.compatibleOnly")}</label>
                <select aria-label={t("skins.applyToProfile")} className="field mt-4" disabled={Boolean(busy)} value={selected?.publicId ?? ""} onChange={(event) => setSelectedProfile(event.target.value)}>
                  {options.map((profile) => <option disabled={!compatible(profile)} key={profile.publicId} value={profile.publicId}>{profile.name}</option>)}
                </select>
                <button className="button-primary focus-ring mt-3 w-full" disabled={!canApply || Boolean(busy)} type="button" onClick={() => void applyTexture()}>{busy === "apply" ? t("skins.saving") : t("skins.apply")}</button>
              </section>
            ) : null}

            {texture.canEdit ? (
              <section className="surface rounded-lg p-5">
                <div className="flex items-center justify-between gap-3"><h2 className="font-black">{t("skins.manageTexture")}</h2><IconLink icon="edit" label={t("common.edit")} href={`/skins/${texture.publicId}/edit`} target="_blank" rel="noopener noreferrer" /></div>
                <button className="mt-4 text-sm font-bold text-[var(--red)] hover:underline" disabled={Boolean(busy)} type="button" onClick={() => void removeTexture()}>{t("skins.deleteTexture")}</button>
              </section>
            ) : null}
          </aside>
        </div>
        <div className="mb-4"><ProjectFollowButton publicId={publicId} /></div>
        <CommentSection targetKey={publicId} targetType="skin" />
      </article>
    </main>
  );
}

function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const color = status === "approved" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : status === "rejected" ? "bg-red-500/15 text-red-700 dark:text-red-300" : "bg-amber-500/15 text-amber-700 dark:text-amber-300";
  return <span className={`rounded-md px-2 py-1 text-xs font-black ${color}`}>{t(`skins.review${capitalize(status)}`)}</span>;
}

function DetailLine({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-4"><dt className="text-[var(--muted)]">{label}</dt><dd className="text-right font-bold">{value}</dd></div>;
}

function StatePanel({ text, action }: { text: string; action?: React.ReactNode }) {
  return <main className="grid min-h-[65vh] place-items-center px-4"><div className="surface w-full max-w-lg rounded-lg p-8 text-center font-bold text-[var(--muted)]"><p>{text}</p>{action}</div></main>;
}

function formatDate(value: string, locale: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(date);
}

function capitalize(value: string) {
  return value ? value.slice(0, 1).toUpperCase() + value.slice(1) : "Pending";
}

function errorMessage(reason: unknown, fallback: string) {
  return reason instanceof Error ? reason.message : fallback;
}
