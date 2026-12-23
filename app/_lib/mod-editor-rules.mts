import type { CreateModPayload } from "./mod-api.ts";

export const sitePattern = String.raw`[a-z0-9](?:[a-z0-9_\x2D]{0,98}[a-z0-9])?`;
export const identifierPattern = String.raw`[A-Za-z0-9][A-Za-z0-9_.\x2D]*`;

export function githubRepository(raw: string) {
  let path = raw.trim();
  if (/^https?:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      if (url.host !== "github.com" || url.username || url.password || url.search || url.hash) return "";
      path = url.pathname.slice(1);
    } catch {
      return "";
    }
  }
  path = path.replace(/\/$/, "").replace(/\.git$/i, "");
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,98}[A-Za-z0-9])?\/[A-Za-z0-9._-]{1,100}$/.test(path) ? path : "";
}

type Support = Pick<CreateModPayload, "modIds" | "relationshipGroups" | "compatibilities">;
export function unsupportedConditions({ modIds, relationshipGroups, compatibilities }: Support) {
  const versions = new Set(compatibilities.flatMap((row) => row.versions));
  const issues: string[] = [];
  modIds.forEach((id, i) => {
    const invalid = id.minecraftVersions?.filter((v) => !versions.has(v));
    if (invalid?.length) issues.push((id.identifier || "Mod ID " + (i + 1)) + " · " + invalid.join(", "));
  });
  relationshipGroups
    .filter((g) => g.direction !== "incoming")
    .forEach((g, i) => {
      const row = compatibilities.find((c) => c.loader.toLowerCase() === g.loader.toLowerCase());
      const invalid = g.minecraftVersions.filter((v) => (g.loader ? !row?.versions.includes(v) : !versions.has(v)));
      if ((g.loader && !row) || invalid.length)
        issues.push([g.label || "#" + (i + 1), g.loader, ...invalid].filter(Boolean).join(" · "));
    });
  return issues;
}

export function reconcileConditions({ modIds, relationshipGroups, compatibilities }: Support) {
  const versions = new Set(compatibilities.flatMap((row) => row.versions));
  return {
    modIds: modIds.map((id) => ({
      ...id,
      minecraftVersions: id.minecraftVersions?.filter((v) => versions.has(v)) ?? [],
    })),
    relationshipGroups: relationshipGroups.map((group) => {
      if (group.direction === "incoming") return group;
      const match = compatibilities.find((row) => row.loader.toLowerCase() === group.loader.toLowerCase());
      return {
        ...group,
        loader: match?.loader ?? "",
        minecraftVersions: group.minecraftVersions.filter((v) =>
          match ? match.versions.includes(v) : versions.has(v),
        ),
      };
    }),
  };
}

export function modErrorField(message: string, field?: unknown) {
  const text = typeof field === "string" ? field : message;
  const indexed = /(?:modIds|links|relationshipGroups)\[\d+\]/i.exec(text);
  if (indexed) return indexed[0];
  const patterns: Array<[RegExp, string]> = [
    [/site[ _-]?id|站内\s*ID/i, "siteId"],
    [/github/i, "githubProjectPath"],
    [/mod[ _-]?id/i, "modIds[0]"],
    [/primary.?name|主名称/i, "primaryName"],
    [/summary|简介/i, "summary"],
    [/localiz|secondary.?name/i, "secondaryName"],
    [/abbreviation|缩写/i, "abbreviation"],
    [/link|链接/i, "links"],
    [/compatib|loader|兼容/i, "compatibilities"],
    [/author|creator|作者/i, "authors"],
    [/relationship|关联/i, "relationshipGroups"],
    [/gallery|图库/i, "galleryImages"],
    [/changeReason/i, "changeReason"],
    [/icon|图标/i, "iconUrl"],
  ];
  return patterns.find(([pattern]) => pattern.test(text))?.[1] || "";
}

export function submissionKey(previous: { body: string; key: string } | undefined, body: string) {
  return previous?.body === body ? previous : { body, key: crypto.randomUUID() };
}
