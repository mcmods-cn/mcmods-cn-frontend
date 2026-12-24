import type { SimpleProjectType } from "../_lib/simple-project-api";

export type ImportableProjectType = "mod" | "modpack" | SimpleProjectType;

export type ImportProvider = "modrinth" | "curseforge" | "github";
export type SubmissionMethod = ImportProvider | "manual";
export type ProviderAvailability = Record<ImportProvider, { enabled: boolean; configured: boolean }>;

export type ImportSourceSpec = {
  basePath: string;
  providers: ImportProvider[];
  modrinthSections?: string[];
  curseforgeSections: string[];
};

export const importSourceSpecs: Record<ImportableProjectType, ImportSourceSpec> = {
  mod: {
    basePath: "/mods",
    providers: ["modrinth", "curseforge", "github"],
    modrinthSections: ["mod"],
    curseforgeSections: ["mc-mods"],
  },
  modpack: {
    basePath: "/modpacks",
    providers: ["modrinth", "curseforge"],
    modrinthSections: ["modpack"],
    curseforgeSections: ["modpacks"],
  },
  plugin: {
    basePath: "/plugins",
    providers: ["modrinth", "curseforge"],
    modrinthSections: ["plugin"],
    curseforgeSections: ["bukkit-plugins"],
  },
  map: { basePath: "/maps", providers: ["curseforge"], curseforgeSections: ["worlds"] },
  resource_pack: {
    basePath: "/resource-packs",
    providers: ["modrinth", "curseforge"],
    modrinthSections: ["resourcepack"],
    curseforgeSections: ["texture-packs"],
  },
  shader_pack: {
    basePath: "/shaders",
    providers: ["modrinth", "curseforge"],
    modrinthSections: ["shader"],
    curseforgeSections: ["shaders"],
  },
  datapack: {
    basePath: "/datapacks",
    providers: ["modrinth", "curseforge"],
    modrinthSections: ["datapack"],
    curseforgeSections: ["data-packs"],
  },
  addon: {
    basePath: "/addons",
    providers: ["modrinth", "curseforge"],
    modrinthSections: ["mod", "plugin", "datapack", "resourcepack", "shader"],
    curseforgeSections: ["mc-addons", "mc-mods", "bukkit-plugins", "data-packs", "texture-packs", "shaders", "worlds"],
  },
};

export function canonicalImportURL(projectType: ImportableProjectType, provider: ImportProvider, input: string) {
  const spec = importSourceSpecs[projectType];
  if (!spec.providers.includes(provider)) return "";
  const safe = (v: string) => !!v && v !== "." && v !== ".." && /^[a-zA-Z0-9._-]{1,128}$/.test(v);
  try {
    if (!/^https:\/\//i.test(input.trim()) || input.includes("\\")) return "";
    const url = new URL(input.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port) return "";
    const host = url.hostname.replace(/^www\./, "");
    const [first, second, third] = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (provider === "modrinth" && host === "modrinth.com" && spec.modrinthSections?.includes(first) && safe(second))
      return "https://modrinth.com/" + first + "/" + second;
    if (
      provider === "curseforge" &&
      host === "curseforge.com" &&
      first === "minecraft" &&
      spec.curseforgeSections.includes(second) &&
      safe(third)
    )
      return "https://www.curseforge.com/minecraft/" + second + "/" + third;
    const repo = second?.replace(/\.git$/, "");
    if (provider === "github" && host === "github.com" && safe(first) && safe(repo))
      return "https://github.com/" + first + "/" + repo;
  } catch {
    return "";
  }
  return "";
}
