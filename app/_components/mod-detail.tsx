"use client";

import { Icon } from "./ui/icon";
import { IconLink } from "./ui/icon-button";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ProjectSections } from "./project-sections";
import { ProjectGallery } from "./project-gallery";
import { hasPermission, hasProjectEditPermission, useAuthSnapshot } from "../_lib/auth";
import { ModCatalogEntry } from "../_lib/mod-catalog-data";
import { useI18n } from "../_lib/i18n-provider";
import { useCatalogTitle } from "./use-catalog-title";
import { MarkdownRenderer } from "./markdown-renderer";
import { ModCatalogData } from "./mod-catalog-data";
import { fileManagerHref } from "../_lib/project-download-api";
import { ProjectDownloads } from "./project-downloads";
import { CommentSection } from "./comment-section";
import { CreatorAttributions } from "./creator-identity";
import { RelatedCommunityPosts } from "./community-post-catalog";
import { ReviewAwareEditAction } from "./review-edit-lock";
import { RatingPanel } from "./rating-panel";
import { ProjectChangelog } from "./project-changelog";
import { ContentMetricsPanel } from "./content-metrics-panel";
import { ProjectAutoUpdateSettings } from "./project-auto-update-settings";
import { UnifiedReportButton } from "./unified-report-dialog";
import { ProjectFavoriteButton } from "./project-favorite-button";
import { ProjectFollowButton } from "./project-follow-button";
import { ProjectEditorApplicationButton } from "./project-editor-application";
import { useProjectDetailTab } from "./use-project-detail-tab";

const MOD_DETAIL_TABS = ["introduction", "relationships", "data", "downloads", "changelog", "gallery", "discussion", "tutorial", "issues", "news"] as const;
type DetailTab = (typeof MOD_DETAIL_TABS)[number];

