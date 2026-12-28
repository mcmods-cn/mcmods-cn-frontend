import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIHandler } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => { await fixture.start(); });
after(async () => { await fixture.close(); });

const editPath = "/news/oct03edit/edit";
const updatedAt = "2026-10-03T00:00:00Z";
function draftReceipt(body: string) {
  const { generation, baseRevision, clientSequence } = JSON.parse(body);
  assert.equal(generation, 1);
  assert.ok(Number.isSafeInteger(baseRevision) && baseRevision >= 0);
  assert.equal(clientSequence, baseRevision + 1);
  return { data: { updatedAt, generation, revision: baseRevision + 1, clientSequence } };
}

const payload = (title: string) => ({ kind: "news", category: "site", title, sourceLocale: "en-US", bodyMarkdown: "Synthetic body", minecraftVersions: [], modVersionMin: "", modVersionMax: "", severity: "minor", hasFix: false, issueUrl: "", bountyCurrency: "", bountyAmount: 0, projects: [], resources: [] });
const providers: APIHandler = ({ path }) => {
  if (path === "/api/v1/community/posts/oct03edit") return { data: { ...payload("A"), id: "oct03edit", publishedRevisionId: "oct03rev", coverFileId: "", coverUrl: "" } };
  if (path === "/api/v1/community/post-categories") return { data: { kind: "news", items: ["site"] } };
  if (path === "/api/v1/review-locks/community_post/oct03edit") return { data: { locked: false, subscribed: false, canSubscribe: false } };
  if (path === "/api/v1/markdown/config") return { data: {} };
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
};

async function startEditing(page: Page, query = "") {
  // Advance the original 15-second timer with Chromium's clock; do not change
  // application code or substitute the hook/React/browser event machinery.
  await page.clock.install();
  await page.goto(`${fixture.origin}${editPath}${query}`);
  await page.getByLabel("Title", { exact: true }).waitFor();
}

async function autosaveTick(page: Page) {
  const response = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/v1/users/me/drafts" && reply.request().method() === "POST");
  await page.clock.runFor(15_001);
  await response;
}

// The actual production React editor and draft HTTP client run unchanged.
// API replies are controlled fixtures: these prove browser behavior, not PG
// persistence or backend draft authorization (covered by separate Go tests).
test("OCT03 BUG126 A to B to A persists both changes and skips only the latest saved snapshot", { timeout: 30_000 }, async () => {
  const titles: string[] = [];
  const browser = await fixture.page(async request => {
    if (request.path === "/api/v1/users/me/drafts" && request.method === "POST") {
      titles.push(JSON.parse(request.body).payload.title);
      return draftReceipt(request.body);
    }
    return providers(request);
  });
  try {
    const { page } = browser;
    await startEditing(page);
    const title = page.getByLabel("Title", { exact: true });
    assert.equal(await title.inputValue(), "A");
    await page.clock.runFor(15_001);
    assert.deepEqual(titles, [], "Initialization must not create a redundant draft");
    await title.fill("B");
    await autosaveTick(page);
    await page.getByText(/^Draft autosaved at /).waitFor();
    await title.fill("A");
    await autosaveTick(page);
    assert.deepEqual(titles, ["B", "A"]);
    await page.clock.runFor(15_001);
    assert.deepEqual(titles, ["B", "A"], "An unchanged latest remote snapshot must not be reposted");
  } finally { await browser.close(); }
});

test("OCT03 BUG126 edits during an in-flight save follow up once and failed follow-up remains retryable", { timeout: 30_000 }, async () => {
  let release: () => void = () => {};
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let started: () => void = () => {};
  const firstRequest = new Promise<void>(resolve => { started = resolve; });
  const titles: string[] = [];
  const browser = await fixture.page(async request => {
    if (request.path === "/api/v1/users/me/drafts" && request.method === "POST") {
      titles.push(JSON.parse(request.body).payload.title);
      if (titles.length === 1) { started(); await blocked; }
      if (titles.length === 2) return { status: 503, code: "DRAFT_TEST_UNAVAILABLE", error: "Synthetic follow-up failure" };
      return draftReceipt(request.body);
    }
    return providers(request);
  });
  try {
    const { page } = browser;
    await startEditing(page);
    const title = page.getByLabel("Title", { exact: true });
    await title.fill("B");
    await page.clock.runFor(15_001);
    await firstRequest;
    await title.fill("C");
    release();
    await page.getByText("Draft autosave failed", { exact: true }).waitFor();
    assert.equal(await title.inputValue(), "C", "A failed follow-up must preserve the user's latest input");
    assert.deepEqual(titles, ["B", "C"], "Exactly one immediate follow-up is allowed per timer invocation");
    await autosaveTick(page);
    await page.getByText(/^Draft autosaved at /).waitFor();
    assert.deepEqual(titles, ["B", "C", "C"], "Failure must not advance the last successful B snapshot to C");
    await page.clock.runFor(15_001);
    assert.deepEqual(titles, ["B", "C", "C"]);
  } finally { release(); await browser.close(); }
});

