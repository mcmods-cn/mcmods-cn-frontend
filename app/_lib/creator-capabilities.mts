import type { CreatorProfileSnapshot, CreatorSnapshot, CreatorLink } from "./community-api";

export function creatorProfilePayload(snapshot: CreatorSnapshot): CreatorProfileSnapshot {
  return {
    kind: snapshot.kind,
    name: snapshot.name,
    descriptionMarkdown: snapshot.descriptionMarkdown,
    defaultLocale: snapshot.defaultLocale,
    localizations: snapshot.localizations,
    avatarUrl: snapshot.avatarUrl,
    avatarFileId: snapshot.avatarFileId,
    links: snapshot.links,
  };
}

// Compare the durable avatar pair together. The description is derived from the default translation.
export function profileFields(profile: CreatorProfileSnapshot) {
  const { name, defaultLocale, localizations, links, avatarFileId, avatarUrl } = profile;
  return { name, defaultLocale, localizations, links, avatar: [avatarFileId || "", avatarUrl] as const };
}

export function creatorLinkKey(link: CreatorLink) {
  return JSON.stringify([link.type.trim().toLowerCase(), link.url.trim()]);
}

export function incompleteLink(links: CreatorLink[]) {
  return links.findIndex((link) => {
    if (
      !link.type.trim() ||
      !/^https?:\/\//i.test(link.url.trim()) ||
      new TextEncoder().encode(link.url.trim()).length > 2048
    )
      return true;
    try {
      return !["http:", "https:"].includes(new URL(link.url).protocol);
    } catch {
      return true;
    }
  });
}
