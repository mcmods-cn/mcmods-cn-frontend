import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { ProductionBrowserFixture, type APIReply } from "./fixture.mts";
import { selectIncompleteTarget } from "./translation-fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());

async function panel(page: Page, id: string, group: string) {
  await page.goto(fixture.origin + "/admin");
  const tab = page.locator('[data-admin-panel="' + id + '"]');
  await page.locator('[data-admin-group="' + group + '"]').waitFor();
  if (!await tab.isVisible()) await page.locator('[data-admin-group="' + group + '"]').click();
  await tab.click();
}
const guest = { status: 401, error: "Guest" };

test("anonymous layout and failed, external and valid short links preserve navigation", async () => {
  const protectedReads: string[] = [];
  let result: APIReply = { status: 503, error: "Unavailable" };
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/auth/me") return guest;
    if (path.includes("layout")) { protectedReads.push(path); return { status: 403, error: "Forbidden" }; }
    if (path.startsWith("/api/v1/public-links/")) return result;
  });
  try {
    const { page } = browser;
    const arrange = "/mods/example/data/sections/section01/arrange";
    await page.goto(fixture.origin + arrange);
    const login = page.locator('section a[href*="/login?"]');
    await login.waitFor();
    assert.equal(new URL(await login.getAttribute("href") || "", fixture.origin).searchParams.get("next"), arrange);
    assert.deepEqual(protectedReads, []);
    const url = fixture.origin + "/shortid01";
    await page.goto(url);
    const home = page.locator('main a[href="/"]');
    await home.waitFor();
    result = { data: { target: "https://outside.example.invalid/path" } };
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await home.waitFor(); assert.equal(page.url(), url);
    result = { data: { target: "/login" } };
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.waitForURL(fixture.origin + "/login");
  } finally { await browser.close(); }
});

for (const failure of ["throw", "ignore"] as const) test("language selection survives cookie " + failure + " and denied storage", async () => {
  const browser = await fixture.page(({ path }) => path === "/api/v1/auth/me" ? guest : undefined);
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/login");
    await page.getByLabel("Account", { exact: true }).waitFor();
    await page.evaluate(mode => {
      const desc = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!;
      Object.defineProperty(document, "cookie", { configurable: true, get: desc.get, set: () => {
        if (mode === "throw") throw new DOMException("Blocked", "SecurityError");
      } });
      Object.defineProperty(Storage.prototype, "setItem", { configurable: true, value: () => { throw new Error("quota"); } });
    }, failure);
    await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
    await page.waitForFunction(() => document.documentElement.lang === "zh-CN");
    assert.equal(await page.locator("html").getAttribute("dir"), "ltr");
    await page.evaluate(() => Reflect.deleteProperty(document, "cookie"));
    const select = page.locator("header select:visible").first();
    await select.selectOption("en-US"); await select.selectOption("zh-CN");
    await page.reload();
    assert.equal(await page.locator("html").getAttribute("lang"), "zh-CN");
  } finally { await browser.close(); }
});

