"use client";

import { simpleProjectOptionLabel } from "../_lib/simple-project-facets.mts";
import { ProjectSections } from "./project-sections";
import { Icon } from "./ui/icon";
import { IconLink } from "./ui/icon-button";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useMemo } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { useCatalogTitle } from "./use-catalog-title";
import {
  largeProjectIconURL,
  largeProjectPath,
  localizedSimpleProject,
  simpleProjectConfig,
  simpleProjectIconURL,
  type SimpleProjectRecord,
  type SimpleProjectType,
} from "../_lib/simple-project-api";
import { CommentSection } from "./comment-section";
import { RelatedCommunityPosts } from "./community-post-catalog";
import { CreatorAttributions } from "./creator-identity";
import { MarkdownRenderer } from "./markdown-renderer";
import { ProjectGallery } from "./project-gallery";
import { ProjectDownloads } from "./project-downloads";
import { ProjectChangelog } from "./project-changelog";
import { ReviewAwareEditAction } from "./review-edit-lock";
import { RatingPanel } from "./rating-panel";
import { ContentMetricsPanel } from "./content-metrics-panel";
import { ProjectAutoUpdateSettings } from "./project-auto-update-settings";
import { UnifiedReportButton, type ReportTargetType } from "./unified-report-dialog";
import { ProjectFavoriteButton } from "./project-favorite-button";
import { ProjectFollowButton } from "./project-follow-button";
import { ProjectEditorApplicationButton } from "./project-editor-application";
import { ProjectDetailLoadFeedback, useProjectDetailQuery } from "./project-detail-load-boundary";
import { useProjectDetailTab } from "./use-project-detail-tab";

const PROJECT_DETAIL_TABS = [
  "introduction",
  "downloads",
  "changelog",
  "gallery",
  "discussion",
  "tutorial",
  "issues",
  "news",
] as const;
type ProjectTab = (typeof PROJECT_DETAIL_TABS)[number];

export function SimpleProjectDetailLoader({ projectType, siteId }: { projectType: SimpleProjectType; siteId: string }) {
  const auth = useAuthSnapshot();
  const { token } = auth;
  const { t } = useI18n();
  const load = useCallback(
    (signal: AbortSignal) => {
      return apiRequest<SimpleProjectRecord>(
        `/api/v1/content-projects/${projectType}/${encodeURIComponent(siteId)}`,
        { signal },
        token,
      );
    },
    [projectType, siteId, token],
  );
  const { state, retry } = useProjectDetailQuery<SimpleProjectRecord>(auth, `${projectType}:${siteId}`, load);
  if (state.status === "ready") return <SimpleProjectDetail record={state.data} token={token} />;
  return (
    <ProjectDetailLoadFeedback
      errorTitle={t("largeProjects.detail.loadFailed")}
      notFoundTitle={t("largeProjects.detail.notFound")}
      onRetry={retry}
      state={state}
    />
  );
}

function SimpleProjectDetail({ record, token }: { record: SimpleProjectRecord; token: string }) {
  const { locale, t } = useI18n();
  const { tab, selectTab } = useProjectDetailTab<ProjectTab>(PROJECT_DETAIL_TABS, "introduction");

  const localization = localizedSimpleProject(record, locale);
  const name = localization.name || record.siteId;
  useCatalogTitle(record.reviewStatus === "approved" ? name : undefined);
  const information = useMemo(() => projectInformation(record), [record]);

  return (
    <main className="min-h-screen [overflow-wrap:anywhere] bg-[var(--background)] text-[var(--foreground)]">
      <header className="border-b border-[var(--line)] bg-[var(--panel)]">
        <div className="mx-auto max-w-7xl px-4 py-6">
          <ProjectActions record={record} name={name} />
          <div className="mt-5 flex flex-col gap-5 sm:flex-row">
            <ProjectIcon icon={simpleProjectIconURL(record)} name={name} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-bold">
                  {record.abbreviation ? `[${record.abbreviation}] ` : ""}
                  {name}
                </h1>
                {record.reviewStatus === "pending" ? (
                  <span className="rounded border border-[var(--warning)] px-2 py-1 text-xs font-black text-[var(--warning)]">
                    {t("mods.detail.pendingReview")}
                  </span>
                ) : null}
              </div>
              <p className="mt-2 font-mono text-xs text-[var(--muted)]">
                {record.id} · {record.siteId}
              </p>
              <p
                className="mt-4 max-w-4xl text-sm leading-7 text-[var(--muted)] sm:text-base"
                lang={localization.summaryLocale || undefined}
              >
                {localization.summaryLocale && localization.summaryLocale !== locale && localization.summary && (
                  <small>{localization.summaryLocale} · </small>
                )}
                {localization.summary || t("largeProjects.catalog.noSummary")}
              </p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
          <Link className="button-primary" href={`${simpleProjectConfig(record.projectType).path}/${encodeURIComponent(record.siteId)}?tab=downloads`}>
            <Icon name="download" />{t("mods.card.viewDownloads")}
          </Link>
          <ProjectFollowButton publicId={record.id} />
          {record.reviewStatus === "approved" && <ProjectFavoriteButton type={record.projectType} publicId={record.id} title={name} />}
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl px-4 py-6 lg:px-6">
        <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
          <h2 className="text-xl font-black">{t("mods.detail.compatibility")}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Detail label={t("largeProjects.fields.minecraftVersions")} value={record.minecraftVersions.join("、")} />
            <Detail
              label={t("largeProjects.fields.loaders")}
              value={record.loaders.map(value => simpleProjectOptionLabel(value, t)).join("、")}
            />
            {information.map((item) => (
              <Detail
                key={item.label}
                label={t(item.label)}
                value={item.values.map(value => simpleProjectOptionLabel(value, t)).join("、")}
              />
            ))}
          </div>
        </section>
        <div className="mt-5">
          <ProjectSections project="largeProjects" current={tab} tabs={PROJECT_DETAIL_TABS} onSelect={selectTab} />
        </div>
        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0">
            <ProjectContent {...{ tab, record, token, localization, locale }} />
            {token && record.projectType !== "addon" ? (
              <ProjectAutoUpdateSettings projectId={record.id} projectType={record.projectType} token={token} />
            ) : null}
            <CommentSection targetKey={record.id} targetType={record.projectType} />
          </div>
          <ProjectSidebar record={record} name={name} />
        </div>
      </div>
    </main>
  );
}

