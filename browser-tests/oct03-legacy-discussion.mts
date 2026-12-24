import assert from "node:assert/strict";
import { test } from "node:test";
import type { APIReply } from "./fixture.mts";
import { fixture, controlled, settle, post, comment, comments, postReads } from "./oct03-legacy-shared.mts";

test("comment edits respect the Unicode budget without dropping the existing draft or its selection", async () => {
  const writes: string[] = [];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/stickers") {
      return { data: { locale: "en-US", packs: [{
        code: "test", name: "Test", stickers: [{ code: "leaf", name: "Leaf", imageURL: "/favicon.ico", mimeType: "image/png", width: 16, height: 16 }],
      }] } };
    }
    if (request.method === "POST" && request.path === "/api/v1/comment-targets/community_post/post00001/comments") {
      writes.push(JSON.parse(request.body).body);
      return { status: 202, data: { id: "budget01", status: "pending", moderation: true } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions/post00001");
    const editor = page.getByPlaceholder("Write a comment. Markdown is supported.");
    const form = editor.locator("xpath=ancestor::form[1]");
    const submit = form.getByRole("button", { name: "Comment", exact: true });
    const error = form.getByRole("alert").filter({ hasText: "10000" });
    const full = "a".repeat(9999) + "X";
    const selectFirst = () => editor.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(0, 1));
    const assertOriginal = async () => {
      assert.equal(await editor.inputValue(), full);
      assert.deepEqual(await editor.evaluate((input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd]), [0, 1]);
    };
    await editor.fill(full);
    await selectFirst();
    await form.getByRole("button", { name: "Bold", exact: true }).click();
    await error.waitFor();
    await assertOriginal();
    await form.getByRole("button", { name: "Stickers", exact: true }).click();
    await form.getByRole("button", { name: "Leaf", exact: true }).click();
    await assertOriginal();

    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: fixture.origin });
    await page.evaluate(text => navigator.clipboard.writeText(text), "b".repeat(30_000));
    await editor.press("ControlOrMeta+v");
    await assertOriginal();
    await editor.fill(full + "a");
    assert.equal(await editor.inputValue(), full + "a");
    assert.equal(await submit.isDisabled(), true);
    assert.equal(await form.getByRole("button", { name: "Preview", exact: true }).isDisabled(), true);
    assert.deepEqual(writes, []);

    const supplementary = "𠮷".repeat(9999);
    await editor.fill(supplementary);
    // Use the browser's composition path to commit the final emoji.
    const session = await page.context().newCDPSession(page);
    try {
      await session.send("Input.imeSetComposition", { text: "🌿", selectionStart: 2, selectionEnd: 2 });
      await session.send("Input.insertText", { text: "🌿" });
    } finally { await session.detach(); }
    const final = supplementary + "🌿";
    assert.equal(await editor.inputValue(), final);
    assert.equal(await submit.isEnabled(), true);
    assert.equal(await error.count(), 0);
    await submit.click();
    await page.getByText("The comment was submitted for review and will be public after approval.", { exact: true }).waitFor();
    assert.deepEqual(writes, [final]);
  } finally { await browser.close(); }
});