for (const level of [true, false]) for (const failedRead of ["primary","auxiliary"]) test((level ? "level" : "economy") + " configuration recovers from " + failedRead + " read failure before allowing a save", async () => {
  const path = level ? "/api/v1/admin/levels/config" : "/api/v1/admin/economy/config";
  const aux = level ? "/api/v1/admin/role-tracks" : "/api/v1/admin/economy/currencies";
  const pending = Promise.withResolvers<void>();
  let reads = 0;
  let cfg: Record<string, unknown> = level ? { roleTrackCode: "levels", levelThresholds: [5], version: 3 } :
    { checkin: { enabled: true, currency: "coin", amount: 3, minimumHours: 24 }, downloadRewards: [] };
  const writes: Record<string, unknown>[] = [];
  const browser = await fixture.page(async req => {
    if (req.path === path) {
      if (req.method === "GET" && failedRead === "primary") {
        if (++reads === 1) return {status:503,error:"Config read failed"};
        await pending.promise;
      }
      if (req.method === "PUT") { cfg = JSON.parse(req.body); writes.push(cfg); }
      return { data: cfg };
    }
    if (req.path === aux) {
      if (failedRead === "auxiliary") {
        if (++reads === 1) return {status:503,error:"Companion read failed"};
        await pending.promise;
      }
      return { data: level ? [{ code: "levels", name: "Levels", roles: ["old", "new"] }] : { items: [] } };
    }
  });
  try {
    const { page } = browser;
    await panel(page, level ? "level-config" : "economy-config", level ? "progression" : "economy");
    await page.getByRole("alert").filter({ hasText: /.+/ }).last().waitFor();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    assert.equal(await page.getByRole("button", { name: "Save", exact: true }).count(), 0);
    assert.equal(writes.length, 0); pending.resolve();
    const fields = page.getByRole("spinbutton");
    await fields.last().fill("31");
    const saved = page.waitForResponse(r => r.request().method() === "PUT" && new URL(r.url()).pathname === path);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    assert.equal((await saved).status(), 200);
    assert.equal(writes.length, 1);
    if (level) {
      assert.equal(writes[0].version, 3);
      assert.deepEqual(writes[0].levelThresholds, [5, 31]);
      await panel(page,"level-config","progression");
      await page.waitForFunction(()=>Array.from(document.querySelectorAll<HTMLInputElement>('input[type="number"]')).some(el=>el.value==="31"));
    }
  } finally { pending.resolve(); await browser.close(); }
});

test("creator claim cursor navigation, write lock and last-page fallback", async () => {
  const cursors: string[] = [];
  const gate = Promise.withResolvers<void>();
  let approved = false, patches = 0;
  const browser = await fixture.page(async ({ path, url, method }) => {
    if (path === "/api/v1/admin/creator-claims") {
      const cursor = url.searchParams.get("cursor") || ""; cursors.push(cursor);
      const ids = cursor ? (approved ? [] : ["Last"]) : ["First", "Other"];
      return { data: { items: ids.map(name => ({ id: name, name, username: "user", userId: "test", createdAt: "2026-01-01T00:00:00Z" })),
        nextCursor: cursor || approved ? "" : "second", hasMore: !cursor && !approved } };
    }
    if (method === "PATCH" && path.endsWith("/creator-claims/Last")) {
      patches++; await gate.promise; approved = true; return { data: {} };
    }
  });
  try {
    const { page } = browser;
    await panel(page, "creator-claims", "reviews");
    const next = page.getByRole("button", { name: "Next", exact: true }), prev = page.getByRole("button", { name: "Previous", exact: true });
    await next.click(); await page.getByRole("heading", { name: "Last", exact: true }).waitFor();
    await prev.click(); await page.getByRole("heading", { name: "First", exact: true }).waitFor();
    await next.click();
    await page.getByRole("heading", { name:"Last", exact:true }).waitFor();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    assert(await prev.isDisabled()); assert(await page.getByRole("button", { name: "Reject", exact: true }).isDisabled());
    assert(await page.getByRole("button", { name: "Refresh", exact: true }).last().isDisabled());
    gate.resolve();
    await page.getByRole("heading", { name: "First", exact: true }).waitFor();
    assert.equal(patches, 1); assert.deepEqual(cursors, ["", "second", "", "second", "second", ""]);
  } finally { gate.resolve(); await browser.close(); }
});

