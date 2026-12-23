import assert from "node:assert/strict";
import test from "node:test";
import { compareDraft } from "./editor-merge.mts";
import { creatorLinkKey, profileFields, incompleteLink } from "./creator-capabilities.mts";
import type { CreatorProfileSnapshot } from "./community-api";
import { decodeFileCursor, encodeFileCursor, filteredFilePage } from "./project-file-filter.mts";
import type { ProjectFilesResponse } from "./project-download-api";
import { prepareSimpleProject } from "./project-form.mts";
import type { SimpleProjectPayload, SimpleProjectConfig } from "./simple-project-api";
import {
  canonicalImportURL,
  importSourceSpecs,
  type ImportableProjectType,
  type ImportProvider,
} from "./project-import-source.mts";

test("M-195 profile comparisons preserve concurrent translations, links and the avatar as a pair", () => {
  const link = { type: "site", url: "https://example.test", label: "New" };
  const base: CreatorProfileSnapshot = {
    kind: "author",
    name: "First",
    defaultLocale: "en-US",
    descriptionMarkdown: "",
    links: [],
    avatarUrl: "first",
    avatarFileId: "first-file",
    localizations: [
      { locale: "en-US", contentMarkdown: "Old" },
      { locale: "zh-CN", contentMarkdown: "原文" },
    ],
  };
  const local = profileFields({
    ...base,
    name: "Local",
    localizations: [{ locale: "en-US", contentMarkdown: "Local" }, base.localizations[1]],
  });
  const remote = profileFields({
    ...base,
    name: "Remote",
    localizations: [base.localizations[0], { locale: "zh-CN", contentMarkdown: "新内容" }],
    links: [link],
    avatarUrl: "second",
    avatarFileId: "second-file",
  });
  const { differences, merge } = compareDraft(local, remote, profileFields(base));
  assert.equal(differences.filter((d) => d.conflict).length, 1);
  const merged = merge(new Set(differences.filter((d) => d.preferPublished).map((d) => d.id)));
  assert.equal(merged.name, "Local");
  assert.deepEqual(merged.avatar, ["second-file", "second"]);
  assert.deepEqual(merged.links, [link]);
  assert.deepEqual(
    merged.localizations.map((v) => v.contentMarkdown),
    ["Local", "新内容"],
  );
  assert(compareDraft(local, remote).differences.every((d) => d.conflict));
  assert.notEqual(creatorLinkKey(link), creatorLinkKey({ ...link, url: link.url + "/sub" }));
  assert.equal(incompleteLink([link, { ...link, url: "" }]), 1);
  assert.equal(incompleteLink([{ ...link, url: "javascript:void(0)" }]), 0);
});

const filter = { version: "old", loader: "quilt" };
function batch(index: number): ProjectFilesResponse {
  const versions = index === 4 ? ["old"] : ["new"];
  return {
    items: [{ source: "internal", id: "id" + index, gameVersions: versions, loaders: ["fabric", "quilt"] }],
    source: "internal",
    versions,
    loaders: ["fabric", "quilt"],
    nextCursor: index < 4 ? "page" + (index + 1) : "",
    hasMore: index < 4,
  } as ProjectFilesResponse;
}
test("M-207 sparse server reads have a bound, continue on miss and bind cursors to all filters", async () => {
  const calls: string[] = [];
  async function read(cursor: string) {
    calls.push(cursor);
    return batch(Number(cursor.slice(4)));
  }
  const miss = await filteredFilePage(filter, "", read);
  assert.deepEqual(calls, ["", "page1", "page2"]);
  assert.equal(miss.hasMore, true);
  assert.equal(miss.items.length, 0);
  const scope = "project/internal/old/quilt/20";
  const encoded = encodeFileCursor(scope, miss.nextCursor);
  for (const invalid of [
    scope + "x",
    scope.replace("internal", "modrinth"),
    scope.replace("old", "new"),
    scope.replace("quilt", "fabric"),
  ])
    assert.equal(decodeFileCursor(invalid, encoded), null);
  assert.equal(decodeFileCursor(scope, "invalid"), null);
  const hit = await filteredFilePage(filter, decodeFileCursor(scope, encoded)!, read);
  assert.deepEqual(
    hit.items.map((i) => i.id),
    ["id4"],
  );
  assert.equal(hit.hasMore, false);
  await assert.rejects(
    filteredFilePage(filter, "", async () => batch(1)),
    /cursor/,
  );
});

const project: SimpleProjectPayload = {
  projectType: "plugin",
  siteId: "sample",
  defaultLocale: "en-US",
  abbreviation: "",
  localizations: [{ locale: "en-US", name: "My plugin", summary: "English summary", bodyMarkdown: "English content" }],
  minecraftVersions: ["1.21"],
  loaders: ["paper"],
  categories: [],
  features: [],
  resolution: "",
  performance: "",
  mapSize: "",
  officialStatus: "development",
  sourceStatus: "unknown",
  license: "Custom",
  curseforgeProjectId: "",
  modrinthProjectId: "",
  iconUrl: "",
  searchKeywords: [],
  submissionMethod: "manual",
  authors: [],
  links: [{ type: "official", url: "https://example.test/", note: "" }],
  galleryImages: [],
  parentProjects: [],
};
const config: SimpleProjectConfig = {
  type: "plugin",
  path: "/plugins",
  providers: [],
  categories: [],
  loaders: ["paper"],
  features: [],
};
const validate = (draft: SimpleProjectPayload, settings = config) =>
  prepareSimpleProject(draft, settings, ["zh-CN", "en-US"]);
