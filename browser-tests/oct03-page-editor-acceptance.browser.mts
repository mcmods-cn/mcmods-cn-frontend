import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture, type APIHandler, type APIReply } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => fixture.start());
after(async () => fixture.close());
const stamp = "2026-01-02T00:00:00Z";
const common: APIHandler = ({ path }) => {
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
  if (path === "/api/v1/markdown/config") return { data: {} };
  if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }], loaders: [] } };
  if (path === "/api/v1/users/me/drafts") return { data: { id: "synthetic-draft", updatedAt: stamp } };
};
const controlled = (handler: APIHandler) => fixture.page(async request => await handler(request) ?? common(request));
const actor = (id: string) => ({ id, username: id, roleCodes: [], permissionRules: [], permissionVersion: 1, rbacVersion: 1 });

test("Markdown playground renders editable inline and display formulas as native MathML without external font payloads", async () => {
  const browser = await controlled(({ path }) => {
    if (path === "/api/v1/auth/me") return { status: 401, error: "Guest workspace" };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/tools/playground`);
    const editor = page.locator('textarea[spellcheck="false"]');
    const preview = page.locator("article.markdown-preview");
    await editor.fill("Water $H_2O$\n\n$$\n\\frac{1}{2}\n$$");
    await preview.locator("math msub").waitFor();
    await preview.locator('math[display="block"] mfrac').waitFor();
    assert.deepEqual(await preview.locator("math annotation").allTextContents(), ["H_2O", "\\frac{1}{2}"]);
    const math = await preview.locator("math").evaluateAll(nodes => nodes.map(node => ({
      namespace: node.namespaceURI, width: node.getBoundingClientRect().width, height: node.getBoundingClientRect().height,
    })));
    assert.equal(math.length, 2);
    assert(math.every(box => box.namespace === "http://www.w3.org/1998/Math/MathML" && box.width > 0 && box.height > 0));
    const fraction = preview.locator("mfrac");
    assert(await fraction.evaluate(node => node.children[0].getBoundingClientRect().bottom <= node.children[1].getBoundingClientRect().top));
    assert.equal(await page.evaluate(() => performance.getEntriesByType("resource").filter(entry => /KaTeX.*woff/i.test(entry.name)).length), 0);
    await editor.fill("$x_{1$");
    await preview.locator(".katex-error").waitFor();
    await editor.fill("Corrected $x^2$");
    await preview.locator("math msup").waitFor();
    assert.equal(await preview.locator(".katex-error").count(), 0);
  } finally { await browser.close(); }
});


// Browser components are shipped production code. All backend writes, revision
// conflicts and vendor messages are explicit synthetic transport fixtures.
test("BUG151 playground read failure disables writes and CAS conflict requires an explicit version choice", { timeout: 30_000 }, async () => {
  let readFails = true;
  const writes: Array<Record<string, unknown>> = [];
  const browser = await controlled(({ path, method, body }) => {
    if (path !== "/api/v1/users/me/markdown-playground") return;
    if (method === "GET") return readFails ? { status: 503, error: "Controlled draft read failure" } : { data: { content: "Original server content", revision: 7, updatedAt: stamp } };
    const payload = JSON.parse(body); writes.push(payload);
    if (writes.length === 1) return { status: 409, code: "MARKDOWN_DRAFT_CONFLICT", error: "Synthetic concurrent revision", details: { content: "Another tab server content", revision: 8, clientSequence: payload.clientSequence, updatedAt: stamp } };
    return { data: { revision: 9, clientSequence: payload.clientSequence, updatedAt: stamp } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/tools/playground`);
    await page.getByRole("button", { name: "Retry loading draft", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
    assert.equal(await page.locator('textarea[spellcheck="false"]').isDisabled(), true);
    assert.equal(writes.length, 0);
    readFails = false;
    await page.getByRole("button", { name: "Retry loading draft", exact: true }).click();
    const editor = page.locator('textarea[spellcheck="false"]');
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('textarea[spellcheck="false"]')?.value === "Original server content");
    await editor.fill("Local unsaved revision");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Keep my version", exact: true }).waitFor();
    assert.equal(await editor.inputValue(), "Local unsaved revision");
    assert.equal(await page.getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
    assert.equal(writes[0].baseRevision, 7);
    await page.getByRole("button", { name: "Keep my version", exact: true }).click();
    await page.getByText("Saved.", { exact: true }).waitFor();
    assert.equal(writes.length, 2);
    assert.equal(writes[1].baseRevision, 8);
    assert.equal(writes[1].content, "Local unsaved revision");
    assert.equal(writes[1].saveSessionId, writes[0].saveSessionId);
    assert.equal(writes[1].clientSequence, Number(writes[0].clientSequence) + 1);
    assert.equal(await editor.inputValue(), "Local unsaved revision");
  } finally { await browser.close(); }
});

test("Markdown line formatting keeps text outside partial selections and handles a leading blank line", { timeout: 30_000 }, async () => {
  const browser = await controlled(({ path }) => {
    if (path === "/api/v1/auth/me") return { status: 401, error: "Guest editor" };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/tools/playground");
    const editor = page.locator('textarea[spellcheck="false"]');
    const select = async (value: string, start: number, end: number) => {
      await editor.fill(value);
      await editor.evaluate((input: HTMLTextAreaElement, [first, last]) => input.setSelectionRange(first, last), [start, end]);
    };
    const body = "alpha beta gamma\ndelta epsilon\ntrailing";
    await select(body, 6, 10);
    await page.getByRole("button", { name: "Bulleted list", exact: true }).click();
    assert.equal(await editor.inputValue(), "- alpha beta gamma\ndelta epsilon\ntrailing");
    await select(body, 6, body.indexOf("trailing"));
    const time = new Date("2026-11-24T12:00:00Z");
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 500));
    const numbered = page.getByRole("button", { name: "Numbered list", exact: true });
    await numbered.focus();
    await page.keyboard.press("Enter");
    assert.equal(await editor.inputValue(), "1. alpha beta gamma\n2. delta epsilon\ntrailing");
    await editor.focus();
    await page.keyboard.press("ControlOrMeta+a");
    const selection = () => editor.evaluate((input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd]);
    const all = [0, (await editor.inputValue()).length];
    assert.deepEqual(await selection(), all);
    await page.clock.runFor(32);
    assert.deepEqual(await selection(), all, "the next frame must preserve the newer keyboard selection");
    await page.keyboard.insertText("\nsecond line");
    assert.equal(await editor.inputValue(), "\nsecond line");
    await editor.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(0, 0));
    await page.getByRole("combobox", { name: "Heading", exact: true }).selectOption("2");
    assert.match(await editor.inputValue(), /^## [^\n]+\nsecond line$/);
  } finally { await browser.close(); }
});

test("a draft sends only the selected diagram to the preview provider after a user action", { timeout: 30_000 }, async () => {
  const first = '<mxfile><diagram name="First"></diagram></mxfile>';
  const second = '<mxfile><diagram name="Revised"></diagram></mxfile>';
  const fence = (xml: string) => ["```drawio", xml, "```"].join("\n");
  let providerRequests = 0;
  const browser = await controlled(({ path, url, method, body }) => {
    if (path === "/api/v1/users/me/markdown-playground") {
      return { data: method === "GET" ? { content: fence(first), revision: 1, updatedAt: stamp } :
        { revision: 2, clientSequence: JSON.parse(body).clientSequence, updatedAt: stamp } };
    }
    if (url.origin === "https://embed.diagrams.net") {
      providerRequests++;
      const html = `<!doctype html><script>
        addEventListener('message', event => {
          if (event.source !== parent) return;
          const message = JSON.parse(event.data);
          if (message.action === 'export') document.documentElement.dataset.diagram = message.xml;
        });
        parent.postMessage(JSON.stringify({event:'init'}), ${JSON.stringify(fixture.origin)});
      </script>`;
      return { contentType: "text/html", bytes: Buffer.from(html) };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/tools/playground`);
    const figure = page.locator("figure.drawio-preview");
    const frame = figure.locator("iframe");
    const preview = figure.getByRole("button", { name: "Send this diagram to diagrams.net for a preview" });
    await figure.waitFor();
    assert.equal(await frame.count(), 0, "merely opening the draft mounted the provider");
    assert.equal(providerRequests, 0);
    await preview.click();
    const received = figure.frameLocator("iframe").locator("html[data-diagram]");
    await received.waitFor({ state: "attached" });
    assert.equal(await received.getAttribute("data-diagram"), first);
    assert.equal(providerRequests, 1);

    await page.getByRole("button", { name: "Fullscreen editor" }).click();
    await page.getByRole("button", { name: "Exit fullscreen" }).waitFor();
    const editor = page.locator('textarea[spellcheck="false"]');
    await editor.fill(fence(first) + "\n\nUnrelated paragraph");
    await page.getByText("Unrelated paragraph", { exact: true }).waitFor();
    assert.equal(await received.getAttribute("data-diagram"), first);
    assert.equal(providerRequests, 1, "unchanged code retains the same authorized iframe");

    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Fullscreen editor" }).and(page.locator(":focus")).waitFor();
    assert.equal(await received.getAttribute("data-diagram"), first);
    assert.equal(providerRequests, 1, "leaving fullscreen must keep the same authorized iframe");

    await editor.fill(fence(second));
    await preview.waitFor();
    assert.equal(await frame.count(), 0, "permission for the old diagram survived an edit");
    assert.equal(providerRequests, 1);
    await preview.click();
    await received.waitFor({ state: "attached" });
    assert.equal(await received.getAttribute("data-diagram"), second);
    assert.equal(providerRequests, 2);
  } finally { await browser.close(); }
});

test("FP021 FP059 draw.io accepts only the current iframe and maps the actual UI locale", { timeout: 30_000 }, async () => {
  const browser = await controlled(({ path, url }) => {
    if (url.origin === "https://embed.diagrams.net") return { contentType: "text/html", bytes: Buffer.from("<!doctype html><title>Controlled diagram vendor</title>") };
    if (path === "/api/v1/users/me/markdown-playground") return { data: { content: "Original diagram document", revision: 1, updatedAt: stamp } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/tools/playground`);
    const editor = page.locator('textarea[spellcheck="false"]');
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('textarea[spellcheck="false"]')?.value === "Original diagram document");
    await page.getByRole("button", { name: "More tools" }).click();
    await page.getByRole("button", { name: "Edit / insert draw.io diagram", exact: true }).click();
    const frame = page.locator('iframe[title="draw.io visual editor"]');
    assert.equal(await frame.count(), 0);
    await page.getByRole("dialog").getByRole("button", { name: "Send diagram and open editor" }).click();
    await frame.waitFor();
    assert.equal(new URL((await frame.getAttribute("src"))!).searchParams.get("lang"), "en");
    await page.evaluate(() => window.dispatchEvent(new MessageEvent("message", { origin: "https://embed.diagrams.net", source: window, data: JSON.stringify({ event: "save", xml: "Wrong window must not insert", exit: true }) })));
    assert.equal(await editor.inputValue(), "Original diagram document");
    assert.equal(await frame.count(), 1);
    await page.evaluate(() => window.dispatchEvent(new MessageEvent("message", { origin: "https://evil.example.invalid", source: document.querySelector("iframe")!.contentWindow, data: JSON.stringify({ event: "save", xml: "Wrong origin must not insert", exit: true }) })));
    assert.equal(await editor.inputValue(), "Original diagram document");
    const xml = '<mxfile><diagram><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>';
    await page.evaluate(xml => window.dispatchEvent(new MessageEvent("message", { origin: "https://embed.diagrams.net", source: document.querySelector("iframe")!.contentWindow, data: JSON.stringify({ event: "save", xml, exit: true }) })), xml);
    await frame.waitFor({ state: "detached" });
    assert.match(await editor.inputValue(), /```drawio/);
    assert((await editor.inputValue()).includes(xml));
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("ja-JP");
    await page.waitForFunction(() => document.documentElement.lang === "ja-JP");
    await page.getByRole("button", { name: "draw.io の図を編集・挿入", exact: true }).click();
    const localizedFrame = page.locator('iframe[title="draw.io ビジュアルエディター"]');
    assert.equal(await frame.count(), 0);
    assert.equal(await localizedFrame.count(), 0);
    await page.getByRole("dialog").getByRole("button", { name: "同意してエディターを開く", exact: true }).click();
    await localizedFrame.waitFor();
    assert.equal(new URL((await localizedFrame.getAttribute("src"))!).searchParams.get("lang"), "ja");
  } finally { await browser.close(); }
});

test("FP006 FP032 creator failed reads and account changes never expose a writable private snapshot", { timeout: 30_000 }, async () => {
  let account = "creator-a";
  let readFails = true;
  let reads = 0;
  const lateRead = Promise.withResolvers<APIReply>();
  const readStarted = Promise.withResolvers<void>();
  const write = Promise.withResolvers<APIReply>();
  const writeStarted = Promise.withResolvers<void>();
  const writes: Array<Record<string, unknown>> = [];
  const creator = { creator: { publicId: "author0001", kind: "author", name: "Author A", avatarUrl: "" }, defaultLocale: "en-US", localizations: [{ locale: "en-US", name: "Author A", contentMarkdown: "Private author description" }], links: [], canEditProfile: true, members: [] };
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/auth/me") return { data: actor(account) };
    if (path === "/api/v1/review-locks/creator/author0001") return { data: { locked: false, subscribed: false, canSubscribe: false } };
    if (path === "/api/v1/creators/author0001") {
      if (method === "PUT") { writes.push(JSON.parse(body)); writeStarted.resolve(); return write.promise; }
      reads++;
      if (account === "creator-b") { readStarted.resolve(); return lateRead.promise; }
      return readFails ? { status: 503, error: "Controlled creator read failure" } : { data: creator };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/authors/author0001/edit`);
    await page.getByRole("heading", { name: "Controlled creator read failure", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Save", exact: true }).count(), 0);
    readFails = false;
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    await name.fill("Unsaved creator name");
    const readCount = reads;
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    assert.equal(await page.getByRole("textbox", { name: "名称", exact: true }).inputValue(), "Unsaved creator name");
    assert.equal(reads, readCount);
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await writeStarted.promise;
    assert.equal(await page.getByRole("textbox", { name: "名称", exact: true }).isDisabled(), true);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].name, "Unsaved creator name");
    write.resolve({ status: 503, error: "Controlled creator write failure" });
    await page.getByRole("alertdialog").filter({ hasText: "Controlled creator write failure" }).waitFor();
    await page.keyboard.press("Escape");
    account = "creator-b";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:creator-b" })));
    await readStarted.promise;
    assert.equal(await page.getByRole("textbox", { name: "名称", exact: true }).count(), 0);
    lateRead.resolve({ status: 403, error: "Controlled creator actor denied" });
    await page.getByRole("heading", { name: "Controlled creator actor denied", exact: true }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "名称", exact: true }).count(), 0);
  } finally { lateRead.resolve({ status: 403, error: "Controlled creator actor denied" }); write.resolve({ data: {} }); await browser.close(); }
});

