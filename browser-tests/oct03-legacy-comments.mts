import assert from "node:assert/strict";
import { test } from "node:test";
import type { APIReply } from "./fixture.mts";
import { fixture, stamp, controlled, settle, comment, comments, postReads } from "./oct03-legacy-shared.mts";

async function openAction(page: import("playwright").Page, name: string) {
  const card = page.locator('[data-comment-id="comment01"]');
  const menu = card.locator("details").filter({ has: page.locator("summary") }).first();
  await menu.waitFor();
  if (!await menu.evaluate(node => node.hasAttribute("open"))) await menu.locator("summary").click();
  await menu.getByRole("button", { name, exact: true }).click();
}
const commentDraft = (page: import("playwright").Page) => page.locator("#edit-comment01");
const commitEdit = (page: import("playwright").Page) => commentDraft(page).locator("xpath=ancestor::form[1]").locator("button[type=submit]");

test("a committed comment edit receipt preserves its author and advances the next edit version", { timeout: 30_000 }, async () => {
  const edits: Array<{ baseUpdatedAt: string; body: string }> = [];
  const versions = ["2026-10-03T01:01:00Z", "2026-10-03T01:02:00Z"];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments") {
      return { data: comments([{ ...comment("comment01", "Synthetic editable remark"), canEdit: true }]) };
    }
    if (request.path === "/api/v1/comments/comment01" && request.method === "PATCH") {
      const edit = JSON.parse(request.body) as { baseUpdatedAt: string; body: string };
      edits.push(edit);
      return { data: { id: "comment01", body: edit.body, updatedAt: versions[edits.length - 1], detailsUnavailable: true } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const card = page.locator('[data-comment-id="comment01"]');
    for (const body of ["First saved remark", "Second saved remark"]) {
      await openAction(page, "Edit");
      await commentDraft(page).fill(body);
      await commitEdit(page).click();
      await card.getByText(body, { exact: true }).waitFor();
      await card.getByText("Other commenter", { exact: true }).first().waitFor();
    }
    assert.deepEqual(edits.map(edit => edit.baseUpdatedAt), [stamp, versions[0]]);
  } finally { await browser.close(); }
});

test("comment edits send the rendered version and require a new action after a conflict", async () => {
  const updatedAt = "2026-10-03T01:15:00Z";
  const latest = "Concurrent published edit";
  const writes: Array<{ body: string; baseUpdatedAt: string }> = [];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments") {
      return { data: comments([{ ...comment("comment01", "Initial published edit"), canEdit: true }]) };
    }
    if (request.path === "/api/v1/comments/comment01" && request.method === "PATCH") {
      const payload = JSON.parse(request.body);
      writes.push(payload);
      return writes.length === 1
        ? { status: 409, code: "COMMENT_EDIT_CONFLICT", error: "Version changed", details: { body: latest, updatedAt, deleted: false } }
        : { data: { ...comment("comment01", payload.body), canEdit: true, updatedAt: "2026-10-03T01:30:00Z" } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions/post00001");
    const card = page.locator('[data-comment-id="comment01"]');
    await openAction(page, "Edit");
    await commentDraft(page).fill("\u0085First proposal\u3000");
    await commitEdit(page).click();
    await card.getByText(latest, { exact: true }).first().waitFor();
    await page.getByText("The comment changed elsewhere. The latest content is loaded; review it and try again.", { exact: true }).waitFor();
    assert.deepEqual(writes, [{ body: "First proposal", baseUpdatedAt: stamp }]);
    assert.equal(await card.locator("textarea[readonly]").inputValue(), latest);
    assert.match(await commentDraft(page).inputValue(), /First proposal/);
    await commentDraft(page).fill("Second proposal");
    page.once("dialog", dialog => dialog.accept());
    const receipt = page.waitForResponse(r => r.request().method() === "PATCH" && new URL(r.url()).pathname === "/api/v1/comments/comment01");
    await commitEdit(page).click();
    assert.equal((await receipt).status(), 200);
    await commentDraft(page).waitFor({ state: "detached" });
    await card.getByText("Second proposal", { exact: true }).waitFor();
    assert.deepEqual(writes[1], { body: "Second proposal", baseUpdatedAt: updatedAt });
    assert.equal(writes.length, 2);
  } finally { await browser.close(); }
});