test("M-208 visiting or clearing a translation does not serialize a blank item, incomplete translations remain actionable", () => {
  const blank = { locale: "zh-CN", name: "  ", summary: "", bodyMarkdown: "" };
  const draft = { ...project, id: "reader-only", localizations: [...project.localizations, blank] };
  const result = validate(draft);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.snapshot.localizations, project.localizations);
  assert(!("id" in result.snapshot));
  assert.equal(draft.localizations.length, 2);
  for (const field of ["summary", "bodyMarkdown"]) {
    const partial = validate({ ...project, localizations: [...project.localizations, { ...blank, [field]: "text" }] });
    assert.equal(partial.snapshot.localizations.length, 2);
    assert.deepEqual(
      partial.issues.map((i) => [i.field, i.locale]),
      [["name", "zh-CN"]],
    );
  }
  assert.equal(validate({ ...draft, defaultLocale: "zh-CN" }).issues[0].field, "name");
});
test("M-1418 validates project constraints and distinct destinations before transport", () => {
  const draft = {
    ...project,
    loaders: [],
    minecraftVersions: [],
    categories: ["unknown"],
    links: [...project.links, ...project.links, { ...project.links[0], url: "mailto:a" }],
  };
  assert.deepEqual(
    validate(draft).issues.map((i) => i.field),
    ["versions", "loaders", "categories", "links[2]"],
  );
  assert.equal(validate(draft).snapshot.links.length, 1);
  for (const type of ["addon", "shader_pack", "map", "datapack", "resource_pack"] as const) {
    assert.deepEqual(
      validate(
        { ...project, projectType: type, loaders: [], suggestedLoaders: ["fabric"] },
        { ...config, type },
      ).issues.map((i) => i.field),
      type === "addon" ? ["parents"] : type === "shader_pack" || type === "datapack" ? ["loaders"] : [],
    );
  }
});
test("M-1178 M-805 every import provider validates host, project section and reference before constructing internal URLs", () => {
  const sections: Record<ImportableProjectType, [string, string]> = {
    mod: ["mod", "mc-mods"],
    modpack: ["modpack", "modpacks"],
    plugin: ["plugin", "bukkit-plugins"],
    map: ["", "worlds"],
    resource_pack: ["resourcepack", "texture-packs"],
    shader_pack: ["shader", "shaders"],
    datapack: ["datapack", "data-packs"],
    addon: [
      "mod plugin datapack resourcepack shader",
      "mc-addons mc-mods bukkit-plugins data-packs texture-packs shaders worlds",
    ],
  };
  assert.deepEqual(Object.keys(importSourceSpecs).sort(), Object.keys(sections).sort());
  for (const type of Object.keys(sections) as ImportableProjectType[]) {
    const [mr, cf] = sections[type];
    const urls: Record<ImportProvider, string[]> = {
      modrinth: mr ? mr.split(" ").map((s) => "https://modrinth.com/" + s + "/test-id") : [],
      curseforge: cf.split(" ").map((s) => "https://www.curseforge.com/minecraft/" + s + "/test-id"),
      github: type === "mod" ? ["https://github.com/owner/test-id"] : [],
    };
    for (const provider of ["github", "modrinth", "curseforge"] as const) {
      assert.equal(importSourceSpecs[type].providers.includes(provider), !!urls[provider].length);
      for (const url of urls[provider]) {
        assert.equal(canonicalImportURL(type, provider, url + "/files?secret=private#local"), url);
        for (const invalid of [
          url.replace("https:", "http:"),
          url.replace("//", "//user@"),
          url.replace(".com/", ".com.evil/"),
          url + "%2F",
          url + "%20",
          url + "a".repeat(130),
        ])
          assert.equal(canonicalImportURL(type, provider, invalid), "", invalid);
      }
      assert.equal(canonicalImportURL(type, provider, "https://modrinth.com/other/bad"), "");
    }
  }
});

test("M-1418 creation can allocate a site ID, updates require one and parent references must be supported", () => {
  const draft = { ...project, siteId: "" };
  assert.deepEqual(validate(draft).issues, []);
  assert.equal(prepareSimpleProject(draft, config, ["en-US"], true).issues[0].field, "siteId");
  const addon = { ...project, projectType: "addon" as const };
  for (const identifier of ["abc:project", "modrinth:", "two,keys", "curseforge:09 9"]) {
    const { issues } = validate(
      { ...addon, parentProjects: [{ type: "mod", identifier }] },
      { ...config, type: "addon" },
    );
    assert.equal(issues[0].field, "parents");
  }
});
