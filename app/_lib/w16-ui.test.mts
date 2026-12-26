import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { ApiError } from "./api-error.mts";
import { communityCategoryLabel } from "./community-category.mts";
import { parseCatalogRoute } from "./global-catalog-route.mts";
import { loadLocaleDictionary, readMessage } from "./locale-dictionaries.mts";
import { calendarDate, durationLabel, retentionLabel, selectedFileKey } from "./localized-units.mts";
import { parseChangelogQuery, parseResourceQuery } from "./page-query.mts";
import { createPresenceSchedule } from "./presence.mts";
import { bundleForPath, messageBundles, projectMessages, type MessageBundle } from "./route-messages.mts";
import { resolveTheme } from "./theme.mts";
import { translationCoverage } from "./translation-coverage.mts";
import { translationProgress } from "./translation-progress.mts";
import type { UILocale } from "./ui-locale.mts";

test("all eight dictionaries fit first-load budgets and own every core workflow", async t => {
  const { ownMessages: reference } = await loadLocaleDictionary("zh-CN");
  for (const locale of Object.keys(translationProgress) as UILocale[]) {
    const { default: messages, ownMessages } = await loadLocaleDictionary(locale);
    const coverage = translationCoverage(reference, ownMessages);
    assert.equal(coverage.percent, 100, locale);
    assert.deepEqual(coverage.missing, [], locale);
    assert.equal(translationProgress[locale], coverage.percent, locale);
    for (const { name, total, missing } of coverage.flows) {
      assert(total > 0);
      assert.deepEqual(missing, [], locale + " / " + name);
    }
    t.diagnostic(locale + " " + coverage.translated + "/" + coverage.total + " " +
      coverage.flows.map(f => f.name + "=" + f.total).join(" "));
    for (const path of ["/", "/login"]) {
      const initial = projectMessages(messages, bundleForPath(path));
      for (const key of ["admin", "resourceEditor", "catalogEditor", "drafts", "projectSubmission"]) assert(!Object.hasOwn(initial, key));
      assert.equal(readMessage(initial, "common.retry"), readMessage(messages, "common.retry"));
      assert(readMessage(initial, path === "/" ? "home.heroTitle" : "login.title"));
      const bytes = Buffer.from(JSON.stringify(initial));
      t.diagnostic(locale + " " + path + " " + bytes.length + " B, gzip " + gzipSync(bytes).length + " B");
      assert(bytes.length < 14500 && gzipSync(bytes).length < 6000);
    }
    assert.doesNotMatch(JSON.stringify(messages), /\?{4,}|\ufffd/);
    assert(readMessage(messages, "logShare.privacyHint"));
    for (const count of [1, 2, 5]) assert(readMessage(messages, selectedFileKey(locale, count)));
    assert(readMessage(projectMessages(messages, "admin"), "admin.ai.discardHelp"));
  }
});