function projectInformation(record: SimpleProjectRecord) {
  const result: Array<{ label: string; values: string[] }> = [];
  if (record.resolution) result.push({ label: "largeProjects.fields.resolution", values: [record.resolution] });
  if (record.performance) result.push({ label: "largeProjects.fields.performance", values: [record.performance] });
  if (record.mapSize) result.push({ label: "largeProjects.fields.mapSize", values: [record.mapSize] });
  return result;
}

function reportTypeForProject(projectType: SimpleProjectType): ReportTargetType {
  return projectType === "shader_pack" ? "shader" : projectType;
}

function ProjectIcon({ icon, name }: { icon: string; name: string }) {
  return icon ? (
    <Image
      unoptimized
      alt=""
      className="h-24 w-24 shrink-0 rounded-xl border border-[var(--line)] object-contain sm:h-28 sm:w-28"
      height={112}
      src={icon}
      width={112}
    />
  ) : (
    <span className="grid h-24 w-24 shrink-0 place-items-center rounded-xl bg-[var(--accent-soft)] text-2xl font-black text-[var(--accent)] sm:h-28 sm:w-28">
      {[...name].slice(0, 2).join("")}
    </span>
  );
}
function Detail({ label, value }: { label: string; value: string }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-1">
      <span className="text-sm font-bold text-[var(--muted)]">{label}</span>
      <span className="break-words text-sm font-semibold">{value || t("mods.detail.notProvided")}</span>
    </div>
  );
}

function ProjectLinks({ links }: { links: SimpleProjectRecord["links"] }) {
  const { t } = useI18n();
  if (!links.length) return null;
  return (
    <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
      <h2 className="font-black">{t("mods.submission.sections.links")}</h2>
      <div className="mt-3 grid gap-2">
        {links.map((link, index) => (
          <a
            className="rounded-md border border-[var(--line)] px-3 py-2 text-sm font-bold hover:border-[var(--accent)] hover:text-[var(--accent)]"
            href={link.url}
            key={`${link.type}-${index}`}
            rel="noreferrer"
            target="_blank"
            title={link.url}
          >
            {t(`mods.submission.linkTypes.${link.type}`)} · {URL.canParse(link.url) ? new URL(link.url).host : link.url}
            <span className="block font-normal [overflow-wrap:anywhere]">{link.note || link.url}</span>
          </a>
        ))}
      </div>
    </section>
  );
}

function CreatorSection({ record }: { record: SimpleProjectRecord }) {
  const { t } = useI18n();
  return (
    <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
      <h2 className="font-black">{t("mods.detail.team")}</h2>
      <div className="mt-4 grid gap-3">
        {record.authors.length ? (
          <CreatorAttributions authors={record.authors} />
        ) : (
          <p className="text-sm text-[var(--muted)]">{t("mods.detail.notProvided")}</p>
        )}
      </div>
    </section>
  );
}