test("AI task list observes active tasks and distinguishes cancel, redelivery and explicitly billed retry", async () => {
  const writes: string[] = [];
  const uid = "ai_synthetic";
  let status = "queued", reads = 0, child: string | null = null;
  const browser = await fixture.page(({ path, method }) => {
    if (path === "/api/v1/admin/ai/tasks" && method === "GET") {
      if (++reads === 2) status = "running";
      return { data: [{ id: 12, task_uid: uid, status, possiblyCharged: true, retryOfTaskId: null, retriedByTaskId: child }] };
    }
    if (method === "POST" && path.startsWith("/api/v1/admin/ai/tasks/")) {
      writes.push(path);
      if (path.endsWith("/cancel")) { status = "failed"; return { data: { status, taskId: uid } }; }
      child = "ai_next"; return { status: 202, data: { status: "queued", taskId: child, retryOfTaskId: uid } };
    }
  });
  try {
    const { page } = browser;
    await panel(page, "ai-task-logs", "ai");
    await page.getByRole("cell", { name: "Running", exact: true }).waitFor();
    assert.deepEqual(writes, []);
    const cancel = page.getByRole("button", { name: "Cancel task", exact: true });
    page.once("dialog", d => d.dismiss()); await cancel.click(); assert.deepEqual(writes, []);
    page.once("dialog", d => d.accept()); await cancel.click();
    const retry = page.getByRole("button", { name: /new billable task/ });
    await retry.waitFor();
    page.once("dialog", d => { assert(d.message().includes(uid)); return d.accept(); }); await retry.click();
    await retry.waitFor({ state: "detached" });
    assert.deepEqual(writes, [uid + "/cancel", uid + "/retry"].map(s => "/api/v1/admin/ai/tasks/" + s));
    const terminalReads = reads;
    await page.clock.install(); await page.clock.fastForward(30000);
    assert.equal(reads, terminalReads);
  } finally { await browser.close(); }
});

for (const mode of ["getter", "write"] as const) test("catalog, client identity, language and theme survive storage " + mode + " failure", async () => {
  const ids: string[] = [];
  const browser = await fixture.page(({ path, method, headers }) => {
    if (path === "/api/v1/mods") return { data: { items: [], total: 300 } };
    if (path === "/api/v1/auth/login" && method === "POST") { ids.push(headers["x-client-id"]); return { status: 401, error: "Invalid account" }; }
    if (path === "/api/v1/auth/me") return guest;
  });
  try {
    const { page } = browser;
    await page.addInitScript(failure => {
      localStorage.setItem("mcmods-i18n-overrides", JSON.stringify({"en-US":{"common.toggleTheme":5,"catalogSort.fieldLabel":" "}}));
      const denied = () => { throw new DOMException("Denied", "SecurityError"); };
      if (failure === "getter") Object.defineProperty(window, "localStorage", { get: denied });
      else Object.defineProperty(Storage.prototype, "setItem", { value: denied });
    },mode);
    await page.goto(fixture.origin + "/mods?q=fixture&page=2");
    const sort = page.getByRole("combobox", { name: "Sort by", exact: true }).first();
    await sort.selectOption({ index: 1 });
    await page.waitForURL(url => url.searchParams.get("q") === "fixture" && !url.searchParams.has("page"));
    const group = page.locator("details:visible").filter({ has: page.locator("summary") }).first();
    const wasOpen = await group.getAttribute("open");
    await group.locator("summary").click();
    assert.notEqual(await group.getAttribute("open"), wasOpen);
    const theme = page.getByRole("button", { name: "Toggle theme", exact:true }).first();
    const dark = await page.locator("html").evaluate(el=>el.classList.contains("dark"));
    await theme.click();
    await page.waitForFunction(wasDark => document.documentElement.classList.contains("dark") !== wasDark, dark);
    await page.goto(fixture.origin + "/login");
    await page.getByLabel("Account", { exact: true }).fill("gap-fixture");
    await page.locator('form input[type="password"]').fill("synthetic-invalid");
    for (let index=0; index<2; index++) {
      const response=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/v1/auth/login");
      await page.locator("form button[type=submit]").click(); await response;
    }
    assert.equal(ids.length,2); assert(ids[0]); assert.equal(ids[0],ids[1]);
    await page.getByRole("combobox",{name:"Language",exact:true}).selectOption("zh-CN");
    await page.waitForFunction(()=>document.documentElement.lang==="zh-CN");
  } finally { await browser.close(); }
});

