"use client";
import { SubmissionReceipt } from "./submission-receipt";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import {
  loadProjectChangelogCategories,
  loadProjectChangelogs,
  type ChangelogCollection,
  type ChangelogTargetType,
} from "../_lib/project-changelog-api";
import { MinecraftVersionPicker } from "./minecraft-version-picker";
import { MarkdownRenderer } from "./markdown-renderer";
import { PageFeedback } from "./page-feedback";

type ChangelogGroup = { id: string; label: string; kind: "category" | "minecraft" };

export function ProjectChangelog({ targetId, targetType }: { targetId: string; targetType: ChangelogTargetType }) {
  const { locale } = useI18n();
  const auth = useAuthSnapshot();
  const pathname = usePathname();
  const router = useRouter();
  const query = useSearchParams();
  const categoryId = query.get("categoryId") || "";
  const minecraftVersion = query.get("changelogVersion") || "";
  const activeGroup = categoryId ? `tag:${categoryId}` : minecraftVersion ? `mc:${minecraftVersion}` : "";

  function selectGroup(group: string) {
    if (group === activeGroup) return;
    const params = new URLSearchParams(query.toString());
    params.delete("categoryId");
    params.delete("changelogVersion");
    if (group.startsWith("tag:")) params.set("categoryId", group.slice(4));
    else if (group.startsWith("mc:")) params.set("changelogVersion", group.slice(3));
    router.push(pathname + (params.size ? "?" + params : "") + window.location.hash, { scroll: false });
  }

  return (
    <div id="changelog">
      <SubmissionReceipt scope={"changelog:" + targetType + ":" + targetId} />
      <ChangelogTimeline
        key={JSON.stringify([
          targetType,
          targetId,
          auth.generation,
          auth.user?.permissionVersion,
          auth.user?.rbacVersion,
          auth.user?.projectAclVersion,
          locale,
          categoryId,
        ])}
        activeGroup={activeGroup}
        categoryId={categoryId}
        onSelectGroup={selectGroup}
        ready={auth.ready}
        targetId={targetId}
        targetType={targetType}
        token={auth.token}
      />
    </div>
  );
}

