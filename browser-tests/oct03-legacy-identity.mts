import assert from "node:assert/strict";
import { test } from "node:test";
import type { APIReply } from "./fixture.mts";
import { fixture, stamp, controlled, comments, mod, publicProfile } from "./oct03-legacy-shared.mts";

test("OCT03 LEGACY018 FP047 canonical multi-folder retry and cookie actor clear private membership", { timeout: 30_000 }, async () => {
  let actorID = "test048u1";
  const writes: Array<Record<string, unknown>> = [];
  let membershipUnavailable = true;
  const newActorSummary = Promise.withResolvers<APIReply>();
  const newActorStarted = Promise.withResolvers<void>();
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/auth/me") return { data: { id: actorID, username: actorID, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (path === "/api/v1/mods") return { data: { items: [mod], total: 1 } };
    if (path === "/api/v1/users/me/favorite-collections") return { data: { items: ["first", "second", "third"].map(id => ({ id, name: `Collection ${id}`, isDefault: false, isPublic: false })), hasMore: false, nextCursor: "", limit: 50 } };
    if (path === "/api/v1/users/me/favorites/summary") {
      assert.equal((JSON.parse(body) as { entityType: string }).entityType, "mod");
      if (JSON.parse(body).collectionIds.length && membershipUnavailable) return { status: 503, error: "Membership unavailable" };
      if (actorID !== "test048u1") { newActorStarted.resolve(); return newActorSummary.promise; }
      return { data: { entityPublicIds: [mod.uniqueId], collectionIdsByEntity: { [mod.uniqueId]: ["first"] } } };
    }
    if (path === "/api/v1/users/me/favorites" && method === "PATCH") { writes.push(JSON.parse(body)); return writes.length === 1 ? { status: 503, error: "Controlled favorite save failure" } : { data: { saved: true, selected: true } }; }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods`);
    const favorite = page.getByRole("button", { name: "Favorited", exact: true });
    await page.getByRole("heading", { name: /Synthetic mod/ }).first().waitFor();
    await favorite.click();
    const dialog = page.getByRole("dialog", { name: "Choose collections", exact: true });
    await dialog.getByRole("alert").filter({ hasText: "Failed to load favorites." }).waitFor();
    assert(await dialog.getByRole("button", { name: "Save", exact: true }).isDisabled());
    assert.equal(writes.length, 0);
    membershipUnavailable = false;
    await dialog.getByRole("button", { name: "Retry", exact: true }).click();
    const initial = dialog.getByLabel("Collection first", { exact: true });
    await initial.waitFor();
    assert(await initial.isChecked());
    await initial.uncheck();
    await dialog.getByLabel("Collection second", { exact: true }).check();
    await dialog.getByLabel("Collection third", { exact: true }).check();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.getByRole("alert").filter({ hasText: "Controlled favorite save failure" }).waitFor();
    assert.equal(await dialog.getByLabel("Collection first", { exact: true }).isChecked(), false);
    assert.equal(await dialog.getByLabel("Collection second", { exact: true }).isChecked(), true);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(writes[0], { entityType: "mod", entityPublicId: "publicmod01", addCollectionIds: ["second", "third"], removeCollectionIds: ["first"] });
    assert.deepEqual(writes[1], writes[0]);
    actorID = "second-actor";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:second-actor" })));
    await newActorStarted.promise;
    assert.equal(await page.getByRole("button", { name: "Favorited", exact: true }).count(), 0, "previous account's private favorite set must clear before the second response");
    newActorSummary.resolve({ data: { entityPublicIds: [], collectionIdsByEntity: {} } });
  } finally { newActorSummary.resolve({ data: { entityPublicIds: [], collectionIdsByEntity: {} } }); await browser.close(); }
});

test("OCT03 FP047 public profile identity reload clears old actor's relationship snapshot", { timeout: 30_000 }, async () => {
  let actor = "test048u1";
  const delayed = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  const browser = await controlled(({ path }) => {
    if (path === "/api/v1/auth/me") return { data: { id: actor, username: actor, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (path === "/api/v1/users/actor0001/profile") {
      if (actor === "test048u1") return { data: { ...publicProfile("Public identity"), isFollowing: true } };
      started.resolve(); return delayed.promise;
    }
    if (path === "/api/v1/users/actor0001/player-profiles") return { data: { items: [] } };
    if (path === "/api/v1/users/actor0001/showcase") return { data: { claimedAuthors: [], developerProjects: [], editorProjects: [], uploads: [], posts: [], contributions: { year: 2026, from: stamp, to: stamp, total: 0, days: [], years: [2026], recentActivity: [], recentActivityTruncated: false } } };
    if (path === "/api/v1/users/actor0001/favorite-collections") return { data: { items: [], limit: 20, hasMore: false, nextCursor: "" } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user/actor0001`);
    await page.getByRole("heading", { name: "Public identity", exact: true }).waitFor();
    await page.getByRole("button", { name: "Unfollow", exact: true }).waitFor();
    actor = "profile-second-actor";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:profile-second-actor" })));
    await started.promise;
    assert.equal(await page.getByRole("button", { name: "Unfollow", exact: true }).count(), 0);
    assert.equal(await page.getByRole("heading", { name: "Public identity", exact: true }).count(), 0);
    delayed.resolve({ data: publicProfile("Public identity") });
    await page.getByRole("heading", { name: "Public identity", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Unfollow", exact: true }).count(), 0);
  } finally { delayed.resolve({ data: publicProfile("Public identity") }); await browser.close(); }
});