test("OCT03 LEGACY016 actual post and comment report buttons share reasons and unified POST", { timeout: 30_000 }, async () => {
  const reports: Array<Record<string, unknown>> = [];
  const reasonTypes: string[] = [];
  const browser = await controlled(request => {
    const { path, method, body, url } = request;
    if (path === "/api/v1/reports/reasons") { reasonTypes.push(url.searchParams.get("targetType") || ""); return { data: { items: [{ code: "spam", i18nKey: "reports.reasons.spam", requiresCustomText: false }] } }; }
    if (path === "/api/v1/reports" && method === "POST") { reports.push(JSON.parse(body)); return { data: { id: `report${reports.length}` } }; }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    await page.getByText("Synthetic comment body", { exact: true }).waitFor();
    for (const [index, type, id] of [[0, "discussion", "post00001"], [1, "comment", "comment01"]] as const) {
      if (index) await page.locator('[data-comment-id="comment01"] details summary').click();
      await page.getByRole("button", { name: "Report", exact: true }).nth(index).click();
      const dialog = page.getByRole("dialog", { name: "Submit report", exact: true });
      await dialog.getByRole("combobox", { name: "Reason", exact: true }).selectOption("spam");
      await dialog.getByRole("button", { name: "Submit report", exact: true }).click();
      await page.getByRole("dialog").filter({ hasText: /Report received/ }).getByRole("button", { name: "Close" }).click();
      await dialog.waitFor({ state: "detached" });
      assert.equal(reports.at(-1)?.targetType, type);
      assert.equal(reports.at(-1)?.targetId, id);
      assert.equal(reports.at(-1)?.reasonCode, "spam");
    }
    assert.deepEqual(reasonTypes, ["discussion", "comment"]);
    assert.equal(reports.length, 2);
  } finally { await browser.close(); }
});

test("a restored comment editor can submit after its earlier upload was cancelled", { timeout: 30_000 }, async () => {
  const uploadStarted = Promise.withResolvers<void>();
  const upload = Promise.withResolvers<APIReply>();
  const writes: string[] = [];
  const browser = await controlled(request => {
    const { path, method, url, body } = request;
    if (path === "/api/v1/comment-targets/community_post/post00001/comments") {
      if (method === "POST") {
        const content = JSON.parse(body).body;
        writes.push(content);
        return { data: comment("comment02", content) };
      }
      return { data: { ...comments(), capabilities: { canCreate: url.searchParams.get("sort") !== "oldest" } } };
    }
    if (path === "/api/v1/users/me/oss/uploads/presign") {
      uploadStarted.resolve();
      return upload.promise;
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const input = page.getByPlaceholder("Write a comment. Markdown is supported.");
    const draft = "Keep this draft through the permission refresh";
    await input.fill(draft);
    await page.locator('input[type="file"]').first().setInputFiles({ name: "cancelled.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic") });
    await uploadStarted.promise;
    const sort = page.getByRole("combobox", { name: "Sort", exact: true });
    await sort.selectOption("oldest");
    await page.getByText("This account does not have permission to comment.", { exact: true }).waitFor();
    await sort.selectOption("latest");
    await input.waitFor();
    assert.equal(await input.inputValue(), draft);
    upload.resolve({ data: { uploadRequired: false, file: { id: "cancelled.txt", originalName: "cancelled.txt", sizeBytes: 9, contentType: "text/plain" } } });
    assert.deepEqual(writes, []);
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await page.locator('[data-comment-id="comment02"]').waitFor();
    assert.deepEqual(writes, [draft]);
    assert.equal(await page.getByText("cancelled.txt", { exact: true }).count(), 0);
  } finally {
    upload.resolve({ status: 503, error: "Fixture closed" });
    await browser.close();
  }
});

async function within(page: import("playwright").Page, signal: Promise<void>, action: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([signal, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(action + " did not arrive on " + page.url())), 6_000);
    })]);
  } finally { clearTimeout(timer); }
}