for (const [collection, api] of [["plugins", "content-projects/plugin"],["modpacks","modpacks"]]) test(collection + " detail can retry a 503 and render the recovered project", async () => {
  let reads = 0;
  const browser = await fixture.page(({ path }) => {
    if (path === "/api/v1/auth/me") return guest;
    if (path === "/api/v1/location") return { data:{isMainlandChina:false} };
    if (path === "/api/v1/stickers") return { data:{packs:[]} };
    if (path.includes("/sample01") && !path.includes("/comment-targets/")) return {status:404,error:"No supplementary project data"};
    if (path.includes("/comment-targets/")) return {data:{items:[],total:0,capabilities:{canCreate:false}}};
    if (path !== "/api/v1/" + api + "/sample") return;
    if (++reads === 1) return { status: 503, error: "Metadata unavailable" };
    return { data: { id:"sample01",siteId:"sample",projectType:"plugin",primaryName:"Recovered project",summary:"Recovered summary",defaultLocale:"en-US",localizations:[{locale:"en-US",name:"Recovered project",summary:"Recovered summary",bodyMarkdown:""}],bodyMarkdown:"",
      compatibilities:[],tags:[],searchKeywords:[],authors:[],license:"MIT",reviewStatus:"approved",minecraftVersions:[],loaders:[],categories:[],features:[],links:[],galleryImages:[],parentProjects:[],mods:[] } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/" + collection + "/sample");
    await page.getByRole("button", {name:"Retry",exact:true}).first().click();
    await page.getByRole("heading", {name:"Recovered project",exact:true}).waitFor();
    assert.equal(reads,2);
  } finally { await browser.close(); }
});

test("favorite items show a scoped retry and a confirmed empty page only after a successful read", async () => {
  let reads = 0;
  const held = Promise.withResolvers<void>();
  const browser = await fixture.page(async ({ path }) => {
    if (path === "/api/v1/users/me/favorite-collections") return { data:{items:[{id:"a",name:"Folder Alpha",isDefault:true},{id:"b",name:"Folder Beta"}],hasMore:false} };
    if (path.endsWith("/notification-settings")) return {data:{emailEnabled:false,projectUpdatesEnabled:true}};
    if (path.endsWith("/profile-settings")) return {data:{publicId:"test048u1",username:"Test",signature:"",publicCardStatSlots:[],cardStatisticOptions:[]}};
    if (path.endsWith("/overview")) return {data:{followers:0,following:0,blocked:0,aiBalance:{limitTokens:0,remainingTokens:0,usedTokens:0,reservedTokens:0}}};
    if (path.endsWith("/a/items")) return { data:{items:[{entityPublicId:"one",entityType:"mod",metadata:{primaryName:"Alpha item"}}],hasMore:false} };
    if (path.endsWith("/b/items")) { if (++reads===1) return {status:503,error:"Folder read failed"}; await held.promise; return {data:{items:[],hasMore:false}}; }
  });
  try {
    const { page }=browser;
    await page.goto(fixture.origin+"/user?section=favorites");
    await page.getByText("Alpha item",{exact:true}).waitFor();
    await page.locator("aside button").filter({hasText:"Folder Beta"}).first().click();
    await page.getByText("Failed to load favorites.",{exact:true}).waitFor();
    assert.equal(await page.getByText("Alpha item",{exact:true}).count(),0);
    const section=page.getByText("Failed to load favorites.",{exact:true}).locator("..");
    await section.getByRole("button",{name:"Retry",exact:true}).click();
    await page.getByText("Failed to load favorites.",{exact:true}).waitFor({state:"detached"});
    held.resolve();
    await page.getByText("This collection is empty.", {exact:true}).waitFor();
    assert.equal(reads,2);
  } finally {held.resolve();await browser.close();}
});

test("translation manager preserves missing entries on unusable AI output and accepts a corrected retry", async () => {
  let tasks=0;
  const browser=await fixture.page(({path,method})=>{
    if (path==="/api/v1/admin/ai/tasks" && method==="POST") { tasks++;return {data:{id:"task093",status:"queued"}}; }
    if (path==="/api/v1/admin/ai/tasks/task093") return {data:{id:"task093",status:"completed",result:{items:[{key:"apiErrors.invalidLanguageTag",text:tasks===1?"wrong {姓名}":"Suggestion in target language"}]}}};
  });
  try {
    const {page}=browser;
    await panel(page,"i18n","system");
    await selectIncompleteTarget(page, "fr-FR");
    await page.locator('input[name="translationSearch"]').fill("apiErrors.invalidLanguageTag");
    const button=page.getByRole("button",{name:"Complete with AI",exact:true});
    await button.click();
    await page.getByText(/No usable translation was returned/).waitFor();
    assert.equal(await page.getByText(/completed 0 translations/).count(),0);
    const close=page.getByRole("alertdialog").getByRole("button",{name:"Close",exact:true});
    if(await close.isVisible())await close.click();
    await button.click();
    await page.getByText(/AI completed 1 translations/).waitFor();
    assert.equal(await page.locator("tbody textarea").inputValue(),"Suggestion in target language");
  } finally {await browser.close();}
});

test("switching review queues ignores a late claims read and locks paginated editor decisions", async () => {
  const claims=Promise.withResolvers<APIReply>(), reading=Promise.withResolvers<void>(), writing=Promise.withResolvers<void>();
  const cursors:string[]=[];let patches=0;
  const browser=await fixture.page(async ({path,method,url})=>{
    if(path==="/api/v1/admin/creator-claims"){reading.resolve();return claims.promise;}
    if(path==="/api/v1/admin/project-editor-applications"){
      const cursor=url.searchParams.get("cursor")??"";cursors.push(cursor);
      const id=cursor?"second":"first";
      return {data:{items:[{id,username:id+" reviewer",proofMarkdown:id+" application",attachments:[],createdAt:"2026-01-01"}],nextCursor:cursor?"":"after",hasMore:!cursor}};
    }
    if(method==="PATCH" && path.endsWith("/project-editor-applications/second")){patches++;await writing.promise;return {data:{}};}
  });
  try {
    const {page}=browser;
    await page.addInitScript(()=>{const native=window.fetch.bind(window);window.fetch=(input,init)=>String(input).includes("/admin/creator-claims")?native(input,{...init,signal:undefined}):native(input,init);});
    await panel(page,"creator-claims","reviews");await reading.promise;
    await page.locator('[data-admin-panel="reviews-editor"]').click();
    await page.getByText("first application",{exact:true}).waitFor();
    const old=page.waitForResponse(r=>r.url().includes("/admin/creator-claims"));
    claims.resolve({data:{items:[{id:"old",name:"Stale claim"}],hasMore:false}});await (await old).finished();
    assert.equal(await page.getByText("Stale claim",{exact:true}).count(),0);
    await page.getByRole("button",{name:/Load more/}).click();
    await page.getByText("second application",{exact:true}).waitFor();
    const approve=page.getByRole("button",{name:"Approve",exact:true}).last();
    await approve.evaluate(btn=>{(btn as HTMLButtonElement).click();(btn as HTMLButtonElement).click();});
    assert(await page.getByRole("button",{name:"Reject",exact:true}).first().isDisabled());
    writing.resolve();
    await page.getByText("second application",{exact:true}).waitFor({state:"detached"});
    assert.equal(patches,1);assert.deepEqual(cursors,["","after"]);
    await page.getByText("first application",{exact:true}).waitFor();
  } finally {claims.resolve({data:{items:[]}});writing.resolve();await browser.close();}
});

test("layout login returns to the exact editor and permission and availability errors retry there", async () => {
  const url="/mods/workshop/data/sections/section01/arrange";
  const user={id:"viewer001",username:"Layout viewer",email:"layout@example.invalid",sessionMarker:"m".repeat(43),roleCodes:[],permissionRules:[],permissionVersion:1,rbacVersion:1};
  let loggedIn=false, reads=0;
  const browser=await fixture.page(({path})=>{
    if(path==="/api/v1/auth/me")return loggedIn?{data:user}:guest;
    if(path==="/api/v1/auth/login"){loggedIn=true;return {data:{user,sessionMarker:user.sessionMarker}};}
    if(path==="/api/v1/mods/workshop/content-sections/section01/layout"){
      if(++reads===1)return {status:403,error:"Permission denied for this section"};
      if(reads===2)return {status:503,error:"Layout temporarily unavailable"};
      return {data:{section:{publicId:"section01",versionPublicId:"version01",templateCode:"item",localizations:[{locale:"en-US",name:"Workshop"}]},categories:[],items:[],total:0,hasMore:false}};
    }
  });
  try {
    const {page}=browser;await page.goto(fixture.origin+url);
    await page.locator('section a[href*="/login?"]').click();
    await page.waitForURL(target => target.pathname === "/login");
    assert.equal(new URL(page.url()).searchParams.get("next"),url);assert.equal(reads,0);
    await page.getByLabel("Account",{exact:true}).fill("layout");
    await page.locator('form input[type="password"]').fill("synthetic-pass");
    await page.locator("form button[type=submit]").click();await page.waitForURL(fixture.origin+url);
    await page.getByText("Permission denied for this section",{exact:true}).waitFor();
    assert.equal(reads,1);
    await page.getByRole("button",{name:"Retry",exact:true}).click();
    await page.getByText("Layout temporarily unavailable",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Retry",exact:true}).click();
    await page.getByText(/Workshop · version01/).waitFor();assert.equal(reads,3);
  }finally{await browser.close();}
});

test("recipe template validation renders the required fields and separate canvas limits in both source languages", async () => {
  const browser=await fixture.page(({path})=>{
    if(path==="/api/v1/recipe-templates/template1")return {data:{publicId:"template1",recipeTypePublicId:"recipetype1",templateKey:"original",defaultLocale:"en-US",localizations:[{locale:"en-US",name:"Original",summary:"",contentMarkdown:"",provenance:"human",reviewStatus:"approved"}],canvas:{width:176,height:166,imageScale:1},slots:[]}};
  });
  try {
    const {page}=browser;
    const locales=[["en-US",(await import("../app/_locales/en-US.ts")).default],["zh-CN",(await import("../app/_locales/zh-CN.ts")).default]] as const;
    for(const [language,dict] of locales){
      await page.context().addCookies([{url:fixture.origin,name:"mcmods-ui-locale",value:language}]);
      await page.goto(fixture.origin+"/recipe-types?editor=template-edit&publicId=recipetype1&templatePublicId=template1");
      const text=dict.catalogEditor;
      await page.getByLabel(text.templateKey,{exact:true}).fill("");
      await page.getByLabel(text.localizedName,{exact:true}).fill("");
      await page.getByText(text.templateKey+": "+text.required,{exact:true}).waitFor();
      await page.getByText(text.localizedName+": "+text.required,{exact:true}).waitFor();
      const width=page.getByLabel(text.canvasWidth,{exact:true}),scale=page.getByLabel(text.imageScale,{exact:true});
      await width.fill("8193");await page.getByText(text.invalidCanvas,{exact:true}).waitFor();
      await width.fill("8192");await page.getByText(text.invalidCanvas,{exact:true}).waitFor({state:"detached"});
      await scale.fill("33");await page.getByText(text.invalidCanvas,{exact:true}).waitFor();
      await scale.fill("32");await page.getByText(text.invalidCanvas,{exact:true}).waitFor({state:"detached"});
    }
  }finally{await browser.close();}
});