test("all locales own menu, auth, admin and typed catalog labels on their routes", async () => {
  for (const locale of Object.keys(translationProgress) as UILocale[]) {
    const { default: messages, ownMessages } = await loadLocaleDictionary(locale);
    const check = (path: string, key: string) => {
      const value = readMessage(ownMessages, key);
      assert(value?.trim(), locale + " / " + key);
      assert.equal(readMessage(projectMessages(messages, bundleForPath(path)), key), value, path + " / " + key);
      return value;
    };
    check("/", "nav.allMods");
    check("/", "browse.loginToSubmit");
    for (const key of ["heroTitle", "heroDescription", "searchHint", "creators", "modpacksTitle", "pluginsTitle",
      "serversTitle", "allServers", "resourcesTitle", "discussionTitle", "discussions", "noServers", "noPlugins", "noModpacks",
      "noDiscussions", "viewMore", "categories.resourcePacksDesc", "categories.shadersDesc", "categories.mapsDesc",
      "categories.datapacksDesc"]) check("/", "home." + key);
    for (const key of ["servers.online", "servers.offline", "servers.players", "servers.tags.survival", "interaction.copyAddress",
      "interaction.copied", "mods.card.siteDownloads", "mods.card.favorites", "mods.card.updated"]) check("/", key);
    for (const key of ["editorFlow.cropTitle", "editorFlow.cropShrink", "editorFlow.cropGrow", "editorFlow.cropCenter",
      "editorFlow.cropReset", "editorFlow.cropPreview", "editorFlow.cropBudget", "resourceEditor.cropDescription",
      "resourceEditor.cropHint", "resourceEditor.cropTooSmall", "resourceEditor.cropFailed"]) check("/mods/new", key);
    check("/admin", "adminUI.backHome");
    for (const key of ["modeLabel", "methodLabel", "passwordLogin", "emailCodeLogin"]) check("/login", "login." + key);
    for (const key of ["collectors", "directionLabel", "fieldLabel", "directions.desc", "fields.relevance"]) {
      check("/skins", "catalogSort." + key);
    }
    for (const [slug, key] of Object.entries({
      servers: "servers.addServer", authors: "creators.create", skins: "skins.upload", blueprints: "blueprints.upload",
      tutorials: "communityPosts.tutorial.create", issues: "communityPosts.issue.create", news: "communityPosts.news.create",
      discussions: "communityPosts.discussion.create", "mods-tag": "catalogEditor.tagCreate", "recipe-types": "catalogEditor.recipeTypeCreate",
    })) {
      check("/" + slug, "browse.loginToSubmit");
      check("/" + slug, key);
    }
    const types = { mods: "mod", modpacks: "modpack", addons: "addon", plugins: "plugin", maps: "map",
      datapacks: "datapack", shaders: "shader_pack", "resource-packs": "resource_pack" };
    const actions = Object.entries(types).map(([slug, type]) => {
      check("/" + slug, "largeProjects.kicker");
      check("/" + slug, "browse.loginToSubmit");
      return check("/" + slug, "largeProjects.create." + type);
    });
    assert.equal(new Set(actions).size, actions.length, locale);
  }
});

test("every route projects known namespaces and keeps nested actions translated", async () => {
  const { default: messages } = await loadLocaleDictionary("en-US");
  for (const name of Object.keys(messageBundles) as MessageBundle[]) {
    const bundle = projectMessages(messages, name);
    assert(Object.keys(bundle).length < Object.keys(messages).length, name);
    for (const key of messageBundles[name].split(" ")) {
      const get = (data: typeof messages) => key.split(".").reduce<string | typeof messages | undefined>(
        (source, part) => typeof source === "object" ? source[part] : undefined, data);
      assert(get(messages), key);
      assert.deepEqual(get(bundle), get(messages), name + " / " + key);
    }
  }
  for (const [path, ...keys] of [
    ["/", "mods.card.updated", "browse.searchHint"],
    ["/mods", "favorites.chooseFolders", "catalogEditor.resourceNotFound"],
    ["/user", "admin.community.iconPickerTitle"],
    ["/recipe-types", "catalogSort.directionLabel"],
    ["/site-affairs/about", "mods.card.details"],
    ["/servers/server001", "drafts.restoreCopy"],
    ["/tutorials/article01", "mods.applications.editorTitle", "mods.submission.actions.submitting"],
    ["/admin", "login.password", "admin.ai.discardHelp"],
    ["/admin/global-resources", "user.pending", "resourceEditor.back"],
  ]) {
    const initial = projectMessages(messages, bundleForPath(path));
    for (const key of keys) assert(readMessage(initial, key), path + " / " + key);
  }
});

test("localized counting, draft duration and calendar days", () => {
  assert.equal(retentionLabel("en-US", 1), "1 day");
  assert.equal(retentionLabel("en-US", 365), "1 year");
  assert.equal(retentionLabel("en-US", 730), "2 years");
  assert.equal(retentionLabel("en-US", 1095), "3 years");
  assert.equal(retentionLabel("en-US", 3), "3 days");
  assert.equal(retentionLabel("en-US", 7), "7 days");
  assert.equal(durationLabel("en-US", 90000), "1 day, 1 hour");
  assert.equal(calendarDate("2026-12-19", "en-US"), "12/19/2026");
  assert.equal(calendarDate("invalid", "en-US"), "invalid");
  assert.deepEqual([1, 2, 5, 21].map(n => selectedFileKey("ru-RU", n).split(".").at(-1)), ["oneFile","fewFiles","manyFiles","oneFile"]);
  assert.equal(communityCategoryLabel(key => key, "tutorial", "future"), "future");
  assert.equal(communityCategoryLabel(() => "Mods", "tutorial", "modding"), "Mods");
});