test("a failed edit from the first visible thread action retains the authorized user's draft", { timeout: 20_000 }, async () => {
  const original = "Original thread comment";
  const attempt = "First visible action draft";
  let writes = 0;
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comments/comment01/thread") {
      const { target, items } = comments([{ ...comment("comment01", original), canEdit: true }]);
      return { data: { target, items, focusId: "comment01", nextCursor: "", pathTruncated: false } };
    }
    if (request.path === "/api/v1/comments/comment01" && request.method === "PATCH") {
      writes++;
      return { status: 503, code: "HTTP_503", error: "Temporary failure" };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    // Activate the real action as soon as the authorized thread renders.
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        const card = document.querySelector('[data-comment-id="comment01"]');
        const action = Array.from(card?.querySelectorAll("button") ?? []).find(button => button.getAttribute("aria-label") === "Edit" && !button.disabled);
        if (action) { observer.disconnect(); action.click(); }
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    await page.goto(fixture.origin + "/comments/comment01");
    assert.equal(await commentDraft(page).inputValue(), original);
    await commentDraft(page).fill(attempt);
    await commitEdit(page).click();
    await page.getByText("This service is temporarily unavailable. Try again later.", { exact: true }).first().waitFor();
    assert.equal(await commentDraft(page).inputValue(), attempt);
    assert.equal(writes, 1);
  } finally { await browser.close(); }
});

test("a failed comment edit keeps the latest corrected draft for its original version", async () => {
  const original = "Published comment";
  const corrected = "Corrected comment draft";
  const writes: string[] = [];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments") {
      return { data: comments([{ ...comment("comment01", original), canEdit: true }]) };
    }
    if (request.path === "/api/v1/comments/comment01" && request.method === "PATCH") {
      writes.push(JSON.parse(request.body).body);
      return writes.length === 1 ? { status: 503, code: "HTTP_503", error: "Temporary failure" }
        : { data: { ...comment("comment01", corrected), canEdit: true, updatedAt: "2026-10-03T01:01:00Z" } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions/post00001");
    const card = page.locator('[data-comment-id="comment01"]');
    await openAction(page, "Edit");
    const tooLong = "a".repeat(10001);
    const edit = async (input: string) => {
      const initial = await commentDraft(page).inputValue();
      await commentDraft(page).fill(input);
      if (input === tooLong) assert(await commitEdit(page).isDisabled());
      else await commitEdit(page).click();
      return initial;
    };
    assert.equal(await edit(tooLong), original);
    await page.getByText(/Comments can contain up to 10000/).waitFor();
    assert.deepEqual(writes, []);
    assert.equal(await edit(corrected), tooLong);
    await page.getByText("This service is temporarily unavailable. Try again later.", { exact: true }).waitFor();
    assert.equal(await edit(corrected), corrected);
    await card.getByText(corrected, { exact: true }).waitFor();
    assert.deepEqual(writes, [corrected, corrected]);
  } finally { await browser.close(); }
});