export function ModDetail({ mod, bodyLanguage, translatedName, fallback }: { mod: ModCatalogEntry; bodyLanguage?: string; translatedName?: string; fallback?: boolean }) {
  const { locale, t } = useI18n();
  const { token, user } = useAuthSnapshot();
  const { tab: requested, selectTab } = useProjectDetailTab<DetailTab>(MOD_DETAIL_TABS, "introduction");
  const published = mod.reviewStatus === "approved";
  const tab = published ? requested : "introduction";
  const [favoriteCount, setFavoriteCount] = useState(mod.stats?.favorites);
  const [info, setInfo] = useState(false);
  const isChinese = locale.startsWith("zh");
  const displayName = translatedName || (isChinese && mod.localizedName ? mod.localizedName : mod.name);
  useCatalogTitle(published ? displayName : undefined);
  const secondaryName = displayName === mod.name ? mod.localizedName : mod.name;
  const summary = mod.summary || (mod.descriptionKey ? t(mod.descriptionKey) : "");
  const canManage = hasPermission(user, `project.download.upload.${mod.uniqueId}`);
  const canEdit = hasProjectEditPermission(user, mod.uniqueId);

  return (
    <main className="min-h-screen [overflow-wrap:anywhere] bg-[var(--background)] text-[var(--foreground)]">
      <header className="border-b border-[var(--line)] bg-[var(--panel)]">
        <div className="mx-auto max-w-7xl px-4 py-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link className="target-link text-sm font-bold text-[var(--accent)] hover:underline" href="/mods">{t("mods.detail.back")}</Link>
            {published ? <div className="flex flex-wrap items-center gap-2">
              {token && <ProjectAutoUpdateSettings key={mod.uniqueId} projectId={mod.uniqueId} projectType="mod" token={token} />}
              <IconLink icon="history" href={`/mods/${encodeURIComponent(mod.siteId)}/history`} label={t("mods.detail.history")} />
              <UnifiedReportButton targetAuthor={mod.authors.join("、")} targetId={mod.uniqueId} targetSummary={displayName} targetType="mod" /><ProjectEditorApplicationButton canEdit={canEdit} projectId={mod.uniqueId} projectName={displayName} projectType="mod" returnPath={`/mods/${mod.siteId}`} /><ReviewAwareEditAction canEdit={canEdit} editHref={`/mods/${mod.siteId}/edit`} entityType="mod" publicId={mod.uniqueId} />
            </div> : <div className="flex flex-wrap gap-2">
              <Link prefetch={false} className="button-secondary focus-ring" href={`/mods/${encodeURIComponent(mod.siteId)}/history`}>{t("interaction.reviewProgress")}</Link>
              {token && <Link prefetch={false} className="button-secondary focus-ring" href="/user?section=drafts">{t("interaction.backDrafts")}</Link>}
            </div>}
          </div>
          <div className="mt-5 flex items-start gap-3 sm:gap-5">
            <ModIcon icon={mod.icon} name={displayName} alt={t("mods.card.iconAlt", { name: displayName })} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-bold">{mod.abbreviation ? `[${mod.abbreviation}] ` : ""}{displayName}</h1>
                <StatusBadge>{t(`mods.statuses.${mod.status}`)}</StatusBadge>
                {mod.certified ? <StatusBadge accent>{t("mods.card.verified")}</StatusBadge> : null}
                {mod.reviewStatus === "pending" ? <StatusBadge warning>{t("mods.detail.pendingReview")}</StatusBadge> : null}
              </div>
              {secondaryName && secondaryName !== displayName ? <p className="mt-1 font-semibold text-[var(--muted)]">{secondaryName}</p> : null}
              {(published || canManage) && <div className="mt-3 flex flex-wrap items-center gap-2">
                {published && <>
                  <Link prefetch={false} className="button-primary" href={`/mods/${encodeURIComponent(mod.siteId)}?tab=downloads`}>
                    <Icon name="download" />{t("mods.card.viewDownloads")}
                  </Link>
                  <ProjectFollowButton publicId={mod.uniqueId} />
                  <ProjectFavoriteButton type="mod" publicId={mod.uniqueId} title={displayName} count={favoriteCount} onCountChange={setFavoriteCount} />
                </>}
                {canManage && tab !== "downloads" && (
                  <Link prefetch={false} className="button-secondary focus-ring" href={fileManagerHref(mod.uniqueId)}>
                    <Icon name="folder" />{t("releases.jar")}
                  </Link>
                )}
              </div>}
              <p className="mt-2 text-sm font-semibold">{[...mod.loaders.slice(0, 3), ...mod.versions.slice(0, 3)].join(" · ")}{mod.versions.length > 3 || mod.loaders.length > 3 ? " …" : ""}</p>
              {summary ? <p className="mt-4 max-w-4xl text-sm leading-7 text-[var(--muted)] sm:text-base">{summary}</p> : null}
              <div className="mt-4 flex flex-wrap gap-2"><DetailTag>{t(`mods.categories.${mod.primaryCategory}`)}</DetailTag>{mod.tags.slice(0, 6).map((tag) => <DetailTag key={tag}>{t(`mods.tags.${tag}`)}</DetailTag>)}</div>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 py-6 lg:px-6">
        {published && <ProjectSections project="mods" current={tab} tabs={MOD_DETAIL_TABS} onSelect={selectTab} />}
        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0">
            {tab === "data" ? <ModDataTab mod={mod} canEdit={canEdit} token={token} /> : null}
            {tab === "relationships" ? <ModRelationshipsTab mod={mod} /> : null}
            {tab === "downloads" ? <ProjectDownloads projectType="mod" projectId={mod.uniqueId} token={token} suggestedVersions={mod.versions} suggestedLoaders={mod.loaders} /> : null}
            {tab === "changelog" ? <ProjectChangelog targetId={mod.uniqueId} targetType="mod" /> : null}
            {tab === "introduction" && <>
              {bodyLanguage && <p role="status" className="mb-2 text-sm text-[var(--muted)]">{t(fallback ? "interaction.fallbackLanguage" : "interaction.readLanguage", { language: bodyLanguage })}</p>}
              <div lang={bodyLanguage}><ModIntroductionTab mod={mod} /></div>
            </>}
            {tab === "gallery" ? <ProjectGallery published images={mod.galleryImages ?? []} emptyText={t("mods.detail.emptyGallery")} /> : null}
            {tab === "discussion" ? <RelatedCommunityPosts kind="discussion" modId={mod.uniqueId} /> : null}
            {tab === "tutorial" ? <RelatedCommunityPosts kind="tutorial" modId={mod.uniqueId} /> : null}
            {tab === "issues" ? <RelatedCommunityPosts kind="issue" modId={mod.uniqueId} /> : null}
            {tab === "news" ? <RelatedCommunityPosts kind="news" modId={mod.uniqueId} /> : null}
            {published && <CommentSection targetKey={mod.uniqueId} targetType="mod" />}
          </div>
          <aside className="min-w-0 space-y-4">
            <button className="button-secondary focus-ring min-h-11 w-full lg:hidden" type="button" aria-expanded={info} onClick={() => setInfo(open => !open)}>{t("mods.detail.compatibility")} · {t("mods.detail.projectInfo")}</button>
            <div className={`${info ? "block" : "hidden"} space-y-4 lg:block`}>
              <SidebarSection title={t("mods.detail.compatibility")}>
                <DetailLine label={t("mods.card.versions")} value={mod.versions.join("、") || t("mods.detail.notProvided")} />
                <DetailLine label={t("mods.card.loaders")} value={mod.loaders.join("、") || t("mods.detail.notProvided")} />
                <DetailLine label={t("mods.card.environment")} value={t(`mods.environments.${mod.environment}`)} />
              </SidebarSection>
            </div>
            {published && <>
              <RatingPanel sidebar favoriteCount={favoriteCount} onFavoriteCount={setFavoriteCount} targetId={mod.uniqueId} targetName={displayName} targetType="mod" />
              <ContentMetricsPanel sidebar publicId={mod.uniqueId} />
            </>}
            <div className={info ? "block" : "hidden lg:block"}>
              <ModSidebar mod={mod} locale={locale} />
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}

function ModSidebar({ mod, locale }: { mod: ModCatalogEntry; locale: string }) {
  const { t } = useI18n();
  return <div className="space-y-4"><SidebarSection title={t("mods.detail.projectInfo")}><DetailLine label={t("mods.detail.siteId")} value={mod.siteId} /><DetailLine label={t("mods.detail.uniqueId")} value={mod.uniqueId} /><DetailLine label={t("mods.submission.fields.modId")} value={mod.modId || t("mods.detail.notProvided")} /><DetailLine label={t("mods.submission.fields.sourceStatus")} value={t(`mods.sources.${mod.sourceStatus}`)} /><DetailLine label={t("mods.detail.license")} value={mod.license} /><DetailLine label={t("mods.card.updated")} value={formatDate(mod.updatedAt, locale)} /></SidebarSection><SidebarSection title={t("mods.detail.team")}><ModCreatorAttributions mod={mod} /></SidebarSection>{mod.links?.length ? <SidebarSection title={t("mods.detail.relatedLinks")}><div className="grid grid-cols-2 gap-2">{mod.links.map((link, index) => <a className="focus-ring min-w-0 rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2 text-center text-sm font-bold hover:border-[var(--accent)] hover:text-[var(--accent)]" href={link.url} key={`${link.type}-${index}`} rel="noreferrer" target="_blank" title={link.note || t(`mods.submission.linkTypes.${link.type}`)}><span className="block truncate">{t(`mods.submission.linkTypes.${link.type}`)}</span></a>)}</div></SidebarSection> : null}</div>;
}

function ModCreatorAttributions({ mod }: { mod: ModCatalogEntry }) {
  const { t } = useI18n();
  if (!mod.authorDetails?.length) return <p className="text-sm font-semibold text-[var(--muted)]">{mod.authors.join("、") || t("mods.detail.notProvided")}</p>;
  return <CreatorAttributions authors={mod.authorDetails}/>;
}

function ModDataTab({ mod, canEdit, token }: { mod: ModCatalogEntry; canEdit: boolean; token: string }) {
  return <ModCatalogData siteId={mod.siteId} token={token} canEdit={canEdit} />;
}

function ModIntroductionTab({ mod }: { mod: ModCatalogEntry }) {
  const { t } = useI18n();
  const summary = mod.summary || (mod.descriptionKey ? t(mod.descriptionKey) : "");
  return <DetailSection title={t("mods.detail.introduction")}>{mod.bodyMarkdown ? <div className="markdown-preview min-w-0"><MarkdownRenderer emptyText={t("mods.detail.noIntroduction")} markdown={mod.bodyMarkdown} /></div> : <p className="leading-7 text-[var(--muted)]">{summary || t("mods.detail.noIntroduction")}</p>}</DetailSection>;
}

function ModRelationshipsTab({ mod }: { mod: ModCatalogEntry }) {
  const { t } = useI18n();
  if (!mod.relationshipGroups?.length) return <EmptyState text={t("mods.detail.noRelationships")} />;
  return <div className="grid gap-4">{mod.relationshipGroups.map((group, index) => <section key={index} className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5"><h3 className="font-black">{group.label || [group.loader, group.minecraftVersions.join(", "), group.modVersion].filter(Boolean).join(" / ") || t("mods.submission.commonCondition")}</h3><div className="mt-4 grid gap-3">{(["dependency", "integration", "conflict"] as const).map((type) => { const items = group.relationships.filter((item) => item.type === type); const labelKey = group.direction === "incoming" ? `mods.submission.incomingRelationshipTypes.${type}` : `mods.submission.relationshipTypes.${type}`; return items.length ? <div key={type}><strong className="text-sm text-[var(--muted)]">{t(labelKey)}</strong><div className="mt-2 flex flex-wrap gap-2">{items.map((item, itemIndex) => item.relatedModSiteId ? <Link key={`${item.relatedModName}-${itemIndex}`} className="rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2 text-sm font-bold hover:border-[var(--accent)] hover:text-[var(--accent)]" href={`/mods/${encodeURIComponent(item.relatedModSiteId)}`}>{item.relatedModName}</Link> : <span key={`${item.relatedModIdentifier}-${itemIndex}`} className="inline-flex items-center gap-2 rounded-md border border-dashed border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2 text-sm font-bold"><span className="grid h-6 w-6 place-items-center rounded bg-[var(--panel)] font-black">?</span>{item.relatedModIdentifier || item.relatedModName}</span>)}</div></div> : null; })}</div></section>)}</div>;
}

function ModIcon({ icon, name, alt }: { icon: string; name: string; alt: string }) {
  if (!icon) return <div className="grid h-24 w-24 shrink-0 place-items-center rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] text-3xl font-black text-[var(--accent)] sm:h-28 sm:w-28">{name.slice(0, 1).toUpperCase()}</div>;
  return <Image unoptimized className="h-14 w-14 shrink-0 rounded-lg border border-[var(--line)] object-contain sm:h-28 sm:w-28" src={icon} alt={alt} width={112} height={112} />;
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) { return <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-5 sm:p-6"><h2 className="text-xl font-black">{title}</h2><div className="mt-5">{children}</div></section>; }
function SidebarSection({ title, children }: { title: string; children: React.ReactNode }) { return <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4"><h2 className="font-black">{title}</h2><div className="mt-4 grid gap-3">{children}</div></section>; }
function DetailLine({ label, value }: { label: string; value: string }) { return <div className="grid gap-1"><span className="text-sm font-bold text-[var(--muted)]">{label}</span><span className="break-words text-sm font-semibold">{value}</span></div>; }
function DetailTag({ children }: { children: React.ReactNode }) { return <span className="rounded-md border border-[var(--line)] bg-[var(--panel-subtle)] px-2.5 py-1 text-sm font-bold">{children}</span>; }
function StatusBadge({ children, accent = false, warning = false }: { children: React.ReactNode; accent?: boolean; warning?: boolean }) { const colors = accent ? "border-[var(--accent)] text-[var(--accent)]" : warning ? "border-[var(--warning)] text-[var(--warning)]" : "border-[var(--line)] bg-[var(--panel-subtle)]"; return <span className={`rounded-md border px-2 py-1 text-xs font-bold ${colors}`}>{children}</span>; }
function EmptyState({ text }: { text: string }) { return <div className="grid min-h-64 place-items-center rounded-lg border border-dashed border-[var(--line)] bg-[var(--panel)] p-6 text-center font-bold text-[var(--muted)]">{text}</div>; }
function formatDate(value: string, locale: string) { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date); }