test("FP014 PERF054 bounded history cursor traversal keeps the current page while loading and isolates a new actor", { timeout: 30_000 }, async () => {
  let account = "history-a";
  const oldPage = Promise.withResolvers<APIReply>();
  const oldStarted = Promise.withResolvers<void>();
  const cursors: string[] = [];
  const row = (id: string, reason: string) => ({ id, version: 1, status: "approved", origin: "manual", source: "", submittedByName: "Synthetic editor", createdAt: stamp, current: true, reason });
  const browser = await controlled(({ path, url }) => {
    if (path === "/api/v1/auth/me") return { data: actor(account) };
    if (path === "/api/v1/content-projects/plugin/fixture-plugin/history") {
      assert.equal(url.searchParams.get("limit"), "50");
      assert.equal(url.searchParams.has("offset"), false);
      const cursor = url.searchParams.get("cursor") || ""; cursors.push(`${account}:${cursor}`);
      if (account === "history-b") return { data: { items: [row("b1", "New actor first page")], limit: 50, hasMore: false, nextCursor: "" } };
      if (cursor) { oldStarted.resolve(); return oldPage.promise; }
      return { data: { items: [row("a1", "Actor A first page")], limit: 50, hasMore: true, nextCursor: "opaque-next" } };
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/plugins/fixture-plugin/history`);
    await page.getByText("Actor A first page", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await oldStarted.promise;
    assert.equal(await page.getByText("Actor A first page", { exact: true }).count(), 1);
    assert.equal(await page.getByText("No edit history yet.", { exact: true }).count(), 0, "loading a new cursor must not announce an empty history");
    account = "history-b";
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:history-b" })));
    await page.getByText("New actor first page", { exact: true }).waitFor();
    assert.equal(await page.getByText("Actor A first page", { exact: true }).count(), 0);
    oldPage.resolve({ data: { items: [row("late-a", "Late private history A")], limit: 50, hasMore: false, nextCursor: "" } });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.getByText("Late private history A", { exact: true }).count(), 0);
    assert.equal(await page.getByText("New actor first page", { exact: true }).count(), 1);
    assert(cursors.includes("history-a:opaque-next"));
    assert(cursors.includes("history-b:"));
    assert.equal(cursors.includes("history-b:opaque-next"), false);
  } finally { oldPage.resolve({ data: { items: [], hasMore: false, nextCursor: "", limit: 50 } }); await browser.close(); }
});

test("FP034 permission comparison retains the chosen subjects across UI languages and clears old results", { timeout: 30_000 }, async () => {
  const delayed = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  let hold = false;
  const posts: Array<Record<string, {kind:string;code:string}>> = [];
  const browser = await controlled(({ path, body }) => {
    if (path === "/api/v1/permissions/compare/options") return { data: [{ kind: "me", code: "me", name: "Me" }, { kind: "role", code: "alpha", name: "Alpha role" }, { kind: "role", code: "beta", name: "Beta role" }] };
    if (path === "/api/v1/permissions/compare") {
      const request = JSON.parse(body); posts.push(request);
      const reply = { data: { left: { ...request.left, name: "Left", groups: [], permissions: [] }, right: { ...request.right, name: request.right.code, groups: [], permissions: [] }, rows: [{ code: "synthetic.permission", name: "Synthetic permission", description: "", left: { code: "synthetic.permission", allow: true, priority: 1, source: "Me" } }] } };
      if (hold) { started.resolve(); return delayed.promise; }
      return reply;
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/permissions/compare`);
    await page.getByText("Synthetic permission", { exact: true }).waitFor();
    await page.getByRole("combobox", { name: "Right side", exact: true }).selectOption("role:beta");
    await page.waitForFunction(() => document.querySelector("table")?.textContent?.includes("beta"));
    const right = page.getByRole("combobox", { name: "Right side", exact: true });
    const left = page.getByRole("combobox", { name: "Left side", exact: true });
    await right.selectOption("");
    assert.equal(await page.locator("table").count(), 0);
    await right.selectOption("role:beta");
    await page.getByText("Synthetic permission", { exact: true }).waitFor();
    await left.selectOption("");
    assert.equal(await page.locator("table").count(), 0);
    await left.selectOption("me:me");
    await page.getByText("Synthetic permission", { exact: true }).waitFor();
    hold = true;
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await started.promise;
    assert.equal(await page.getByRole("combobox", { name: "右侧对象", exact: true }).inputValue(), "role:beta");
    assert.equal(await page.locator("table").count(), 0, "a pending comparison must not display a result in the old display scope");
    delayed.resolve({ status: 503, error: "Controlled comparison failure" });
    await page.getByRole("alert").filter({ hasText: "Controlled comparison failure" }).waitFor();
    assert.equal(await page.locator("table").count(), 0);
    assert.equal(posts.at(-1)?.right.code, "beta");
  } finally { delayed.resolve({ data: { left: {}, right: {}, rows: [] } }); await browser.close(); }
});

test("unsupported Markdown extensions preserve spelling and code boundaries in the rendered preview", async () => {
  const browser = await controlled(({ path }) => path === "/api/v1/auth/me" ? { status: 401 } : undefined);
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/tools/playground");
    const tokens = ["[video:unsupported]", "[vEdIo:bad]", "[gEoGeBrA:!]", "[video:incomplete"];
    const preview = page.locator("article.markdown-preview");
    await page.locator('textarea[spellcheck="false"]').fill(tokens.join("\n\n") + "\n\n`[VIDEO:code]`");
    for (const token of tokens) {
      await preview.getByText(token, { exact: true }).waitFor().catch(async error => { throw new Error(await preview.innerText(), {cause:error}); });
    }
    assert.equal(await preview.locator("code").innerText(), "[VIDEO:code]");
    assert.equal(await preview.locator("iframe").count(), 0);
  } finally { await browser.close(); }
});

