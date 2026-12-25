"use client";
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import type { BackendCreatorIdentity, BackendModAuthor } from "../_lib/mod-api";
import { useI18n } from "../_lib/i18n-provider";

const avatarSizes = {
  small: "h-9 w-9 text-sm",
  member: "h-11 w-11 text-base",
  normal: "h-12 w-12 text-base",
  catalog: "h-16 w-16 text-2xl",
  large: "h-24 w-24 text-3xl",
};

export function CreatorIdentityAvatar({
  creator,
  size = "normal",
  onLoad,
  onError,
}: {
  creator: Pick<BackendCreatorIdentity, "avatarUrl" | "name">;
  size?: keyof typeof avatarSizes;
  onLoad?: () => void;
  onError?: () => void;
}) {
  return (
    <span
      className={`grid shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--accent-soft)] font-black text-[var(--accent)] ${avatarSizes[size]}`}
    >
      {creator.avatarUrl ? (
        <img width={64} height={64} alt="" className="h-full w-full object-cover" src={creator.avatarUrl} onLoad={onLoad} onError={onError} />
      ) : (
        (Array.from(creator.name.trim())[0] || "?").toUpperCase()
      )}
    </span>
  );
}

export function CreatorTeamMemberGroup({
  members,
  linkMembers = true,
}: {
  members: readonly BackendCreatorIdentity[];
  linkMembers?: boolean;
}) {
  const { t } = useI18n();
  if (!members.length) return null;
  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--panel)] p-3">
      <h4 className="text-xs font-black text-[var(--muted)]">{t("creators.teamMembers")}</h4>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {members.map((member, index) => {
          const content = (
            <>
              <CreatorIdentityAvatar creator={member} size="small" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-black">{member.name}</span>
                <span className="block truncate text-xs text-[var(--muted)]">
                  {[member.title, member.role].filter(Boolean).join(" · ") || t("creators.noRole")}
                </span>
              </span>
            </>
          );
          return member.creatorId && linkMembers ? (
            <Link
              className="focus-ring flex min-w-0 items-center gap-2 rounded-md bg-[var(--panel-subtle)] p-2 hover:text-[var(--accent)]"
              href={`/authors/${member.creatorId}`}
              key={`${member.creatorId}:${member.roleId || member.role}`}
            >
              {content}
            </Link>
          ) : (
            <div
              className="flex min-w-0 items-center gap-2 rounded-md bg-[var(--panel-subtle)] p-2"
              key={`${member.creatorId || member.name}:${member.roleId || member.role || index}`}
            >
              {content}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function CreatorAttributions({ authors }: { authors: BackendModAuthor[] }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-3">
      {authors.map((creator, index) => (
        <article
          className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3"
          key={`${creator.creatorId || creator.name}:${creator.roleId || index}`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <CreatorIdentityAvatar creator={creator} />
            <span className="min-w-0 flex-1">
              {creator.creatorId ? (
                <Link
                  className="focus-ring block truncate font-black hover:text-[var(--accent)]"
                  href={`${creator.kind === "team" ? "/teams" : "/authors"}/${creator.creatorId}`}
                >
                  {creator.name}
                </Link>
              ) : (
                <span className="block truncate font-black">{creator.name}</span>
              )}
              <span className="mt-1 block truncate text-xs text-[var(--muted)]">
                {t(`creators.kinds.${creator.kind || "author"}`)}
                {creator.role ? ` · ${creator.role}` : ""}
              </span>
            </span>
          </div>
          {creator.kind === "team" && creator.members?.length ? (
            <div className="mt-3">
              <CreatorTeamMemberGroup members={creator.members} />
            </div>
          ) : null}
        </article>
      ))}
    </div>
  );
}