test("route inputs reject ambiguous targets before a write-capable editor is mounted", () => {
  for (const targetId of ["", " ", "../bad", "bad?", "1234567890", ["123456789", "123456789"]]) {
    assert.equal(parseResourceQuery({ version: targetId }), null);
    assert.equal(parseResourceQuery({ section: targetId }), null);
    assert.equal(parseChangelogQuery({ targetId, targetType: "mod" }), null);
  }
  for (const targetType of ["constructor", "__proto__", "skin", ["mod","plugin"]]) {
    assert.equal(parseChangelogQuery({ targetId: "123456789", targetType }), null);
  }
  assert.deepEqual(parseResourceQuery({ version: "ABC123456" }), { version: "abc123456", section: "" });
  assert.deepEqual(parseChangelogQuery({ targetId: "ABC123456", targetType: "modpack" }), { targetId: "abc123456", targetType: "modpack" });
  const params = new URLSearchParams("editor=recipe-edit&recipePublicId=abc123456");
  assert.equal(parseCatalogRoute(params).editor, "recipe-edit");
  params.append("recipePublicId", "def123456");
  assert.equal(parseCatalogRoute(params).editor, "");
});

test("presence coalesces concurrent starts, isolates identities and backs off after 429, failures and success", async () => {
  let now = 0, sends = 0;
  const schedule = createPresenceSchedule(() => now);
  const paused = Promise.withResolvers<void>();
  let old: AbortSignal | undefined;
  const send = async (signal: AbortSignal) => { sends++; old = signal; await paused.promise; };
  const a = schedule.touch("old", send), b = schedule.touch("old", send);
  assert.equal(sends, 1);
  const limited = async () => { sends++; throw new ApiError("busy", 429, "", 93); };
  assert.equal(await schedule.touch("new", limited), 93000);
  assert(old?.aborted);
  paused.resolve();
  await Promise.all([a, b]);
  now += 90000;
  assert.equal(await schedule.touch("new", limited), 3000);
  assert.equal(sends, 2);
  now += 3000;
  assert.equal(await schedule.touch("new", async () => { throw new TypeError("down"); }), 30000);
  now += 30000;
  assert.equal(await schedule.touch("new", send), 60000);
  now += 1000;
  assert.equal(await schedule.touch("new", send), 59000);
  assert.equal(sends, 3);
  schedule.reset();
  assert.equal(await schedule.touch("other", send), 60000);
  assert.equal(sends, 4);
});

test("prepaint and post-hydration choose the same theme and MathML has no font payload", async () => {
  assert.equal(resolveTheme("light", true), "light");
  assert.equal(resolveTheme("dark", false), "dark");
  assert.equal(resolveTheme("other", true), "dark");
  assert.equal(resolveTheme(null, false), "light");
  assert.doesNotMatch(await readFile(new URL("../globals.css", import.meta.url), "utf8"), /katex\.min\.css/);
});

test("Chinese report types, user vocabulary and separate catalog editor payload", async () => {
  const en = (await loadLocaleDictionary("en-US")).default;
  const zh = (await loadLocaleDictionary("zh-CN")).default;
  const tw = (await loadLocaleDictionary("zh-TW")).ownMessages!;
  const reasons = (messages: typeof en) => Object.keys((messages.reports as typeof en).reasons);
  assert(reasons(en).length > 5);
  assert.deepEqual(reasons(zh), reasons(en));
  assert.doesNotMatch(JSON.stringify(en), /new news/i);
  assert.equal(readMessage(tw, "nav.plugins"), "外掛");
  assert.match(readMessage(tw, "home.pluginsTitle")!, /外掛/);
  for (const key of ["visibilityUnlisted", "visibilityPrivate"]) {
    assert.equal(readMessage(tw, "skins." + key), readMessage(tw, "assetEditor." + key));
  }
  assert.doesNotMatch(JSON.stringify((await loadLocaleDictionary("de-DE")).ownMessages), /\bSie\b/);
  const catalog = projectMessages(en, bundleForPath("/recipe-types"));
  assert.equal(catalog.drafts, undefined);
  assert.equal(catalog.resourceEditor, undefined);
  assert(readMessage(catalog, "catalogEditor.templateCount"));
  assert(projectMessages(en, bundleForPath("/recipe-types", true)).drafts);
});

test("public experience icon matches its high precision source at each rendered size", async () => {
  const { checkIcon } = await import("../../scripts/compact-icon.mjs");
  const icon = await checkIcon();
  assert(icon.bytes < icon.source * 0.7 && icon.paths < 51);
});