test("a committed comment deletion clears attachments, actions and loaded reply previews", { timeout: 30_000 }, async () => {
  const parentBody = "Deletion fixture parent";
  const childBody = "Reply stays visible";
  let deletes = 0;
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments") {
      return { data: { ...comments(), items: [
        { ...comment("comment01", parentBody), canDelete: true, canEdit: true, pinned: true, childCount: 1,
          attachments: [{ fileId: "testfile1", fileName: "fixture.txt", contentType: "text/plain", sizeBytes: 7, kind: "file", status: "ready", url: "/test-file" }] },
        { ...comment("comment02", childBody), parentId: "comment01", depth: 1, floorNumber: 2,
          parent: { id: "comment01", authorName: "Other commenter", bodySummary: parentBody, deleted: false } },
      ] } };
    }
    if (request.path === "/api/v1/comments/comment01" && request.method === "DELETE") {
      deletes++;
      return { data: { deleted: true } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const parent = page.locator('[data-comment-id="comment01"]');
    const child = page.locator('[data-comment-id="comment02"]');
    await parent.getByRole("link", { name: /fixture\.txt/ }).waitFor();
    await child.getByRole("button", { name: new RegExp(parentBody) }).waitFor();
    page.once("dialog", dialog => dialog.accept());
    await openAction(page, "Delete");
    await parent.getByText(parentBody, { exact: true }).waitFor({ state: "detached" });
    assert.equal(await parent.getByRole("link", { name: /fixture\.txt/ }).count(), 0);
    assert.equal(await parent.getByRole("button", { name: "Edit", exact: true }).count(), 0);
    assert.equal(await child.getByRole("button", { name: new RegExp(parentBody) }).count(), 0);
    await child.getByText(childBody, { exact: true }).waitFor();
    assert.equal(deletes, 1);
  } finally { await browser.close(); }
});

test("comment submission receipts distinguish published, pending review and no longer visible", { timeout: 30_000 }, async () => {
  const statuses = ["published", "pending", "hidden"] as const;
  let writes = 0;
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments" && request.method === "POST") {
      const status = statuses[writes++];
      return status === "pending"
        ? { status: 202, data: { id: "receipt02", status, moderation: true } }
        : { status: status === "published" ? 201 : 200, data: { id: "receipt01", status, moderation: false, detailsUnavailable: true } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const editor = page.getByRole("textbox", { name: "Comments", exact: true });
    for (const [index, message] of [
      "Comment published. Its details are temporarily unavailable.",
      "The comment was submitted for review and will be public after approval.",
      "This submission has already been processed. The comment is no longer visible.",
    ].entries()) {
      await editor.fill(`Synthetic submitted text ${index}`);
      await page.getByRole("button", { name: "Comment", exact: true }).click();
      await page.getByText(message, { exact: true }).waitFor({ timeout: 6000 });
      assert.equal(await editor.inputValue(), "");
      assert.equal(await page.locator("[data-comment-id]").count(), 1);
      assert.equal(writes, index + 1);
    }
  } finally { await browser.close(); }
});

test("an unconfirmed comment response keeps the draft and its idempotency key for retry", { timeout: 30_000 }, async () => {
  const keys: string[] = [];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/comment-targets/community_post/post00001/comments" && request.method === "POST") {
      const { idempotencyKey } = JSON.parse(request.body) as { idempotencyKey: string };
      assert.ok(idempotencyKey);
      assert.equal(request.headers["idempotency-key"], idempotencyKey);
      keys.push(idempotencyKey);
      return { status: 200, data: keys.length === 1 ? { moderation: true } : { id: "receipt02", status: "pending", moderation: true } };
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    const editor = page.getByRole("textbox", { name: "Comments", exact: true });
    const submit = page.getByRole("button", { name: "Comment", exact: true });
    await editor.fill("Synthetic retry draft");
    await submit.click();
    await page.getByText("The submission could not be confirmed. Your draft is still here. You can retry.", { exact: true }).waitFor();
    assert.equal(await editor.inputValue(), "Synthetic retry draft");
    assert.equal(keys.length, 1);
    assert.equal(await page.locator("[data-comment-id]").count(), 1);
    await submit.click();
    await page.getByText("The comment was submitted for review and will be public after approval.", { exact: true }).waitFor();
    assert.equal(await editor.inputValue(), "");
    assert.deepEqual(keys, [keys[0], keys[0]]);
    await editor.fill("Synthetic new submission");
    await submit.click();
    await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
    assert.equal(keys.length, 3);
    assert.notEqual(keys[2], keys[0]);
  } finally { await browser.close(); }
});