test("OCT03 FP035 translation polling stops after90s and explicit refresh never submits another translation", { timeout: 30_000 }, async () => {
  let requests = 0;
  let contentReads = 0;
  let taskReads = 0;
  const browser = await controlled(({ path, method }) => {
    if (path === "/api/v1/tags/tag000001" || path === "/api/v1/tags/tag000001/edit") return { data: { publicId: "tag000001", canonicalId: "synthetic:tag", registry: "minecraft:item", membersBaseline: "base01", memberResourcePublicIds: [], defaultLocale: "zh-CN", reviewStatus: "approved", localizations: [], members: [] } };
    if (path === "/api/v1/comment-targets/tag/tag000001/comments") return { data: { ...comments([]), target: { type: "tag", key: "tag000001", title: "Synthetic tag", url: "/mods-tag?publicId=tag000001" } } };
    if (path === "/api/v1/content/tag000001/translations" && method === "POST") { requests++; return { status: 202, data: { taskId: "task-one", status: "queued", countsTowardDailyTokenQuota: true } }; }
    if (path === "/api/v1/content/tag000001") {
      contentReads++;
      if (requests && !taskReads) return { status: 503, error: "Content read unavailable after translation was accepted" };
      return { data: { publicId: "tag000001", entityType: "tag", requestedLocale: "en-US", resolvedLocale: "zh-CN", defaultLocale: "zh-CN", resolution: "missing", available: [], editableLocales: [], translation: requests ? { status: "queued", taskId: "task-one", automatic: true, canRequest: true } : { status: "request_required", automatic: false, canRequest: true } } };
    }
    if (path === "/api/v1/content/translations/task-one") { taskReads++; return { data: { taskId: "task-one", status: "queued" } }; }
  });
  try {
    const { page } = browser;
    const initial = new Date("2026-10-03T01:00:00Z");
    await page.clock.install({ time: initial });
    await page.goto(`${fixture.origin}/mods-tag?publicId=tag000001`);
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    await page.getByText("AI translation in progress · uses your daily token allowance", { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await page.getByRole("button", { name: "Translate", exact: true }).count(), 0);
    const firstTaskResponse = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/content/translations/task-one");
    await page.clock.runFor(1801);
    await firstTaskResponse;
    assert.equal(taskReads, 1);
    await page.clock.setSystemTime(new Date(initial.getTime() + 90_001));
    await page.clock.runFor(1801);
    await page.getByRole("alert").filter({ hasText: "Automatic status checks stopped" }).waitFor();
    const stoppedReads = taskReads;
    await page.clock.runFor(10_000);
    assert.equal(taskReads, stoppedReads);
    const previousContentReads = contentReads;
    await page.getByRole("button", { name: "Refresh status", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Automatic status checks stopped" }).waitFor({ state: "detached" });
    assert.equal(contentReads, previousContentReads + 1);
    assert.equal(requests, 1, "refresh is a status GET, not a billable POST retry");
  } finally { await browser.close(); }
});

test("OCT03 FP035 network clears old account and locale payload while replacement is pending", { timeout: 30_000 }, async () => {
  let actor = "test048u1";
  let stage = 0;
  const actorPage = Promise.withResolvers<APIReply>();
  const actorStarted = Promise.withResolvers<void>();
  const localePage = Promise.withResolvers<APIReply>();
  const localeStarted = Promise.withResolvers<void>();
  const payload = (name: string) => ({ items: [{ id: "follower01", username: name, signature: "", avatarUrl: "" }], hasMore: false, nextCursor: "", limit: 24 });
  const browser = await controlled(({ path, url }) => {
    if (path === "/api/v1/auth/me") return { data: { id: actor, username: actor, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (path === "/api/v1/users/actor0001/profile") return { data: publicProfile("Network owner") };
    if (path === "/api/v1/users/actor0001/followers") {
      assert.equal(url.searchParams.get("limit"), "24");
      if (stage === 0) return { data: payload("Previous viewer payload") };
      if (stage === 1) { actorStarted.resolve(); return actorPage.promise; }
      localeStarted.resolve(); return localePage.promise;
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/user/actor0001/followers`);
    await page.getByText("Previous viewer payload", { exact: true }).waitFor();
    stage = 1; actor = "network-second-actor";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:network-second-actor" })));
    await actorStarted.promise;
    assert.equal(await page.getByText("Previous viewer payload", { exact: true }).count(), 0);
    actorPage.resolve({ data: payload("Second viewer payload") });
    await page.getByText("Second viewer payload", { exact: true }).waitFor();
    stage = 2;
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await localeStarted.promise;
    assert.equal(await page.getByText("Second viewer payload", { exact: true }).count(), 0);
    localePage.resolve({ data: payload("新语言受控结果") });
    await page.getByText("新语言受控结果", { exact: true }).waitFor();
  } finally { actorPage.resolve({ data: payload("Second viewer payload") }); localePage.resolve({ data: payload("新语言受控结果") }); await browser.close(); }
});
