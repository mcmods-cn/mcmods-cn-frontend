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

const projectFields = new Set([
  "siteId", "modIds", "primaryName", "secondaryName", "summary", "abbreviation", "iconUrl", "githubProjectPath",
  "authors", "links", "galleryImages", "compatibilities", "relationshipGroups", "changeReason", "bodyMarkdown",
]);

// Only the structured field path is authoritative. The message may be arbitrary provider prose.
export function modErrorField(_message: string, field?: unknown, index?: unknown) {
  if (typeof field !== "string") return "";
  if (field === "localizations") return "secondaryName";
  const indexed = /^(modIds|links|relationshipGroups)(?:\[(\d+)\])?(?:\.[a-zA-Z]+)?$/.exec(field);
  if (indexed) {
    const row = indexed[2] === undefined ? index : Number(indexed[2]);
    return typeof row === "number" && Number.isSafeInteger(row) && row >= 0 ? indexed[1] + "[" + row + "]" : indexed[1];
  }
  return projectFields.has(field) ? field : "";
}

export function submissionKey(previous: { body: string; key: string } | undefined, body: string) {
  return previous?.body === body ? previous : { body, key: crypto.randomUUID() };
}