test("manual playground save coalesces a pending autosave and retries a failed snapshot only on request", async () => {
  const held = Promise.withResolvers<void>(), started = Promise.withResolvers<void>();
  const writes: string[] = [];
  const browser = await controlled(async ({ path, method, body }) => {
    if (path !== "/api/v1/users/me/markdown-playground") return;
    if (method === "GET") return { data: { content: "Existing custom draft", revision: 9, updatedAt: stamp } };
    const dto = JSON.parse(body); writes.push(dto.content);
    if (writes.length === 1) { started.resolve(); await held.promise; return { status: 503, error: "Temporary save failure" }; }
    return { data: { revision: 10, clientSequence: dto.clientSequence, updatedAt: stamp } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/tools/playground");
    const editor = page.locator('textarea[spellcheck="false"]');
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('textarea[spellcheck="false"]')?.value === "Existing custom draft");
    await page.clock.install();
    await editor.fill("Snapshot one");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await save.click(); await started.promise;
    await page.clock.fastForward(6000);
    assert.deepEqual(writes, ["Snapshot one"]);
    held.resolve();
    await page.getByText("Temporary save failure", { exact: true }).waitFor();
    const language = page.locator("header select:visible").first();
    await language.selectOption("zh-CN");
    await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    await page.clock.fastForward(12000);
    await language.selectOption("en-US");
    await page.waitForFunction(() => document.documentElement.lang === "en-US");
    assert.equal(writes.length, 1);
    await save.click();
    await page.getByText("Saved.", { exact: true }).waitFor();
    assert.deepEqual(writes, ["Snapshot one","Snapshot one"]);
    await editor.fill("Next snapshot");
    const next = page.waitForResponse(r => r.request().method() === "PUT" && r.url().includes("/markdown-playground"));
    await page.clock.fastForward(2000); await next;
    assert.deepEqual(writes, ["Snapshot one","Snapshot one","Next snapshot"]);
  } finally { held.resolve(); await browser.close(); }
});
