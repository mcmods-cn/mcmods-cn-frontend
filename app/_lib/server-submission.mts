import type { ServerLink, ServerModDeclaration } from "./server-api.ts";

export const maxProofTextBytes = 10_000;
const encoder = new TextEncoder();
export const serverTextBytes = (value: string) => encoder.encode(value.trim()).length;

export function invalidServerLink(links: ServerLink[]) {
  if (links.length > 12) return { field: "url-12", key: "interaction.serverLinks" };
  for (const [index, link] of links.entries()) {
    if (serverTextBytes(link.label) > 60) return { field: "label-" + index, key: "interaction.serverLabel" };
    const url = link.url.trim();
    if (!/^https?:\/\/[^/\s]+/i.test(url) || /[\s\\]|%(?![a-f\d]{2})/i.test(url) || !URL.canParse(url) || serverTextBytes(url) > 2048) {
      return { field: "url-" + index, key: "interaction.serverLink" };
    }
  }
}

export function probeChanges(previous: ServerModDeclaration[], next: ServerModDeclaration[]) {
  const oldMods = new Map(previous.map(mod => [mod.id.toLowerCase(), mod.version]));
  const seen = new Set(next.map(mod => mod.id.toLowerCase()));
  const added = next.filter(mod => !oldMods.has(mod.id.toLowerCase()) || oldMods.get(mod.id.toLowerCase()) !== mod.version);
  return { added, removed: previous.filter(mod => !seen.has(mod.id.toLowerCase())) };
}