test("OCT03 BUG126 restoring remote B then reverting to editor A is saved", { timeout: 30_000 }, async () => {
  const titles: string[] = [];
  const browser = await fixture.page(async request => {
    if (request.path === "/api/v1/users/me/drafts/oct03draft") return { data: { draftKey: "community:news:oct03edit", payload: payload("remote B"), updatedAt } };
    if (request.path === "/api/v1/users/me/drafts" && request.method === "POST") {
      titles.push(JSON.parse(request.body).payload.title);
      return draftReceipt(request.body);
    }
    return providers(request);
  });
  try {
    const { page } = browser;
    await startEditing(page, "?draft=oct03draft");
    await page.getByText("Draft restored", { exact: true }).waitFor();
    const title = page.getByLabel("Title", { exact: true });
    assert.equal(await title.inputValue(), "remote B");
    await title.fill("A");
    await autosaveTick(page);
    assert.deepEqual(titles, ["A"]);
  } finally { await browser.close(); }
});

for (const sameActor of [false, true]) test(`OCT03 BUG126 a late restore cannot overwrite a ${sameActor ? "new session of the same actor" : "new actor"} or release its restore guard`, { timeout: 30_000 }, async () => {
  let actor = "actor-a";
  let restores = 0;
  let releaseA: () => void = () => {};
  const delayedA = new Promise<void>(resolve => { releaseA = resolve; });
  let releaseB: () => void = () => {};
  const delayedB = new Promise<void>(resolve => { releaseB = resolve; });
  let startedA: () => void = () => {};
  const requestA = new Promise<void>(resolve => { startedA = resolve; });
  let startedB: () => void = () => {};
  const requestB = new Promise<void>(resolve => { startedB = resolve; });
  const titles: string[] = [];
  const browser = await fixture.page(async request => {
    if (request.path === "/api/v1/auth/me") return { data: { id: actor, username: actor, email: `${actor}@example.invalid`, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [{ code: "*", allow: true, priority: 100 }] } };
    if (request.path === "/api/v1/users/me/drafts/oct03draft") {
      restores++;
      if (restores === 1) { startedA(); await delayedA; return { data: { draftKey: "community:news:oct03edit", payload: payload("Private old session draft"), updatedAt } }; }
      startedB(); await delayedB;
      return sameActor
        ? { status: 503, code: "DRAFT_TEST_UNAVAILABLE", error: "Synthetic new-session restore failure" }
        : { status: 403, code: "FORBIDDEN", error: "Draft belongs to another actor" };
    }
    if (request.path === "/api/v1/users/me/drafts" && request.method === "POST") { titles.push(JSON.parse(request.body).payload.title); return draftReceipt(request.body); }
    return providers(request);
  });
  try {
    const { page } = browser;
    await startEditing(page, "?draft=oct03draft");
    await requestA;
    if (sameActor) {
      await page.evaluate(() => window.dispatchEvent(new Event("mcmods-auth-expired")));
      await page.getByLabel("Title", { exact: true }).waitFor({ state: "hidden" });
    } else actor = "actor-b";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:actor-b" })));
    await requestB;
    const title = page.getByLabel("Title", { exact: true });
    await title.fill("Actor B unsaved input");
    releaseA();
    await page.clock.runFor(15_001);
    assert.deepEqual(titles, [], "Old restore finally must not release the new editor's active restore guard");
    assert.equal(await title.inputValue(), "Actor B unsaved input");
    releaseB();
    await page.getByText("Draft autosave failed", { exact: true }).waitFor();
    await page.clock.runFor(15_001);
    assert.deepEqual(titles, [], "A failed recovery remains fenced until the author explicitly continues");
    await page.getByRole("button", { name: "Continue with published version" }).click();
    await autosaveTick(page);
    assert.deepEqual(titles, ["Actor B unsaved input"]);
    assert.equal(await title.inputValue(), "Actor B unsaved input");
    assert.notEqual(await title.inputValue(), "Private old session draft");
  } finally { releaseA(); releaseB(); await browser.close(); }
});