function ParentProjects({ record }: { record: SimpleProjectRecord }) {
  const { t } = useI18n();
  return (
    <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
      <h2 className="font-black">{t("largeProjects.fields.parentProjects")}</h2>
      <div className="mt-3 grid gap-2">
        {record.parentProjects.map((parent, index) => {
          const iconUrl = largeProjectIconURL(parent);
          const content = (
            <>
              <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded bg-[var(--panel-subtle)]">
                {iconUrl ? (
                  <Image unoptimized alt="" height={40} src={iconUrl} width={40} />
                ) : parent.unresolved ? (
                  "?"
                ) : (
                  [...(parent.name || parent.identifier || "R")].slice(0, 2).join("")
                )}
              </span>
              <span className="min-w-0">
                <strong className="block truncate">{parent.name || parent.identifier}</strong>
                <small className="text-[var(--muted)]">{t(`largeProjects.types.${parent.type}`)}</small>
              </span>
            </>
          );
          return parent.publicId && parent.siteId ? (
            <Link
              className="flex items-center gap-3 rounded-lg border border-[var(--line)] p-2 hover:border-[var(--accent)]"
              href={largeProjectPath(parent.type, parent.siteId)}
              key={parent.publicId}
            >
              {content}
            </Link>
          ) : (
            <div
              className="flex items-center gap-3 rounded-lg border border-[var(--line)] p-2"
              key={`${parent.type}-${parent.identifier}-${index}`}
            >
              {content}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ProjectActions({ record, name }: { record: SimpleProjectRecord; name: string }) {
  const { t } = useI18n();
  const config = simpleProjectConfig(record.projectType);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Link className="text-sm font-bold text-[var(--accent)] hover:underline" href={config.path}>
        ← {t("largeProjects.detail.back")}
      </Link>
      <div className="flex flex-wrap gap-2">
        <IconLink icon="history" href={`${config.path}/${encodeURIComponent(record.siteId)}/history`} label={t("mods.detail.history")} />
        <UnifiedReportButton
          targetAuthor={record.authors
            .map((item) => item.name)
            .filter(Boolean)
            .join("、")}
          targetId={record.id}
          targetSummary={name}
          targetType={reportTypeForProject(record.projectType)}
        />
        <ProjectEditorApplicationButton
          canEdit={Boolean(record.canEdit)}
          projectId={record.id}
          projectName={name}
          projectType={record.projectType}
          returnPath={`${config.path}/${record.siteId}`}
        />
        <ReviewAwareEditAction
          canEdit={Boolean(record.canEdit)}
          editHref={`${config.path}/${record.siteId}/edit`}
          entityType={record.projectType}
          publicId={record.id}
        />
      </div>
    </div>
  );
}
function ProjectContent({
  tab,
  record,
  token,
  localization,
  locale,
}: {
  tab: ProjectTab;
  record: SimpleProjectRecord;
  token: string;
  localization: ReturnType<typeof localizedSimpleProject>;
  locale: string;
}) {
  const { t } = useI18n();
  return (
    <>
      {" "}
      {tab === "introduction" ? (
        <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
          <div lang={localization.bodyLocale || undefined}>
            {localization.bodyLocale && localization.bodyLocale !== locale && localization.bodyMarkdown && (
              <small>{localization.bodyLocale}</small>
            )}
            <MarkdownRenderer emptyText={t("mods.detail.notProvided")} markdown={localization.bodyMarkdown} />
          </div>
        </section>
      ) : null}
      {tab === "downloads" ? (
        <ProjectDownloads
          projectType={record.projectType}
          projectId={record.id}
          token={token}
          suggestedVersions={record.minecraftVersions}
          suggestedLoaders={record.loaders}
        />
      ) : null}
      {tab === "changelog" ? <ProjectChangelog targetId={record.id} targetType={record.projectType} /> : null}
      {tab === "gallery" ? (
        <ProjectGallery
          published={record.reviewStatus === "approved"}
          images={record.galleryImages}
          emptyText={t("mods.detail.emptyGallery")}
        />
      ) : null}
      {tab === "discussion" ? <RelatedCommunityPosts kind="discussion" modId={record.id} /> : null}
      {tab === "tutorial" ? <RelatedCommunityPosts kind="tutorial" modId={record.id} /> : null}
      {tab === "issues" ? <RelatedCommunityPosts kind="issue" modId={record.id} /> : null}
      {tab === "news" ? <RelatedCommunityPosts kind="news" modId={record.id} /> : null}
    </>
  );
}
function ProjectSidebar({ record, name }: { record: SimpleProjectRecord; name: string }) {
  const { t } = useI18n();
  return (
    <aside className="min-w-0 space-y-4">
      <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
        <h2 className="font-black">{t("mods.detail.projectInfo")}</h2>
        <div className="mt-4 grid gap-3">
          <Detail
            label={t("largeProjects.fields.categories")}
            value={record.categories.map(value => simpleProjectOptionLabel(value, t)).join("、")}
          />
          <Detail
            label={t("largeProjects.fields.features")}
            value={record.features.map(value => simpleProjectOptionLabel(value, t)).join("、")}
          />
          <Detail label={t("mods.detail.license")} value={record.license} />
        </div>
      </section>
      <RatingPanel sidebar targetId={record.id} targetName={name} targetType={record.projectType} />
      <ContentMetricsPanel sidebar publicId={record.id} />
      <ProjectLinks links={record.links} />
      {record.projectType === "addon" ? <ParentProjects record={record} /> : null}
      <CreatorSection record={record} />
    </aside>
  );
}