for (const purpose of ["comment", "report"] as const) test(`switching accounts cancels the open ${purpose} attachment batch`, { timeout: 20_000 }, async () => {
  let actorId = "account01";
  const firstTicket = Promise.withResolvers<APIReply>();
  const ticketPath = purpose === "comment" ? "/api/v1/users/me/oss/uploads/presign" : "/api/v1/reports/evidence/uploads";
  const requested: string[] = [];
  const browser = await controlled(request => {
    if (request.path === "/api/v1/auth/me") return { data: { id: actorId, username: actorId, roleCodes: [], permissionRules: [{ code: "report.create", allow: true, priority: 100 }], permissionVersion: 1, rbacVersion: 1 } };
    if (request.path === "/api/v1/reports/reasons") return { data: { items: [{ code: "spam", i18nKey: "reports.reasons.spam", requiresCustomText: false }] } };
    if (request.path === ticketPath) {
      requested.push(JSON.parse(request.body).originalName);
      return firstTicket.promise;
    }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/discussions/post00001");
    const editor = page.getByRole("textbox", { name: "Comments", exact: true });
    await editor.waitFor();
    const names = ["first.txt", "second.txt"];
    if (purpose === "report") {
      // A native file selection can reach the newly opened dialog before a
      // second auth subscription has rendered. Select at its first open state.
      await page.evaluate(fileNames => {
        const observer = new MutationObserver(() => {
          const input = document.querySelector<HTMLInputElement>('dialog[open] input[type="file"]');
          if (!input) return;
          observer.disconnect();
          const transfer = new DataTransfer();
          for (const name of fileNames) transfer.items.add(new File(["synthetic " + name], name, { type: "text/plain" }));
          input.files = transfer.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
      }, names);
    }
    const [ticket] = await Promise.all([
      page.waitForRequest(req => req.method() === "POST" && new URL(req.url()).pathname === ticketPath),
      purpose === "report"
        ? page.getByRole("button", { name: "Report", exact: true }).first().click()
        : editor.locator("xpath=ancestor::form[1]").locator('input[type="file"]').setInputFiles(
          names.map(name => ({ name, mimeType: "text/plain", buffer: Buffer.from("synthetic " + name) })),
        ),
    ]);
    assert.equal(ticket.postDataJSON().originalName, names[0]);
    if (purpose === "comment") {
      const confirm = page.waitForEvent("dialog");
      page.once("dialog", dialog => dialog.dismiss());
      await page.locator("main a[href]").first().click();
      assert.equal((await confirm).type(), "confirm");
      assert.equal(new URL(page.url()).pathname, "/discussions/post00001");
    }
    if (purpose === "report") {
      const dialog = page.getByRole("dialog", { name: "Submit report", exact: true });
      await dialog.locator("fieldset:disabled").waitFor({ state: "attached" });
      const screenshot = process.env.MCMODS_REPORT_EVIDENCE_SCREENSHOT;
      if (screenshot) await dialog.screenshot({ path: screenshot });
    }
    const cancelled = page.waitForEvent("requestfailed", { predicate: req => req === ticket, timeout: 6000 });
    void cancelled.catch(() => {});
    actorId = "account02";
    const identity = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/auth/me");
    await page.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:attachment-change" })));
    assert.equal((await (await identity).json()).data.id, actorId);
    assert.equal((await cancelled).failure()?.errorText, "net::ERR_ABORTED");
    firstTicket.resolve({ data: { uploadRequired: false, file: { id: "fixture01", originalName: "first.txt", sizeBytes: 7 } } });
    await settle(page);
    await page.getByRole("button", { name: actorId, exact: true }).first().waitFor();
    if (purpose === "report") assert.equal(await page.getByRole("dialog").count(), 0);
    assert.deepEqual(requested, [names[0]]);
  } finally {
    firstTicket.resolve({ status: 503, error: "Fixture closed" });
    await browser.close();
  }
});

test("a concurrent pin reloads the deleted placeholder and only its owner's existing reaction can be withdrawn", { timeout: 30_000 }, async () => {
  const initial = { ...comment("comment01", "Before deletion"), canPin: true, reactions: { heart: 1, laugh: 1 }, userReactions: ["heart"] };
  let withdrawn = 0;
  const browser = await controlled(request => {
    const { path, method } = request;
    if (path === "/api/v1/auth/me") return { data: { id: "actor00001", username: "Reviewer", permissionVersion: 1, rbacVersion: 1, permissionRules: [{ code: "comment.react", allow: true, priority: 1 }], roleCodes: [] } };
    if (path === "/api/v1/comment-targets/community_post/post00001/comments") return { data: { ...comments(), items: [initial] } };
    if (path === "/api/v1/comments/comment01/pin" && method === "PUT") return { status: 409, code: "HTTP_409", error: "Comment changed" };
    if (path === "/api/v1/comments/comment01/thread") return { data: { focusId: initial.id, items: [{ ...initial, deleted: true, body: "", canPin: false, canReact: false, canReply: false, canReport: false }] } };
    if (path === "/api/v1/comments/comment01/reaction" && method === "DELETE") { withdrawn++; return { data: { active: false } }; }
    return postReads(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/discussions/post00001`);
    await openAction(page, "Pin");
    await page.getByText("This comment has been deleted.", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Pin", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: /😄 1/ }).isDisabled(), true);
    const heart = page.getByRole("button", { name: /❤️ 1/ });
    await heart.click();
    await heart.waitFor({ state: "hidden" });
    assert.equal(withdrawn, 1);
  } finally { await browser.close(); }
});

test("independent comment reactions finish out of order and copying a branch can recover from denial", async () => {
  const first=Promise.withResolvers<APIReply>(), started=Promise.withResolvers<void>();
  const writes:string[]=[];
  const browser=await controlled(request=>{
    if(request.path.endsWith("/comment01/reaction")){
      const {reaction}=JSON.parse(request.body);writes.push(reaction);
      if(reaction==="thumbs_up"){started.resolve();return first.promise;}
      return {data:{}};
    }
    if(request.path==="/api/v1/comment-targets/community_post/post00001/comments")return {data:comments([{...comment("comment01","Independent reactions"),reactions:{thumbs_up:1,heart:1}}])};
    return postReads(request);
  });
  try {
    const {page}=browser;
    await page.addInitScript(()=>{let copies=0;Object.defineProperty(navigator,"clipboard",{value:{writeText:async()=>{if(!copies++)throw Error("Clipboard denied");}}});});
    await page.goto(fixture.origin+"/discussions/post00001");
    await page.getByRole("button",{name:"👍 1",exact:true}).click();await started.promise;
    await page.getByRole("button",{name:"❤️ 1",exact:true}).click();
    await page.getByRole("button",{name:"❤️ 2",exact:true}).waitFor();
    first.resolve({data:{}});
    await page.getByRole("button",{name:"👍 2",exact:true}).waitFor();
    assert.equal(await page.getByRole("button",{name:"❤️ 2",exact:true}).count(),1);
    assert.deepEqual(writes,["thumbs_up","heart"]);
    await page.locator('[data-comment-id="comment01"] details summary').click();
    const share=page.getByRole("button",{name:"Share branch",exact:true});
    await share.click();
    await page.getByText("Copy failed. Please copy the text manually.",{exact:true}).waitFor();
    assert.equal(await page.getByText("Branch link copied.",{exact:true}).count(),0);
    await share.click();await page.getByText("Branch link copied.",{exact:true}).waitFor();
  } finally {first.resolve({data:{}});await browser.close();}
});