test("draft completion waits for a pending autosave before closing the active draft", { timeout: 30_000 }, async () => {
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const completion = Promise.withResolvers<void>();
  const events: string[] = [];
  const browser = await fixture.page(async (request) => {
    if (request.path === "/api/v1/users/me/drafts" && request.method === "POST") {
      events.push("autosave-start");
      started.resolve();
      await resume.promise;
      events.push("autosave-saved");
      return draftReceipt(request.body);
    }
    if (request.path === "/api/v1/community/posts/oct03edit" && request.method === "PUT") {
      return { data: { id: "oct03edit", revisionId: "confirmed-revision", reviewStatus: "pending", changeRequestId: "review" } };
    }
    if (request.path === "/api/v1/users/me/drafts/complete") {
      const { generation, baseRevision, clientSequence } = JSON.parse(request.body);
      assert.deepEqual([generation, baseRevision, clientSequence], [1, 1, 2]);
      events.push("complete");
      completion.resolve();
      return { data: { completed: true } };
    }
    return providers(request);
  });
  try {
    const { page } = browser;
    await startEditing(page);
    await page.getByLabel("Title", { exact: true }).fill("submitted draft");
    await page.clock.runFor(15_001);
    await started.promise;
    // Observe when the submission handler has consumed the successful business
    // response and had an event-loop turn to dispatch any draft request.
    await page.evaluate(() => {
      const original = Response.prototype.json;
      Response.prototype.json = async function () {
        const value = await original.call(this);
        if (value?.data?.revisionId === "confirmed-revision") {
          const marker = new MessageChannel();
          marker.port1.onmessage = () => {
            document.documentElement.dataset.submissionConsumed = "yes";
            marker.port1.close();
            marker.port2.close();
          };
          marker.port2.postMessage(null);
        }
        return value;
      };
    });
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await page.locator('html[data-submission-consumed="yes"]').waitFor({ state: "attached" });
    resume.resolve();
    await completion.promise;
    assert.deepEqual(events, ["autosave-start", "autosave-saved", "complete"]);
  } finally {
    resume.resolve();
    await browser.close();
  }
});

test("saved draft content never adopts a newer published revision without comparison", { timeout: 30_000 }, async () => {
  const submissions: string[] = [];
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/users/me/drafts/resumable") return { data: {
      draftKey: "community:news:oct03edit", updatedAt, payload: { ...payload("Old working copy"), baseRevisionId: "earlier01" },
    } };
    if (request.path === "/api/v1/community/posts/oct03edit" && request.method === "PUT") {
      submissions.push(JSON.parse(request.body).baseRevisionId);
      return { status: 409, code: "COMMUNITY_POST_EDIT_CONFLICT", error: "Controlled revision race" };
    }
    if (request.path === "/api/v1/users/me/drafts") return draftReceipt(request.body);
    return providers(request);
  });
  try {
    const { page } = browser;
    await startEditing(page, "?draft=resumable");
    await page.getByText("Draft restored", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "Old working copy");
    const submit = page.getByRole("button", { name: "Submit", exact: true });
    assert.equal(await submit.isDisabled(), true);
    const comparison=page.locator("details:has(a[download])");
    await comparison.locator("summary").filter({hasText:"View published version"}).click();
    const title=comparison.locator("fieldset").filter({has:page.locator("legend").filter({hasText:"title"})});
    await title.getByText("Old working copy",{exact:true}).waitFor();
    await title.getByText("A",{exact:true}).waitFor();
    assert(await title.getByRole("radio",{name:/My draft/}).isChecked());
    const download=comparison.getByRole("link",{name:"Download the original draft"});
    const original=await download.getAttribute("href");
    assert.equal(JSON.parse(decodeURIComponent(original!.split(",")[1])).title,"Old working copy");
    await comparison.getByRole("button", { name: "Apply selected fields and update the baseline" }).click();
    assert.equal(await page.getByLabel("Title", {exact:true}).inputValue(),"Old working copy");
    assert.equal(await page.getByRole("link",{name:"Download the original draft"}).getAttribute("href"),original);
    const reply = page.waitForResponse(r => r.request().method() === "PUT");
    await submit.click();
    await reply;
    assert.deepEqual(submissions, ["oct03rev"]);
  } finally { await browser.close(); }
});

