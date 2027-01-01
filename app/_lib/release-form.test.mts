import assert from "node:assert/strict";
import test from "node:test";
import { addDependencyLinks, changelogBytes, maxChangelogBytes, projectFileRule, splitValues } from "./release-form.mts";
import { filteredFilePage, uniqueLoaders } from "./project-file-filter.mts";
import type { ProjectFilesResponse } from "./project-download-api";
import { loadLocaleDictionary, readMessage } from "./locale-dictionaries.mts";
import { bundleForPath, projectMessages } from "./route-messages.mts";
import { uiLocaleCodes } from "./ui-locale.mts";

test("release archives match project rules and unsupported project types fail closed", () => {
  for (const kind of ["mod", "plugin"]) assert.deepEqual(projectFileRule(kind).extensions, [".jar"]);
  for (const kind of ["resource_pack", "shader_pack", "datapack", "map"]) {
    assert.deepEqual(projectFileRule(kind).extensions, [".zip"]);
    assert.equal(projectFileRule(kind).requiresLoader, false);
  }
  assert.deepEqual(projectFileRule("modpack").extensions, [".mrpack", ".zip"]);
  assert.deepEqual(projectFileRule("addon").extensions, [".jar", ".zip"]);
  assert.deepEqual(projectFileRule("server").extensions, []);
  assert.deepEqual(splitValues("paper, paper，spigot\nfolia"), ["paper", "spigot", "folia"]);
});

test("dependency Markdown uses local paths and cannot duplicate links or inject destinations", () => {
  const links = [{ name: "Mod](https://invalid.test)\n> note", path: "/mods/one" }];
  const notes = addDependencyLinks("Release", "Dependencies", [...links, ...links, { name: "bad", path: "//other" }]);
  assert.equal(notes, "Release\n\n**Dependencies**\n\n- [Mod\\](https://invalid.test) \\> note](/mods/one)");
  assert.equal(addDependencyLinks(notes, "Dependencies", links), notes);
  assert.equal(changelogBytes("新".repeat(21845) + "a"), maxChangelogBytes);
  assert(changelogBytes("新".repeat(21846)) > maxChangelogBytes);
});

test("loader IDs match published labels without combining Forge and NeoForge", async () => {
  assert.deepEqual(uniqueLoaders(["forge", "fabric"], ["Forge", " Fabric ", "NeoForge", " "]), ["forge", "fabric", "NeoForge"]);
  const page = await filteredFilePage({ version: "1.21.1", loader: "forge" }, "", async () => ({
    items: ["Forge", "NeoForge"].map(loader => ({ loaders: [loader], gameVersions: ["1.21.1"] })),
    versions: ["1.21.1"], loaders: ["Forge", "forge", "NeoForge"], source: "internal", hasMore: false, nextCursor: "",
  } as ProjectFilesResponse));
  assert.deepEqual(page.loaders, ["Forge", "NeoForge"]);
  assert.deepEqual(page.items.map(item => item.loaders), [["Forge"]]);
});

test("build lookup keeps all facets across sparse pages, including a filename with mixed case", async () => {
  const common = { loaders: ["paper"], gameVersions: ["1.21"], versionName: "v2", releaseChannel: "beta" };
  const page = await filteredFilePage({ version: "1.21", loader: "paper", build: "FIX", channel: "beta" }, "", async cursor => ({
    items: [
      { ...common, fileName: "fix.jar", releaseChannel: "alpha" },
      { ...common, fileName: "fix.jar", gameVersions: ["1.20"] },
      { ...common, fileName: "fix.jar", loaders: ["forge"] },
      { ...common, fileName: cursor ? "hotFix.jar" : "old.jar" },
    ],
    versions: ["1.21"], loaders: ["paper"], source: "internal", hasMore: !cursor, nextCursor: cursor ? "" : "older",
  } as ProjectFilesResponse));
  assert.deepEqual(page.items.map(item => item.fileName), ["hotFix.jar"]);
});

test("every supported language projects manager, menu and player copy to the correct routes", async () => {
  for (const locale of uiLocaleCodes) {
    const { ownMessages } = await loadLocaleDictionary(locale);
    const manager = projectMessages(ownMessages, bundleForPath("/manage/files"));
    for (const key of ["releases.jar", "releases.active", "releases.denied", "mods.detail.downloads.versionName",
      "minecraftVersionPicker.select", "mods.submission.relationshipPicker.title", "largeProjects.types.addon"]) {
      assert.ok(readMessage(manager, key), locale + " " + key);
    }
    const player = projectMessages(ownMessages, bundleForPath("/mods/test"));
    assert.ok(readMessage(player, "releases.findBuild"));
    assert.ok(readMessage(player, "releases.copyBuild"));
    const login = projectMessages(ownMessages, bundleForPath("/login"));
    assert.ok(readMessage(login, "releases.menu"));
    assert.equal(readMessage(login, "releases.drop"), undefined);
  }
});