function ChangelogTimeline({
  targetId,
  targetType,
  activeGroup,
  categoryId,
  onSelectGroup,
  ready,
  token,
}: {
  targetId: string;
  targetType: ChangelogTargetType;
  activeGroup: string;
  categoryId: string;
  onSelectGroup: (group: string) => void;
  ready: boolean;
  token: string;
}) {
  const { locale, t } = useI18n();
  const [collection, setCollection] = useState<ChangelogCollection>();
  const [message, setMessage] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingCategories, setLoadingCategories] = useState(false);
  const categoryRequest = useRef<AbortController | null>(null);
  const pageRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!ready || !targetId) return;
    const controller = new AbortController();
    loadProjectChangelogs(targetType, targetId, locale, token, controller.signal, "", 20, categoryId)
      .then((value) => {
        if (!controller.signal.aborted) {
          setCollection(value);
          setMessage("");
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : t("changelog.loadFailed"));
      });
    return () => {
      controller.abort();
      pageRequest.current?.abort();
      categoryRequest.current?.abort();
    };
  }, [categoryId, locale, ready, t, targetId, targetType, token]);

  async function loadMore() {
    if (!collection?.nextCursor || pageRequest.current) return;
    setLoadingMore(true);
    setMessage("");
    const controller = new AbortController();
    pageRequest.current = controller;
    try {
      const page = await loadProjectChangelogs(
        targetType,
        targetId,
        locale,
        token,
        controller.signal,
        collection.nextCursor,
        collection.limit,
        categoryId,
      );
      setCollection((current) => {
        if (controller.signal.aborted) return current;
        if (!current) return page;
        const items = new Map(current.items.map((item) => [item.id, item]));
        page.items.forEach((item) => items.set(item.id, item));
        return {
          ...current,
          limit: page.limit,
          hasMore: page.hasMore,
          nextCursor: page.nextCursor,
          items: [...items.values()],
        };
      });
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : t("changelog.loadFailed"));
    } finally {
      pageRequest.current = null;
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  async function loadMoreCategories() {
    if (!collection?.categoriesNextCursor || categoryRequest.current) return;
    const controller = new AbortController();
    categoryRequest.current = controller;
    setLoadingCategories(true);
    setMessage("");
    try {
      const page = await loadProjectChangelogCategories(
        targetType,
        targetId,
        locale,
        token,
        controller.signal,
        collection.categoriesNextCursor,
      );
      if (controller.signal.aborted) return;
      setCollection((current) => {
        if (!current) return current;
        const categories = new Map(current.categories.map((item) => [item.id, item]));
        for (const category of page.categories) categories.set(category.id, category);
        return {
          ...current,
          categories: [...categories.values()],
          categoriesHasMore: page.hasMore,
          categoriesNextCursor: page.nextCursor,
        };
      });
    } catch (error) {
      if (!controller.signal.aborted)
        setMessage(error instanceof Error ? error.message : t("changelog.categoriesLoadFailed"));
    } finally {
      if (!controller.signal.aborted) setLoadingCategories(false);
      categoryRequest.current = null;
    }
  }

  const groups = useMemo(() => buildGroups(collection), [collection]);
  const visibleItems = useMemo(() => {
    if (!collection || !activeGroup) return collection?.items ?? [];
    if (activeGroup.startsWith("tag:"))
      return collection.items.filter((item) => item.category?.id === activeGroup.slice(4));
    return collection.items.filter((item) => !item.category && item.minecraftVersions.includes(activeGroup.slice(3)));
  }, [activeGroup, collection]);

  if (!collection && !message) return <PageFeedback title={t("common.loading")} />;
  if (!collection) return <PageFeedback description={message} tone="danger" title={t("changelog.loadFailed")} />;

  return (
    <section className="rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black">{t("changelog.title")}</h2>
          <p className="mt-1 text-sm text-[var(--muted)]">{t("changelog.description")}</p>
        </div>
        {collection.target.canEdit ? (
          <Link
            className="button-primary focus-ring"
            href={`/changelogs/new?targetType=${encodeURIComponent(targetType)}&targetId=${encodeURIComponent(targetId)}`}
          >
            {t("changelog.create")}
          </Link>
        ) : null}
      </header>
      {message ? (
        <p className="mt-4 rounded-lg border border-[var(--red)] p-3 font-bold text-[var(--red)]">{message}</p>
      ) : null}
      <div className="mt-4">
        <MinecraftVersionPicker
          className="w-auto"
          multiple={false}
          values={activeGroup.startsWith("mc:") ? [activeGroup.slice(3)] : []}
          onChange={(values) => {
            if (values[0]) onSelectGroup(`mc:${values[0]}`);
          }}
        />
      </div>
      {groups.length || activeGroup || collection.categoriesHasMore ? (
        <nav className="mt-5 flex gap-2 overflow-x-auto pb-2" aria-label={t("changelog.groups")}>
          <GroupButton active={!activeGroup} label={t("common.all")} onClick={() => onSelectGroup("")} />
          {groups.map((group) => (
            <GroupButton
              active={activeGroup === group.id}
              key={group.id}
              label={group.label}
              onClick={() => onSelectGroup(group.id)}
            />
          ))}
          {collection.categoriesHasMore && collection.categoriesNextCursor ? (
            <button
              className="button-secondary focus-ring shrink-0"
              disabled={loadingCategories}
              type="button"
              onClick={() => void loadMoreCategories()}
            >
              {t(loadingCategories ? "common.loading" : "changelog.loadMoreCategories")}
            </button>
          ) : null}
        </nav>
      ) : null}
      {visibleItems.length ? (
        <div className="relative mt-6 grid gap-0 before:absolute before:bottom-4 before:hidden sm:before:block before:top-4 before:w-px before:bg-[var(--line)] sm:before:left-[8.5rem]">
          {visibleItems.map((item) => (
            <article
              className="relative grid min-w-0 grid-cols-1 gap-2 [overflow-wrap:anywhere] sm:gap-5 py-5 first:pt-0 sm:grid-cols-[7.5rem_minmax(0,1fr)]"
              key={item.id}
            >
              <time className="pt-1 text-sm font-bold text-[var(--muted)]">
                {new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(item.eventAt))}
              </time>
              <span className="absolute hidden sm:block top-7 h-3 w-3 rounded-full border-2 border-[var(--panel)] bg-[var(--accent)] sm:left-[8.18rem]" />
              <div className="min-w-0 pl-1 sm:pl-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xl font-black">
                      <Link className="hover:text-[var(--accent)] hover:underline" href={`/changelogs/${item.id}`}>
                        {item.projectVersion}
                      </Link>
                    </h3>
                    {item.category ? (
                      <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-black text-[var(--accent)]">
                        {item.category.name}
                      </span>
                    ) : null}
                    {item.minecraftVersions.map((version) => (
                      <span
                        className="rounded-full border border-[var(--line)] px-2.5 py-1 text-xs font-bold"
                        key={version}
                      >
                        {version}
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {item.canEdit && !item.pendingChange ? (
                      <Link
                        className="button-secondary focus-ring px-3 py-2 text-sm"
                        href={`/changelogs/${item.id}/edit`}
                      >
                        {t("common.edit")}
                      </Link>
                    ) : null}
                    <Link
                      className="button-secondary focus-ring px-3 py-2 text-sm"
                      href={`/changelogs/${item.id}/history`}
                    >
                      {t("mods.detail.history")}
                    </Link>
                  </div>
                </div>
                {item.pendingChange ? (
                  <p className="mt-2 text-sm font-bold text-[var(--warning)]">{t("changelog.pendingChange")}</p>
                ) : null}
                <div className="markdown-preview mt-4 min-w-0">
                  <MarkdownRenderer emptyText={t("changelog.emptyBody")} markdown={item.bodyExcerpt} />
                </div>
                {item.bodyTruncated ? (
                  <Link
                    className="mt-3 inline-flex font-bold text-[var(--accent)] hover:underline"
                    href={`/changelogs/${item.id}`}
                  >
                    {t("changelog.viewFull")}
                  </Link>
                ) : null}
                <p className="mt-4 text-xs text-[var(--muted)]">
                  {t("changelog.submittedBy")}{" "}
                  <Link className="font-bold text-[var(--accent)] hover:underline" href={`/user/${item.createdById}`}>
                    {item.createdByName}
                  </Link>
                </p>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="mt-6 grid min-h-48 place-items-center rounded-xl border border-dashed border-[var(--line)] text-center font-bold text-[var(--muted)]">
          {t(
            activeGroup.startsWith("mc:")
              ? collection.hasMore
                ? "changelog.versionMorePages"
                : "changelog.versionNoMatch"
              : "changelog.empty",
          )}
        </div>
      )}
      {collection.hasMore ? (
        <div className="mt-6 flex justify-center">
          <button
            className="button-secondary focus-ring"
            disabled={loadingMore}
            type="button"
            onClick={() => void loadMore()}
          >
            {loadingMore ? t("changelog.loadingMore") : t("changelog.loadMore")}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function buildGroups(collection?: ChangelogCollection): ChangelogGroup[] {
  if (!collection) return [];
  const groups: ChangelogGroup[] = collection.categories.map((category) => ({
    id: `tag:${category.id}`,
    label: category.name,
    kind: "category",
  }));
  const categoryIds = new Set(collection.categories.map((category) => category.id));
  for (const { category } of collection.items) {
    if (category && !categoryIds.has(category.id)) {
      groups.push({ id: `tag:${category.id}`, label: category.name, kind: "category" });
      categoryIds.add(category.id);
    }
  }
  const versions = new Set<string>();
  collection.items.forEach((item) => {
    if (!item.category) item.minecraftVersions.forEach((version) => versions.add(version));
  });
  [...versions]
    .sort(compareMinecraftVersions)
    .forEach((version) => groups.push({ id: `mc:${version}`, label: version, kind: "minecraft" }));
  return groups;
}

function compareMinecraftVersions(left: string, right: string) {
  const leftParts = left.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  const rightParts = right.split(/[.-]/).map((part) => Number.parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index += 1) {
    const difference = (rightParts[index] || 0) - (leftParts[index] || 0);
    if (difference) return difference;
  }
  return right.localeCompare(left);
}

function GroupButton({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      aria-pressed={active}
      className={`focus-ring shrink-0 rounded-full border px-4 py-2 text-sm font-black ${active ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]" : "border-[var(--line)] hover:border-[var(--accent)]"}`}
      type="button"
      onClick={onClick}
    >
      {label}
    </button>
  );
}