test("the editor flushes unsampled input on in-app navigation before the fifteen-second timer", { timeout: 30_000 }, async () => {
  const posted = Promise.withResolvers<{ draftKey: string; payload: { title: string } }>();
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/users/me/drafts" && request.method === "POST") {
      posted.resolve(JSON.parse(request.body));
      return draftReceipt(request.body);
    }
    if (request.path === "/api/v1/community/posts") return { data: { items: [], hasMore: false, nextCursor: "" } };
    if (request.path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
    return providers(request);
  });
  try {
    const { page } = browser;
    await startEditing(page);
    await page.getByLabel("Title", { exact: true }).fill("Last keystrokes before navigation");
    const guard = page.waitForEvent("dialog").then(async event => {
      assert.equal(event.type(), "confirm");
      await event.accept();
    });
    await page.locator('main a[href="/news"]').first().click();
    await guard;
    const receipt = await posted.promise;
    assert.match(receipt.draftKey, /^community:news:oct03edit~/);
    assert.equal(receipt.payload.title, "Last keystrokes before navigation");
  } finally { await browser.close(); }
});

test("a failed exit save can be recovered by its owner after reloading the editor", { timeout: 30_000 }, async () => {
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/users/me/drafts" && request.method === "POST") return { status: 503, error: "Offline during exit" };
    if (request.path === "/api/v1/community/posts") return { data: { items: [], hasMore: false } };
    if (request.path === "/api/v1/minecraft/versions") return { data: { versions: [], loaders: [] } };
    return providers(request);
  });
  try {
    const { page } = browser;
    await startEditing(page);
    await page.getByLabel("Title", { exact: true }).fill("Recover this copy");
    const failed = page.waitForResponse(reply => reply.status() === 503 && new URL(reply.url()).pathname === "/api/v1/users/me/drafts");
    const guard = page.waitForEvent("dialog").then(async event => {
      assert.equal(event.type(), "confirm");
      await event.accept();
    });
    await page.locator('main a[href="/news"]').first().click();
    await guard;
    await failed;
    await page.goto(fixture.origin + editPath);
    await page.getByText("A local copy from an interrupted save is available.").waitFor();
    await page.getByRole("button", { name: "Use saved copy", exact: true }).click();
    assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "Recover this copy");
  } finally { await browser.close(); }
});

test("ignoring a local recovery preserves it until a newer save is acknowledged", { timeout: 30_000 }, async () => {
  let offline = true;
  const browser = await fixture.page(request => {
    if (request.path === "/api/v1/users/me/drafts" && request.method === "POST") {
      return offline ? { status: 503, error: "Offline during exit" } : draftReceipt(request.body);
    }
    return providers(request);
  });
  try {
    const { page } = browser;
    await startEditing(page);
    const title = page.getByLabel("Title", { exact: true });
    await title.fill("Unconfirmed");
    await autosaveTick(page);
    await page.getByText("Draft autosave failed", { exact: true }).waitFor();
    await page.reload();
    const keep = page.getByRole("button", { name: "Keep current input", exact: true });
    await keep.waitFor();
    assert.ok(await page.locator("time[datetime]").count());
    await keep.click();
    const localKeys = () => page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith("mcmods-draft-recovery:")));
    assert.ok((await localKeys()).length);
    offline = false;
    await title.fill("Newer save");
    await autosaveTick(page);
    await page.getByText(/^Draft autosaved at /).waitFor();
    assert.deepEqual(await localKeys(), []);
    await page.reload();
    await title.waitFor();
    assert.equal(await keep.count(), 0);
  } finally { await browser.close(); }
});

test("F06 a 120-second draft cooldown covers hidden ticks, exit flushes and resume", { timeout: 30_000 }, async () => {
  const titles: string[] = [];
  const { page, close } = await fixture.page(request => {
    if (request.path === "/api/v1/users/me/drafts" && request.method === "POST") {
      titles.push(JSON.parse(request.body).payload.title);
      if (titles.length === 1) return { status: 429, retryAfter: 120, error: "rate limited" };
      return draftReceipt(request.body);
    }
    return providers(request);
  });
  const visibility = (hidden: boolean) => page.evaluate(state => {
    Object.defineProperties(document, {
      hidden: { configurable: true, value: state },
      visibilityState: { configurable: true, value: state ? "hidden" : "visible" },
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  try {
    await startEditing(page);
    const title = page.getByLabel("Title", { exact: true });
    await title.fill("first");
    await autosaveTick(page);
    await page.locator('[role="alert"] button:disabled').first().waitFor();
    await title.fill("latest");
    await visibility(true);
    await page.clock.fastForward(60_000);
    await visibility(false);
    await page.clock.fastForward(20_000);
    await visibility(true);
    await page.clock.fastForward(50_000);
    assert.deepEqual(titles, ["first"]);
    const response = page.waitForResponse(r => r.url().endsWith("/users/me/drafts") && r.request().method() === "POST");
    await visibility(false);
    await response;
    await page.getByText(/^Draft autosaved at /).waitFor();
    await page.clock.fastForward(15_001);
    assert.deepEqual(titles, ["first", "latest"]);
  } finally { await close(); }
});