test("OCT03 FP055 pending comment and reply preserve newly typed input; reaction guards same tick and actor scope", { timeout: 30_000 }, async () => {
  const submitted = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  const reaction = Promise.withResolvers<APIReply>();
  const reacted = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<APIReply>();
  const replied = Promise.withResolvers<void>();
  const delayedReply = Promise.withResolvers<APIReply>();
  const delayedReplyStarted = Promise.withResolvers<void>();
  const attachmentReply = Promise.withResolvers<APIReply>();
  const attachmentReplyStarted = Promise.withResolvers<void>();
  const draftUpload = Promise.withResolvers<APIReply>();
  const draftUploadStarted = Promise.withResolvers<void>();
  const watch = Promise.withResolvers<APIReply>();
  const watched = Promise.withResolvers<void>();
  const oldSort = Promise.withResolvers<APIReply>();
  const oldSortStarted = Promise.withResolvers<void>();
  const writes: Array<{ body: string; parentId?: string; attachmentFileIds: string[] }> = [];
  let reactionWrites = 0;
  let watchWrites = 0;
  let actor = "test048u1";
  const browser = await controlled(request => {
    const { path, method, body, url } = request;
    if (path === "/api/v1/auth/me") return { data: { id: actor, username: actor, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (path === "/api/v1/comment-targets/community_post/post00001/comments") {
      if (method === "POST") {
        const request = JSON.parse(body) as { body: string; parentId?: string; attachmentFileIds: string[] };
        writes.push(request);
        if (request.parentId) {
          if (request.body === "Matching text for separate replies") {
            delayedReplyStarted.resolve();
            return delayedReply.promise;
          }
          if (request.body === "Keep the next pending attachment") {
            attachmentReplyStarted.resolve();
            return attachmentReply.promise;
          }
          replied.resolve();
          return reply.promise;
        }
        if (writes.length > 2) return { data: comment("comment06", request.body) };
        started.resolve(); return submitted.promise;
      }
      assert.equal(url.searchParams.get("limit"), "20");
      if (url.searchParams.get("sort") === "oldest") { oldSortStarted.resolve(); return oldSort.promise; }
      if (url.searchParams.get("sort") === "hot") return { data: comments([comment("comment04", "Current hot ordering")]) };
      return { data: comments([{ ...comment("comment01", "Synthetic comment body"), reactions: { thumbs_up: 1 }, canWatch: true }]) };
    }
    if (path === "/api/v1/comments/comment01/reaction") { reactionWrites++; reacted.resolve(); return reaction.promise; }
    if (path === "/api/v1/comments/comment01/watch") { watchWrites++; watched.resolve(); return watch.promise; }
    if (path === "/api/v1/users/me/oss/uploads/presign") {
      const upload = JSON.parse(body) as { originalName: string };
      if (upload.originalName === "pending-reply.txt") {
        draftUploadStarted.resolve();
        return draftUpload.promise;
      }
      return { data: { uploadRequired: false, file: { id: upload.originalName, originalName: upload.originalName, sizeBytes: 8, contentType: "text/plain" } } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const input = page.getByPlaceholder("Write a comment. Markdown is supported.");
    const attachmentInput = page.locator('input[type="file"]').first();
    await attachmentInput.setInputFiles({ name: "submitted.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic") });
    await page.getByText("submitted.txt", { exact: true }).waitFor();
    await input.fill("Submitted snapshot");
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await started.promise;
    await input.fill("New unsent draft");
    await attachmentInput.setInputFiles({ name: "unsent.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic") });
    await page.getByText("unsent.txt", { exact: true }).waitFor();
    submitted.resolve({ data: comment("comment02", "Submitted snapshot") });
    await page.getByText("Submitted snapshot", { exact: true }).waitFor();
    assert.equal(await input.inputValue(), "New unsent draft");
    assert.equal(writes[0].body, "Submitted snapshot");
    assert.deepEqual(writes[0].attachmentFileIds, ["submitted.txt"]);
    assert.equal(await page.getByText("submitted.txt", { exact: true }).count(), 0);
    assert.equal(await page.getByText("unsent.txt", { exact: true }).count(), 1);
    const parent = page.locator('[data-comment-id="comment01"]');
    await parent.getByRole("button", { name: "Reply", exact: true }).click();
    const replyForm = page.locator('form').filter({ has: page.getByText("Replying to Other commenter", { exact: true }) });
    const replyInput = replyForm.getByPlaceholder("Write a comment. Markdown is supported.");
    await replyInput.fill("Submitted reply snapshot");
    await replyForm.getByRole("button", { name: "Reply", exact: true }).click();
    await replied.promise;
    await replyInput.fill("New unsent reply");
    reply.resolve({ data: { ...comment("comment03", "Submitted reply snapshot"), parentId: "comment01", rootId: "comment01", depth: 1 } });
    await page.getByText("Submitted reply snapshot", { exact: true }).waitFor();
    assert.equal(await replyInput.inputValue(), "New unsent reply");
    assert.equal(writes[1].parentId, "comment01");
    page.once("dialog", dialog => dialog.accept());
    await replyForm.getByRole("button", { name: "Cancel", exact: true }).click();
    await parent.getByRole("button", { name: "Reply", exact: true }).click();
    await replyInput.fill("Matching text for separate replies");
    await replyForm.getByRole("button", { name: "Reply", exact: true }).click();
    await within(page, delayedReplyStarted.promise, "delayedReplyStarted");
    const nextParent = page.locator('[data-comment-id="comment02"]');
    await nextParent.getByRole("button", { name: "Reply", exact: true }).click();
    const nextInput = nextParent.getByPlaceholder("Write a comment. Markdown is supported.");
    await nextInput.fill("Matching text for separate replies");
    delayedReply.resolve({ data: { ...comment("comment07", "Matching text for separate replies"), parentId: "comment01", rootId: "comment01", depth: 1 } });
    await page.locator('[data-comment-id="comment07"]').waitFor();
    assert.equal(await nextInput.inputValue(), "Matching text for separate replies");
    page.once("dialog", dialog => dialog.accept());
    await nextParent.getByRole("button", { name: "Cancel", exact: true }).click();
    await parent.getByRole("button", { name: "Reply", exact: true }).click();
    await replyInput.fill("Keep the next pending attachment");
    await replyForm.getByRole("button", { name: "Reply", exact: true }).click();
    await within(page, attachmentReplyStarted.promise, "attachmentReplyStarted");
    await replyForm.locator('input[type="file"]').setInputFiles({ name: "pending-reply.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic") });
    // Cookie-bound writes serialize. The upload must enter the draft before
    // the previous write releases the session lock and allows its ticket.
    await replyForm.getByText("pending-reply.txt", { exact: true }).waitFor();
    attachmentReply.resolve({ data: { ...comment("comment08", "Keep the next pending attachment"), parentId: "comment01", rootId: "comment01", depth: 1 } });
    await within(page, draftUploadStarted.promise, "draftUploadStarted");
    await page.locator('[data-comment-id="comment08"]').waitFor();
    assert.equal(await replyInput.inputValue(), "Keep the next pending attachment");
    draftUpload.resolve({ data: { uploadRequired: false, file: { id: "pending-reply.txt", originalName: "pending-reply.txt", sizeBytes: 9, contentType: "text/plain" } } });
    await replyForm.getByRole("button", { name: "Reply", exact: true }).waitFor();
    await replyForm.getByText("pending-reply.txt", { exact: true }).waitFor();
    page.once("dialog", dialog => dialog.accept());
    await replyForm.getByRole("button", { name: "Cancel", exact: true }).click();
    const thumb = page.getByRole("button", { name: "👍 1", exact: true });
    await thumb.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await within(page, reacted.promise, "reacted");
    assert.equal(reactionWrites, 1, "same-tick native clicks share the in-flight mutation guard");
    await parent.getByRole("button", { name: "Watch", exact: true }).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await within(page, watched.promise, "watched");
    assert.equal(watchWrites, 1);
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await page.getByText("New unsent draft", { exact: true }).waitFor();
    watch.resolve({ data: { active: true, mutedForever: false, unreadCount: 0, watchedReplies: 0 } });
    await parent.getByRole("button", { name: "Watching", exact: true }).waitFor();
    assert.equal(await page.getByText("New unsent draft", { exact: true }).count(), 1, "watch acknowledgement must preserve a concurrently published comment");
    actor = "second-commenter";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:second-commenter" })));
    await page.getByText("Submitted snapshot", { exact: true }).waitFor({ state: "detached" });
    await thumb.waitFor();
    reaction.resolve({ data: {} });
    await settle(page);
    assert.equal(await page.getByRole("button", { name: "👍 2", exact: true }).count(), 0, "the old actor's acknowledgement cannot update the new actor's list");
    assert.equal(await page.getByRole("button", { name: "Watching", exact: true }).count(), 0);
    await page.getByRole("combobox", { name: "Sort", exact: true }).selectOption("oldest");
    await within(page, oldSortStarted.promise, "oldSortStarted");
    await page.getByRole("combobox", { name: "Sort", exact: true }).selectOption("hot");
    await page.getByText("Current hot ordering", { exact: true }).waitFor();
    oldSort.resolve({ data: comments([comment("comment05", "Late old ordering")]) });
    await settle(page);
    assert.equal(await page.getByText("Late old ordering", { exact: true }).count(), 0);
  } finally { submitted.resolve({ data: comment("comment02", "Submitted snapshot") }); reply.resolve({ data: comment("comment03", "Submitted reply snapshot") }); delayedReply.resolve({ data: comment("comment07", "Matching text for separate replies") }); attachmentReply.resolve({ data: comment("comment08", "Keep the next pending attachment") }); draftUpload.resolve({ status: 503, error: "Fixture closed" }); reaction.resolve({ data: {} }); watch.resolve({ data: {} }); oldSort.resolve({ data: comments([]) }); await browser.close(); }
});

test("community edits remove one unresolved resource and retire a pending save with its actor", { timeout: 20_000 }, async () => {
  const path = "/api/v1/community/posts/post00001";
  const held = Promise.withResolvers<APIReply>();
  const requests: { baseRevisionId: string; resources: { identifier: string }[] }[] = [];
  let actorId = "editor001";
  const browser = await controlled(request => {
    if (request.path === "/api/v1/auth/me") return { data: { id: actorId, username: actorId, roleCodes: [], permissionVersion: 1, rbacVersion: 1, permissionRules: [] } };
    if (request.path === path && request.method === "PUT") { requests.push(JSON.parse(request.body));
      return requests.length === 1 ? { status: 409, code: "COMMUNITY_POST_EDIT_CONFLICT", error: "Synthetic edit conflict" } : held.promise; }
    if (request.path === path) return { data: { ...post, publishedRevisionId: "published-before-edit", category: "help", projects: null, minecraftVersions: null,
      resources: ["fixture:first", "fixture:second"].map(identifier => ({ identifier, kind: "minecraft.item", unresolved: true })) } };
    if (request.path === "/api/v1/community/post-categories") return { data: { items: ["help"] } };
    if (request.path === "/api/v1/economy/currencies") return { data: { items: [] } };
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions/post00001/edit");
    const first = page.locator("div.flex.items-center.gap-3.p-3").filter({ has: page.locator("code", { hasText: "fixture:first" }) });
    await first.getByRole("button", { name: "Delete", exact: true }).click();
    assert.equal(await first.count(), 0);
    await page.locator("code", { hasText: "fixture:second" }).waitFor();
    const submit = page.getByRole("button", { name: "Submit", exact: true });
    await submit.click();
    await page.getByText(/This post changed after you opened the editor/).waitFor();
    assert.deepEqual(requests.map(item => item.baseRevisionId), ["published-before-edit"]);
    assert.equal(await first.count(), 0);
    assert.equal(await page.locator("code", { hasText: "fixture:second" }).count(), 1);
    const started = page.waitForRequest(req => new URL(req.url()).pathname === path && req.method() === "PUT");
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await started;
    assert.deepEqual(requests.map(item => item.resources.map(resource => resource.identifier)), [["fixture:second"], ["fixture:second"]]);
    const cancelled = page.waitForEvent("requestfailed", { predicate: req => new URL(req.url()).pathname === path && req.method() === "PUT", timeout: 4000 });
    void cancelled.catch(() => {});
    const identity = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/auth/me");
    actorId = "editor002";
    await page.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:community-fixture" })));
    assert.equal((await (await identity).json()).data.id, actorId);
    assert.equal((await cancelled).failure()?.errorText, "net::ERR_ABORTED");
    held.resolve({ data: { ...post, changeRequestId: "review001" } });
    await settle(page);
    assert.equal(new URL(page.url()).pathname, "/discussions/post00001/edit");
  } finally { held.resolve({ status: 503, error: "Fixture closed" }); await browser.close(); }
});

test("changing a community catalog query starts at its own first page", { timeout: 20_000 }, async () => {
  const queries: string[] = [];
  const browser = await controlled(({ path, url }) => {
    if (path !== "/api/v1/community/posts") return;
    const q = url.searchParams.get("q") || "", cursor = url.searchParams.get("cursor") || "";
    if (q) queries.push(cursor);
    return { data: { items: [{ ...post, minecraftVersions: null, projects: null, resources: null, title: q || (cursor ? "Second ordinary page" : "First ordinary page") }],
      categories: ["help"], nextCursor: cursor || q ? "" : "page-two", hasMore: !q && !cursor } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions");
    await page.getByRole("heading", { name: "First ordinary page", exact: true }).waitFor();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await page.getByRole("heading", { name: "Second ordinary page", exact: true }).waitFor();
    const input = page.locator('main input[type="search"]').first();
    await input.fill("A new filter");
    await input.press("Enter");
    await page.getByRole("heading", { name: "A new filter", exact: true }).waitFor();
    assert.deepEqual(queries, [""]);
  } finally { await browser.close(); }
});
