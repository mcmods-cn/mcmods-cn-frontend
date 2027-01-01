export function splitValues(value: string) {
  return Array.from(
    new Set(
      value
        .split(/[,，\n]/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

export function projectFileRule(projectType: string) {
  switch (projectType) {
    case "modpack":
      return { extensions: [".mrpack", ".zip"], accept: ".mrpack,.zip,application/zip", requiresLoader: true };
    case "map":
    case "resource_pack":
    case "shader_pack":
    case "datapack":
      return { extensions: [".zip"], accept: ".zip,application/zip", requiresLoader: false };
    case "addon":
      return {
        extensions: [".jar", ".zip"],
        accept: ".jar,.zip,application/java-archive,application/zip",
        requiresLoader: true,
      };
    case "mod":
    case "plugin":
      return { extensions: [".jar"], accept: ".jar,application/java-archive", requiresLoader: true };
    default:
      return { extensions: [] as string[], accept: "", requiresLoader: true };
  }
}

export const maxChangelogBytes = 65_536;

export function changelogBytes(text: string) {
  return new TextEncoder().encode(text.trim()).length;
}

// Wave 1 persists release dependencies as human-readable links in the changelog.
export function addDependencyLinks(notes: string, heading: string, links: { name: string; path: string }[]) {
  const lines = new Map<string, string>();
  for (const { name, path } of links) {
    if (!/^\/[a-z-]+\/[a-z0-9_-]+$/i.test(path) || notes.includes("](" + path + ")")) continue;
    const label = name.replace(/[\r\n]+/g, " ").replace(/[\\[\]<>*_`!~]/g, "\\$&");
    lines.set(path, "- [" + label + "](" + path + ")");
  }
  if (!lines.size) return notes;
  return [notes.trimEnd(), "**" + heading + "**\n\n" + [...lines.values()].join("\n")].filter(Boolean).join("\n\n");
}
