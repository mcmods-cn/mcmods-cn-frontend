import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import { expect } from "playwright/test";
import { ProductionBrowserFixture, type APIHandler, type APIReply } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(async () => fixture.start());
after(async () => fixture.close());
const stamp = "2026-01-02T00:00:00Z";
const common: APIHandler = ({ path }) => {
  if (path === "/api/v1/location") return { data: { isMainlandChina: false } };
  if (path === "/api/v1/stickers") return { data: { packs: [] } };
  if (path === "/api/v1/markdown/config") return { data: {} };
  if (path === "/api/v1/minecraft/versions") return { data: { versions: [{ code: "1.21", type: "release" }, { code: "1.20.1", type: "release" }], loaders: [{ code: "fabric", versions: ["1.21"] }, { code: "forge", versions: ["1.20.1"] }] } };
  if (path === "/api/v1/users/me/drafts") return { data: { id: "synthetic-draft", updatedAt: stamp } };
};
const controlled = (handler: APIHandler) => fixture.page(async request => await handler(request) ?? common(request));
const actor = (id:string) => ({id, username:id, roleCodes:[],permissionRules:[],permissionVersion:1,rbacVersion:1});
const version = { publicId: "version01", label: "Fixture version", minecraftVersions: ["1.21"], loaders: ["fabric"], modVersion: "1", status: "active" };
const baseWorkspace: APIHandler = ({path}) => {
  if (path === "/api/v1/mods/fixture-mod/editor") return {data:{uniqueId:"fixturemod",siteId:"fixture-mod",primaryName:"Fixture mod",compatibilities:[]}};
  if (path === "/api/v1/mods/fixture-mod/content-versions") return {data:{items:[version]}};
  if (path === "/api/v1/mods/fixture-mod/content-templates" || path === "/api/v1/mods/fixture-mod/content-sections") return {data:{items:[]}};
  if (path === "/api/v1/mods/fixture-mod/export-imports/active") return {data:{job:null}};
};
const job = (status:string) => ({ id: "private-job", modSiteId:"fixture-mod", packageId:"package-one",targetVersionPublicId:"version01",overwriteExistingImportData:false,status,progress:status==="ready"?100:10,currentStage:status,errorCode:"",errorDetail:{},deduplicated:false,reviewRequired:false,configuredModids:[],detectedModids:[],primaryDetectedModid:"",modidConfirmationRequired:false,createdAt:stamp,updatedAt:stamp });
// Native browser storage, native PNG/canvas, and shipped React components.
// API jobs, upload tickets, conflicts and permissions are controlled fixtures.
for (const section of ["changelogs", "blackroom"] as const) {
  test(`public ${section} retries the exact failed cursor and retains the displayed page`, async () => {
    const reads: string[] = [];
    const browser = await controlled(({ path, url }) => {
      if (path !== `/api/v1/site-affairs/${section}`) return;
      const cursor = url.searchParams.get("cursor") || "";
      const locale = url.searchParams.get("locale") || "";
      reads.push(cursor);
      if (reads.length === 2) return { status: 503, error: "Next public page unavailable" };
      const title = `${cursor ? "Second" : "First"} public result ${locale}`.trim();
      const item = section === "changelogs"
        ? { id: "entry", changeDate: stamp, locale, title, bodyMarkdown: "Published" }
        : { id: "record", userId: "user", username: title, customReason: "Published record", reasonCode: "", status: "released", startsAt: stamp };
      return { data: { items: [item], limit: 30, hasMore: !cursor, nextCursor: cursor ? "" : "opaque /+cursor" } };
    });
    try {
      const { page } = browser;
      await page.goto(`${fixture.origin}/site-affairs/${section}`);
      const first = page.getByRole("heading", { name: /^First public result/ });
      const next = page.getByRole("button", { name: "Next", exact: true });
      const previous = page.getByRole("button", { name: "Previous", exact: true });
      await first.waitFor();
      await next.click();
      await page.getByText("Unable to load. Please try again.", { exact: true }).waitFor();
      assert.equal(await first.isVisible(), true);
      assert.equal(await previous.isDisabled(), true);
      await page.getByRole("button", { name: "Retry", exact: true }).click();
      await page.getByRole("heading", { name: /^Second public result/ }).waitFor();
      assert.equal(await next.isDisabled(), true);
      await previous.click();
      await first.waitFor();
      assert.deepEqual(reads, ["", "opaque /+cursor", "opaque /+cursor", ""]);
      if (section === "changelogs") {
        await next.click();
        await page.getByRole("heading", { name: "Second public result en-US" }).waitFor();
        await page.getByRole("combobox", { name: "Language", exact: true }).selectOption("zh-CN");
        await page.getByRole("heading", { name: "First public result zh-CN" }).waitFor();
        assert.equal(reads.at(-1), "");
      }
    } finally { await browser.close(); }
  });
}

test("the mod content workspace reuses its original editor read when loading compatible versions", async () => {
  let editorReads = 0;
  const browser = await controlled(request => {
    if (request.path === "/api/v1/mods/fixture-mod/editor") editorReads++;
    return baseWorkspace(request);
  });
  try {
    await browser.page.goto(fixture.origin + "/mods/fixture-mod/data/edit?version=version01");
    await browser.page.getByRole("heading", { name: "Fixture version", exact: true }).waitFor();
    assert.equal(editorReads, 1);
  } finally { await browser.close(); }
});

test("changing the catalog importer account cancels the old ticket before any import submission", { timeout: 30_000 }, async () => {
  let actorId = "editor001";
  const ticket = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  const root = "/api/v1/mods/fixture-mod/catalog-imports";
  let submissions = 0;
  const browser = await controlled(request => {
    if (request.path === "/api/v1/auth/me") return { data: actor(actorId) };
    if (request.path === root + "/uploads/presign") { started.resolve(); return ticket.promise; }
    if (request.path === root && request.method === "POST") {
      submissions++;
      return { status: 409, error: "The old import should have stopped" };
    }
    return baseWorkspace(request);
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/mods/fixture-mod/data/edit?version=version01&import=letmeseesee");
    const picker = page.locator('label[aria-disabled="false"]').filter({
      has: page.getByText("Drop LetMeSeeSee (YourCode) export files here, or click to choose", { exact: true }),
    });
    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser", { timeout: 8000 }),
      picker.click({ timeout: 8000 }),
    ]);
    await chooser.setFiles({ name: "catalog.json", mimeType: "application/json", buffer: Buffer.from('[{"id":"fixture:icon"}]') });
    const wait = new AbortController();
    try {
      const ticketStarted = await Promise.race([started.promise.then(() => true), delay(8000, false, { signal: wait.signal })]);
      assert.ok(ticketStarted, "the selected importer did not request a ticket");
    } finally { wait.abort(); }
    const aborted = page.waitForEvent("requestfailed", { predicate: request => new URL(request.url()).pathname === root + "/uploads/presign", timeout: 8000 });
    void aborted.catch(() => {});
    actorId = "editor002";
    const identity = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/auth/me", { timeout: 8000 });
    void identity.catch(() => {});
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:synthetic-catalog-editor" })));
    assert.equal((await (await identity).json()).data.username, actorId);
    assert.equal((await aborted).failure()?.errorText, "net::ERR_ABORTED");
    ticket.resolve({ data: { uploadRequired: false, file: { id: "catalogfile" } } });
    await page.getByRole("heading", { name: "Fixture version", exact: true }).waitFor();
    assert.equal(submissions, 0);
  } finally { ticket.resolve({ status: 503, error: "Test ended" }); await browser.close(); }
});

test("FP005 BUG062 empty-project fallback exposes only each loader's verified versions and localized picker actions", {timeout:30_000}, async()=>{
  const writes:Array<Record<string,unknown>>=[];
  const browser=await controlled(request=>{
    if(request.path==="/api/v1/minecraft/versions")return {data:{versions:[{code:"1.21",type:"release"},{code:"1.20.1",type:"release"},{code:"24w01a",type:"snapshot"},{code:"24w02a",type:"snapshot"}],loaders:[{code:"fabric",versions:["1.21","24w01a","24w02a"]},{code:"forge",versions:["1.20.1"]}]}};
    if(request.path==="/api/v1/mods/fixture-mod/content-versions") {
      if(request.method==="POST") {writes.push(JSON.parse(request.body));return {status:503,error:"Controlled version write failure"};}
      return {data:{items:[]}};
    }
    return baseWorkspace(request);
  });
  try {
    const {page}=browser;
    await page.goto(`${fixture.origin}/mods/fixture-mod/data/edit?new=1`);
    await page.getByRole("button",{name:"fabric",exact:true}).click();
    await page.getByTitle("Select Minecraft versions",{exact:true}).click();
    const dialog=page.getByRole("dialog");
    await dialog.getByRole("button",{name:/^1\.21 Release$/}).click();
    assert.equal(await dialog.getByRole("button",{name:/^1\.20\.1 /}).count(),0,"forge-only version must not become selectable for fabric");
    await dialog.getByRole("button",{name:"Confirm",exact:true}).click();
    assert.equal(await page.getByRole("button",{name:"forge",exact:true}).isDisabled(),true);
    await page.getByRole("button",{name:"Add version",exact:true}).click();
    await page.getByText("Controlled version write failure",{exact:true}).waitFor();
    assert.deepEqual(writes[0].minecraftVersions,["1.21"]);assert.deepEqual(writes[0].loaders,["fabric"]);
    await page.getByRole("combobox",{name:"Language",exact:true}).selectOption("zh-CN");
    await page.waitForFunction(()=>document.documentElement.lang==="zh-CN");
    await page.locator('button[title]').filter({hasText:"1.21"}).click();
    const localized=page.getByRole("dialog");
    assert.equal(await localized.getByRole("button",{name:"确定",exact:true}).count(),1);
    assert.equal((await localized.innerText()).includes("minecraftVersionPicker."),false);
    await localized.getByRole("button",{name:/^1\.21 正式版$/}).click();
    await localized.getByRole("button",{name:/显示快照|Show snapshots/}).click();
    await localized.getByRole("checkbox",{name:"整组 2 项"}).check();
    await localized.getByRole("button",{name:"确定",exact:true}).click();
    assert.equal(await page.locator('button[aria-haspopup="dialog"][title*="2024"]').getAttribute("title"),"2024 年快照");
  } finally {await browser.close();}
});

test("FP053 catalog editors reject unread snapshots and preserve per-content-language edits after retry", {timeout:40_000},async()=>{
  for (const kind of ["tag","recipe_type"] as const) {
    let failed=true,reads=0;
    const path=kind==="tag"?"/api/v1/tags/target001":"/api/v1/recipe-types/target001";
    const writes:Array<Record<string,unknown>>=[];
    const browser=await controlled(({path:requestPath,method,body})=>{
      if(requestPath===path+"/edit")return {data:{memberResourcePublicIds:[],membersBaseline:"baseline01"}};
      if(requestPath!==path)return;
      if(method==="PUT"){writes.push(JSON.parse(body));return {status:503,error:"Controlled manual catalog write failure"};}
      reads++;return failed?{status:503,error:"Controlled manual catalog read failure"}:{data:{publicId:"target001",registry:"minecraft:item",canonicalId:"fixture:manual",defaultLocale:"en-US",publishedRevisionId:"revision-original",reviewStatus:"approved",localizations:[{locale:"en-US",name:"English original",summary:"",contentMarkdown:"",provenance:"human",reviewStatus:"approved",editable:true},{locale:"zh-CN",name:"中文原文",summary:"",contentMarkdown:"",provenance:"human",reviewStatus:"approved",editable:true}],members:[],catalysts:[],definition:{custom:{preserve:true}},templateCount:0,recipeCount:0}};
    });
    try {
      const {page}=browser;
      await page.goto(`${fixture.origin}/${kind==="tag"?"mods-tag":"recipe-types"}?editor=edit&publicId=target001`);
      await page.getByText("Controlled manual catalog read failure",{exact:true}).waitFor();
      assert.equal(await page.getByRole("button",{name:"Save",exact:true}).first().count(),0);assert.equal(writes.length,0);
      failed=false;await page.getByRole("button",{name:"Retry",exact:true}).click();
      const name=page.getByRole("textbox",{name:"Localized name",exact:true});await name.fill("Unsaved English manual title");
      const languages=page.getByRole("tablist",{name:"Content language being edited",exact:true});
      await languages.getByRole("tab",{name:/^简体中文/}).click();assert.equal(await name.inputValue(),"中文原文");await name.fill("未保存中文手工标题");
      await languages.getByRole("tab",{name:/^English/}).click();assert.equal(await name.inputValue(),"Unsaved English manual title");
      await page.getByRole("combobox",{name:"Language",exact:true}).selectOption("zh-CN");
      await page.waitForFunction(()=>document.documentElement.lang==="zh-CN");
      const translatedName=page.getByRole("textbox",{name:"本地化名称",exact:true});assert.equal(await translatedName.inputValue(),"Unsaved English manual title");assert.equal(reads,2);
      await page.getByRole("button",{name:"保存",exact:true}).first().click();await page.getByText("Controlled manual catalog write failure",{exact:true}).waitFor();
      assert.equal(writes.length,1);assert.equal(writes[0].baseRevisionId,"revision-original");
      assert.deepEqual((writes[0].localizations as Array<{locale:string;name:string}>).map(value=>[value.locale,value.name]),[["en-US","Unsaved English manual title"],["zh-CN","未保存中文手工标题"]]);
      assert.equal(await translatedName.inputValue(),"Unsaved English manual title");assert.equal(reads,2);
    } finally {await browser.close();}
  }
});

test("FP052 a pending section continuation cannot append to a newly searched scope",{timeout:30_000},async()=>{
  const late=Promise.withResolvers<APIReply>(),started=Promise.withResolvers<void>();
  const section={publicId:"section01",versionPublicId:"version01",templatePublicId:"template01",templateCode:"item",displayMode:"compact",defaultLocale:"en-US",localizations:[{locale:"en-US",name:"Synthetic section",summary:"",contentMarkdown:""}],resourceCount:2};
  const resource=(id:string,name:string)=>({versionPublicId:"version01",resourcePublicId:id,sectionPublicId:"section01",kindCode:"minecraft.item",canonicalId:`fixture:${id}`,ordinal:0,names:{"en-US":name},definition:{},hasDetailDescription:false});
  const response=(name:string,id:string,hasMore=false)=>({data:{section,categories:[],versionLabel:"1.21",items:[resource(id,name)],total:1,hasMore,nextCursor:hasMore?"next-old":"",capabilities:{createResource:false,editResource:false,manageLayout:false}}});
  const browser=await controlled(({path,url})=>{
    if(path==="/api/v1/mods/fixture-mod/content-templates")return {data:{items:[]}};
    if(path==="/api/v1/mods/fixture-mod/content-sections/section01/resources"){
      assert.equal(url.searchParams.get("limit"),"120");
      if(url.searchParams.has("cursor")){started.resolve();return late.promise;}
      return url.searchParams.get("q")==="new query"?response("New search item","new01"):response("Original search item","old01",true);
    }
  });
  try {
    const {page}=browser;await page.goto(`${fixture.origin}/mods/fixture-mod/data/sections/section01`);
    await page.getByRole("link",{name:/Original search item/}).waitFor();await page.getByRole("button",{name:"Next",exact:true}).click();await started.promise;
    const cancelled = page.waitForEvent("requestfailed", request => request.url().includes("cursor=next-old"));
    await page.getByRole("searchbox").fill("new query");await page.getByRole("link",{name:/New search item/}).waitFor();
    assert.equal((await cancelled).failure()?.errorText,"net::ERR_ABORTED"); late.resolve(response("Late previous search item","late01"));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.getByRole("link",{name:/Late previous search item/}).count(),0);assert.equal(await page.getByRole("link",{name:/Original search item/}).count(),0);assert.equal(await page.getByRole("link",{name:/New search item/}).count(),1);
  } finally {late.resolve(response("Released","release01"));await browser.close();}
});

test("SEC046 IndexedDB import recovery never gives another account a persisted job or file",{timeout:30_000},async()=>{
  let account="actor0001";
  const late=Promise.withResolvers<APIReply>(),started=Promise.withResolvers<void>();
  const reads:Array<{account:string;path:string}>=[];
  const browser=await controlled(request=>{
    if(request.path==="/api/v1/auth/me")return {data:actor(account)};
    if(request.path==="/api/v1/mods/fixture-mod/export-imports/private-job"){reads.push({account,path:request.path});started.resolve();return late.promise;}
    return baseWorkspace(request);
  });
  try {
    const {page}=browser;await page.goto(`${fixture.origin}/login`);
    await page.evaluate(async stamp=>{
      await new Promise<void>((resolve,reject)=>{
        const request=indexedDB.open("mcmods-cn-import-uploads",1);
        request.onupgradeneeded=()=>{for(const name of ["tasks","files"])if(!request.result.objectStoreNames.contains(name))request.result.createObjectStore(name,{keyPath:"key"});};
        request.onerror=()=>reject(request.error);request.onsuccess=()=>{
          const db=request.result,tx=db.transaction(["tasks","files"],"readwrite"),key="exporter:actor0001:fixture-mod:version01";
          tx.objectStore("tasks").put({key,subjectId:"actor0001",siteId:"fixture-mod",targetVersionId:"version01",overwriteExistingImportData:false,phase:"importing",completedPartNumbers:[],jobId:"private-job",createdAt:Date.parse(stamp),updatedAt:Date.parse(stamp)});
          tx.objectStore("files").put({key,file:new File(["synthetic private bytes"],"private-owner-a.zip",{type:"application/zip"})});tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
        };
      });
    },stamp);
    await page.goto(`${fixture.origin}/mods/fixture-mod/data/edit?version=version01&import=exporter`);await started.promise;
    account="actor0002";await page.evaluate(()=>window.dispatchEvent(new StorageEvent("storage",{key:"mcmods-auth-sync",newValue:"login:actor0002"})));
    await page.locator('header button[title="actor0002"]').waitFor();
    await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('input[accept=".zip,application/zip"]')?.disabled===false);
    late.resolve({data:job("ready")});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.deepEqual(reads,[{account:"actor0001",path:"/api/v1/mods/fixture-mod/export-imports/private-job"}]);
    const keys=await page.evaluate(()=>new Promise<IDBValidKey[]>((resolve,reject)=>{const req=indexedDB.open("mcmods-cn-import-uploads");req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,r=db.transaction("tasks").objectStore("tasks").getAllKeys();r.onsuccess=()=>{resolve(r.result);db.close();};r.onerror=()=>reject(r.error);};}));
    assert.deepEqual(keys,["exporter:actor0001:fixture-mod:version01"]);
    assert.equal(await page.getByText("private-owner-a.zip",{exact:true}).count(),0);
  } finally {late.resolve({data:job("ready")});await browser.close();}
});

test("FP007 automatic project import continues its original job when the UI language changes",{timeout:30_000},async()=>{
  const pending=Promise.withResolvers<APIReply>(),started=Promise.withResolvers<void>();
  let posts=0,reads=0;
  const imported={uniqueId:"import0001",siteId:"fixture-import",primaryName:"Imported completed name",secondaryName:"",abbreviation:"",summary:"",defaultLocale:"en-US",environment:"bothRequired",primaryCategory:"utility",officialStatus:"active",sourceStatus:"open",license:"MIT",curseforgeProjectId:"",modrinthProjectId:"",iconUrl:"",bodyMarkdown:"",submissionMethod:"manual",localizations:[{locale:"en-US",name:"Imported completed name",summary:"",bodyMarkdown:""}],modIds:[],compatibilities:[],tags:[],searchKeywords:[],authors:[],links:[],relationshipGroups:[],galleryImages:[]};
  const browser=await controlled(({path,method,body})=>{
    if(path==="/api/v1/creator-roles")return {data:{items:[]}};
    if(path==="/api/v1/mod-imports"){assert.equal(method,"POST");posts++;assert.deepEqual(JSON.parse(body),{provider:"modrinth",url:"https://modrinth.com/mod/synthetic"});return {data:{id:"import-one",status:"running",progress:10}};}
    if(path==="/api/v1/mod-imports/import-one"){reads++;started.resolve();return pending.promise;}
  });
  try{
    const {page}=browser;await page.goto(`${fixture.origin}/mods/new?method=modrinth&url=${encodeURIComponent("https://modrinth.com/mod/synthetic")}`);await started.promise;
    await page.getByRole("combobox",{name:"Language",exact:true}).selectOption("zh-CN");await page.waitForFunction(()=>document.documentElement.lang==="zh-CN");
    pending.resolve({data:{id:"import-one",status:"completed",progress:100,result:imported}});
    await page.locator('input[value="Imported completed name"]').first().waitFor();assert.equal(posts,1);assert.equal(reads,1);
  }finally{pending.resolve({data:{id:"import-one",status:"failed",error:"Released"}});await browser.close();}
});

test("FP013 a failed simple-project icon upload releases every native crop object URL",{timeout:30_000},async()=>{
  let tickets=0;
  const browser=await controlled(({path})=>{
    if(path==="/api/v1/creator-roles")return {data:{items:[]}};
    if(path==="/api/v1/users/me/oss/uploads/presign"){tickets++;return {status:503,code:"OSS_STORAGE_DISABLED",error:"Controlled icon ticket failure"};}
  });
  try{
    const {page}=browser;
    await page.context().addInitScript(()=>{
      const made:string[]=[],released:string[]=[],create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
      Object.assign(window,{__cropURLs:{made,released}});URL.createObjectURL=object=>{const value=create(object);made.push(value);return value;};URL.revokeObjectURL=value=>{released.push(value);revoke(value);};
    });
    await page.goto(`${fixture.origin}/plugins/new`);
    const png=await page.evaluate(()=>{const canvas=document.createElement("canvas");canvas.width=256;canvas.height=256;canvas.getContext("2d")!.fillRect(0,0,256,256);return canvas.toDataURL("image/png").split(",")[1];});
    await page.locator('.editor-icon input[type="file"]').setInputFiles({name:"synthetic-icon.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
    const dialog=page.getByRole("dialog");await dialog.getByRole("button",{name:"Crop and upload",exact:true}).click();
    await page.locator(".editor-icon [role=alert]").filter({hasText:"Image storage is off"}).waitFor();
    assert.equal(tickets,1);
    const urls = () => page.evaluate(() => Reflect.get(window,"__cropURLs") as {made:string[];released:string[]});
    const retained = await urls();
    assert.equal(retained.made.length - retained.released.length, 1);
    assert.equal(await page.locator(".editor-icon img").evaluate(node => (node as HTMLImageElement).naturalWidth), 128);
    await page.getByRole("button", {name:"Discard this upload"}).click();
    await page.waitForFunction(() => {
      const state = Reflect.get(window, "__cropURLs");
      return state.released.length === state.made.length;
    });
    const after = await urls();
    assert.deepEqual(after.released.sort(), after.made.sort());
    assert.equal(await dialog.count(),0);
  }finally{await browser.close();}
});

function resourceSnapshot(kind:string,definition:Record<string,unknown>){
  return {entityId:"entity001",publicId:"resource01",kindCode:kind,canonicalId:"fixture:resource",details:[{versionPublicId:"version01",sectionPublicId:"section01",entryTypeCode:"default",definitionSchemaVersion:1,defaultLocale:"en-US",definition,status:"active",publishedRevisionId:"revision-before",localizations:[{locale:"en-US",name:"Synthetic resource",summary:"",contentMarkdown:"",provenance:"human"}]}],versions:[{publicId:"version01",label:"Fixture version",hasDetail:true}],capabilities:{createResource:true,editResource:true,manageLayout:true}};
}
const rootSection={publicId:"section01",versionPublicId:"version01",templatePublicId:"template01",templateCode:"items",templateBuiltin:true,templateI18nKey:"",parentPublicId:"",defaultLocale:"en-US",displayMode:"compact",ordinal:0,status:"active",localizations:[{locale:"en-US",name:"Items",summary:"",contentMarkdown:""}],resourceCount:1};
const rangeTemplate={publicId:"template01",code:"items",builtin:true,i18nKey:"",defaultLocale:"en-US",defaultDisplayMode:"compact",status:"active",localizations:[],definition:{resourceKinds:["minecraft.item"],entryTypes:[{code:"default",kindCodes:["minecraft.item"],names:{"en-US":"Test item"},groups:[{code:"testing",names:{"en-US":"Fields"},fields:[{code:"syntheticRange",type:"range",format:"range",names:{"en-US":"Synthetic range"},paths:[["syntheticRange"]],editable:true}]}]}]}};

async function mergeSavedResource(page: import("playwright").Page) {
  await page.locator("summary").filter({ hasText: "View published version" }).click();
  for (const field of await page.locator("details[open] fieldset").all()) {
    await field.getByRole("radio", { name: /My draft/ }).check();
  }
  await page.getByRole("button", { name: /Apply selected fields/ }).click();
}

test("FP043 an invalid local range survives a late restore until the saved copy is explicitly chosen",{timeout:30_000},async()=>{
  const pending=Promise.withResolvers<APIReply>(),started=Promise.withResolvers<void>();const writes:Array<Record<string,unknown>>=[];let completions=0;
  const restored={activeVersionId:"version01",canonicalId:"fixture:resource",defaultLocale:"en-US",definition:{syntheticRange:[2,6]},entryTypeCode:"default",iconFilePublicId:"selected1",iconSmallFilePublicId:"selected2",kindCode:"minecraft.item",localizations:[{locale:"en-US",provenance:"human",reviewStatus:"approved",editable:true,fields:{name:"Restored range resource",summary:"",contentMarkdown:""}}],reason:"Restored reason",renderFilePublicId:"",selectedSectionId:"section01"};
  const browser=await controlled(({path,method,body})=>{
    if(path==="/api/v1/mods/fixture-mod/content-sections")return {data:{items:[rootSection]}};
    if(path==="/api/v1/mods/fixture-mod/content-templates")return {data:{items:[rangeTemplate]}};
    if(path==="/api/v1/users/me/files/presign"){assert.deepEqual(JSON.parse(body),{fileId:"selected1"});return {status:403,error:"Cannot preview this file"};}
    if(path==="/api/v1/users/me/drafts/restore01"){started.resolve();return pending.promise;}
    if(path==="/api/v1/users/me/drafts/complete"){completions++;return {status:503,error:"Controlled draft completion failure"};}
    if(path==="/api/v1/mods/fixture-mod/content-resources/resource01"){
      if(method==="PUT"){writes.push(JSON.parse(body));return {data:{publicId:"resource01",revisionId:"newrev001",changeRequestId:"change001",reviewStatus:"pending"}};}
      return {data:resourceSnapshot("minecraft.item",{syntheticRange:[1,10]})};
    }
  });
  try{
    const {page}=browser;await page.goto(`${fixture.origin}/mods/fixture-mod/resources/resource01/edit?version=version01&section=section01&draft=restore01`);await started.promise;
    const minimum=page.getByRole("spinbutton",{name:"Synthetic range Minimum",exact:true}),maximum=page.getByRole("spinbutton",{name:"Synthetic range Maximum",exact:true});
    await minimum.fill("20");assert.equal(await page.getByRole("button",{name:"Save",exact:true}).first().isDisabled(),true);assert.equal(writes.length,0);
    pending.resolve({data:{draftKey:"mod-resource:fixture-mod:edit:resource01",updatedAt:stamp,payload:restored}});
    const chooseCopy=page.getByRole("button",{name:"Use saved copy",exact:true});
    await chooseCopy.waitFor();
    assert.equal(await minimum.inputValue(),"20");
    await chooseCopy.click();
    await mergeSavedResource(page);
    await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('input[aria-label="Synthetic range Minimum"]')?.value==="2");assert.equal(await maximum.inputValue(),"6");
    await page.getByText("Selected file selected1 · preview unavailable", {exact:true}).waitFor();
    const warning=Promise.withResolvers<string>();page.once("dialog",async dialog=>{warning.resolve(dialog.message());await dialog.accept();});
    await page.getByRole("button",{name:"Save",exact:true}).first().click();assert.match(await warning.promise,/Content was saved, but the draft status could not be updated/);
    assert.equal(writes.length,1);assert.equal(writes[0].iconFilePublicId,"selected1");assert.deepEqual(writes[0].definition,{syntheticRange:[2,6]});assert.equal(completions,1);await page.getByText(/Submitted for review|submitted for review|pending review/).first().waitFor();
  }finally{pending.resolve({status:503,error:"Released"});await browser.close();}
});

test("FP056 loot advanced JSON rejects primitive/array roots without erasing its original definition",{timeout:30_000},async()=>{
  const writes:Array<Record<string,unknown>>=[];const original={pools:[],custom:{keep:true}};
  const browser=await controlled(({path,method,body})=>{
    if(path==="/api/v1/mods/fixture-mod/content-sections")return {data:{items:[{...rootSection,templateCode:"loot_table"}]}};
    if(path==="/api/v1/mods/fixture-mod/content-templates")return {data:{items:[{...rangeTemplate,code:"loot_table",definition:{resourceKinds:["minecraft.loot_table"],entryTypes:[{code:"default",kindCodes:["minecraft.loot_table"],names:{"en-US":"Loot table"},groups:[]}]}}]}};
    if(path==="/api/v1/mods/fixture-mod/content-resources/resource01"){
      if(method==="PUT"){writes.push(JSON.parse(body));return {status:503,error:"Controlled loot write failure"};}return {data:resourceSnapshot("minecraft.loot_table",original)};
    }
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/fixture-mod/resources/resource01/edit?version=version01&section=section01`);
    const advanced = page.locator("details").filter({ has: page.getByText("Advanced loot table JSON", { exact: true }) });
    await advanced.locator("summary").click();
    const textarea = advanced.locator("textarea");
    const save = page.getByRole("button", { name: "Save", exact: true }).first();
    assert.deepEqual(JSON.parse(await textarea.inputValue()), original);
    const saveOpacity = () => save.evaluate(async button => {
      await Promise.allSettled(button.getAnimations().map(animation => animation.finished));
      return Number(getComputedStyle(button).opacity);
    });
    const enabledOpacity = await saveOpacity();
    const saveButton = await save.elementHandle();
    assert.ok(saveButton);
    // Activate the real button as soon as the browser exposes the first invalid edit.
    // This checks the same render that marks the input, before a later effect can disable Save.
    await textarea.evaluate((field, button) => {
      if (!(button instanceof HTMLButtonElement)) throw new Error("Expected the editor Save button");
      const observer = new MutationObserver(() => {
        if (field.getAttribute("aria-invalid") !== "true") return;
        observer.disconnect();
        button.click();
      });
      observer.observe(field, { attributes: true, attributeFilter: ["aria-invalid"] });
    }, saveButton);
    for (const invalid of ["null", "[]", '"invalid primitive"']) {
      await textarea.fill(invalid);
      assert.equal(await textarea.getAttribute("aria-invalid"), "true");
      assert.equal(await save.isDisabled(), true);
      assert.equal(await textarea.inputValue(), invalid);
      assert.equal(writes.length, 0, "invalid drafts must never submit the last accepted definition");
    }
    assert.ok(await saveOpacity() < enabledOpacity, "Save must visibly dim while the draft is invalid");
    const withPool = { ...original, pools: [{ rolls: 1, entries: [] }] };
    await textarea.fill(JSON.stringify(withPool));
    const pool = page.locator("details").filter({ has: page.getByText("Advanced pool JSON", { exact: true }) });
    await pool.locator("summary").click();
    const poolInput = pool.locator("textarea");
    await poolInput.fill("false");
    await textarea.fill("null");
    await textarea.fill(JSON.stringify(withPool));
    assert.equal(await textarea.getAttribute("aria-invalid"), "false");
    assert.equal(await poolInput.getAttribute("aria-invalid"), "true");
    assert.equal(await poolInput.inputValue(), "false");
    assert.equal(await save.isDisabled(), true, "correcting the table must not clear the invalid pool");
    assert.equal(writes.length, 0);
    // Removing the pool from valid table JSON also removes its field-level error.
    const changed = { ...original, custom: { keep: true, edited: true } };
    await textarea.fill(JSON.stringify(changed));
    assert.notEqual(await textarea.getAttribute("aria-invalid"), "true");
    await save.and(page.locator(":enabled")).waitFor();
    assert.equal(await saveOpacity(), enabledOpacity, "repairing the draft restores the available action");
    await save.focus();
    await save.press("Enter");
    await page.getByText("Controlled loot write failure", { exact: true }).waitFor();
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].definition, { custom: { edited: true } }, "the override preserves imported fields");
    assert.deepEqual(JSON.parse(await textarea.inputValue()), changed);
  }finally{await browser.close();}
});

test("loot quantity edits preserve additive functions and the following conditional rule", { timeout: 30_000 }, async () => {
  const conditions = [{ condition: "minecraft:survives_explosion" }];
  const nextRule = { function: "minecraft:set_count", count: 7, conditions };
  const entry = { type: "minecraft:item", name: "minecraft:stone", functions: [
    { function: "minecraft:set_count", count: 2, add: true, conditions }, nextRule,
  ] };
  const definition = { pools: [{ rolls: 1, entries: [entry] }] };
  const browser = await controlled(({ path }) => {
    if (path === "/api/v1/mods/fixture-mod/content-sections") return { data: { items: [{ ...rootSection, templateCode: "loot_table" }] } };
    if (path === "/api/v1/mods/fixture-mod/content-templates") return { data: { items: [{ ...rangeTemplate, code: "loot_table", definition: { resourceKinds: ["minecraft.loot_table"], entryTypes: [{ code: "default", kindCodes: ["minecraft.loot_table"], names: { "en-US": "Loot table" }, groups: [] }] } }] } };
    if (path === "/api/v1/mods/fixture-mod/content-resources/resource01") return { data: resourceSnapshot("minecraft.loot_table", definition) };
    if (path === "/api/v1/catalog/resources") return { data: { items: [], total: 0, limit: 40, offset: 0 } };
    if (path === "/api/v1/catalog/resource-presentations") return { data: { items: [], unresolvedInputIndices: [0] } };
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/fixture-mod/resources/resource01/edit?version=version01&section=section01`);
    const advanced = page.locator("details").filter({ has: page.getByText("Advanced loot table JSON", { exact: true }) });
    await advanced.locator("summary").click();
    const textarea = advanced.locator("textarea");
    // Visual edits reach the advanced JSON field on a subsequent React render.
    const readEntry = async () => JSON.parse(await textarea.inputValue()).pools[0].entries[0];
    const quantity = page.locator("div.grid").filter({ has: page.locator(":scope > span", { hasText: /^Quantity$/ }) }).getByRole("spinbutton");
    await quantity.fill("0");
    await expect.poll(readEntry).toEqual({ ...entry, functions: [{ ...entry.functions[0], count: 0 }, nextRule] });
    await page.getByRole("button", { name: "Remove this count rule" }).click();
    const remaining = { ...entry, functions: [nextRule] };
    await expect.poll(readEntry).toEqual(remaining);

    const selectResource = page.getByRole("button", { name: /minecraft:stone.*Select/ });
    const dialog = page.getByRole("dialog", { name: "Select loot resource" });
    await selectResource.click();
    const manual = dialog.getByRole("button", { name: "Can't find the resource?" });
    await manual.click();
    assert.equal(await dialog.getByRole("textbox").count(), 1);
    assert.equal(await dialog.getByRole("button", { name: "Add another ID" }).count(), 0);
    await dialog.getByRole("textbox").fill("fixture:discarded");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.getByRole("button", { name: "minecraft:stone", exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Insert", exact: true }).click();
    await expect.poll(readEntry).toEqual(remaining);
    await selectResource.click();
    await manual.click();
    assert.equal(await dialog.getByRole("textbox").inputValue(), "");
    await dialog.getByRole("textbox").fill("fixture:replacement");
    await dialog.getByRole("button", { name: "Add to selection", exact: true }).click();
    await dialog.getByRole("button", { name: "Insert", exact: true }).click();
    await expect.poll(readEntry).toEqual({ ...remaining, name: "fixture:replacement" });
    await page.getByRole("button", { name: /fixture:replacement.*Select/ }).click();
    await dialog.getByRole("button", { name: "fixture:replacement", exact: true }).click();
    await dialog.getByRole("button", { name: "Insert", exact: true }).click();
    await expect.poll(readEntry).toEqual({ ...remaining, name: "" });
  } finally {
    await browser.close();
  }
});

for (const draft of ["none", "legacy", "clear-summary"] as const) test(`project resource field edits preserve locale summaries (${draft})`, { timeout: 30_000 }, async () => {
  const englishSummary = "Existing English summary";
  const importedSummary = "Resumo existente";
  const resource = resourceSnapshot("minecraft.item", { syntheticRange: [1, 10] });
  resource.details[0].localizations[0].summary = englishSummary;
  resource.details[0].localizations.push({
    locale: "pt-BR", name: "Recurso de teste", summary: importedSummary, contentMarkdown: "Existing content", provenance: "import",
  });
  const write = Promise.withResolvers<Record<string, unknown>>();
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/mods/fixture-mod/content-sections") return { data: { items: [rootSection] } };
    if (path === "/api/v1/mods/fixture-mod/content-templates") return { data: { items: [rangeTemplate] } };
    if (path === "/api/v1/users/me/drafts/restore01") return { data: {
      draftKey: "mod-resource:fixture-mod:edit:resource01", updatedAt: stamp, payload: {
        activeVersionId: "version01", canonicalId: "fixture:resource", defaultLocale: "en-US", definition: {}, entryTypeCode: "default",
        iconFilePublicId: "", iconSmallFilePublicId: "", kindCode: "minecraft.item", reason: "", renderFilePublicId: "", selectedSectionId: "section01",
        localizations: [
          { locale: "en-US", provenance: "human", reviewStatus: "draft", editable: true,
            fields: { name: "Restored English name", contentMarkdown: "", ...(draft === "clear-summary" ? { summary: "" } : {}) } },
          { locale: "pt-BR", provenance: "import", reviewStatus: "approved", editable: false,
            fields: { name: "Recurso de teste", contentMarkdown: "Existing content" } },
        ],
      },
    } };
    if (path === "/api/v1/mods/fixture-mod/content-resources/resource01") {
      if (method === "PUT") {
        write.resolve(JSON.parse(body));
        return { status: 409, error: "Controlled publication boundary" };
      }
      return { data: resource };
    }
  });
  try {
    const { page } = browser;
    const query = draft === "none" ? "" : "&draft=restore01";
    await page.goto(`${fixture.origin}/mods/fixture-mod/resources/resource01/edit?version=version01&section=section01${query}`);
    if (draft !== "none") {
      await mergeSavedResource(page);
      await page.locator('input[value="Restored English name"]').waitFor();
    }
    await page.getByRole("spinbutton", { name: "Synthetic range Maximum", exact: true }).fill("9");
    await page.getByRole("button", { name: "Save", exact: true }).first().click();
    await page.getByText("Controlled publication boundary", { exact: true }).waitFor();
    const submitted = await write.promise;
    assert.deepEqual(submitted.definition, { syntheticRange: [1, 9] });
    const summaries = (submitted.localizations as Array<{ locale: string; summary: string }>).map(({ locale, summary }) => ({ locale, summary }));
    assert.deepEqual(summaries, [
      { locale: "en-US", summary: draft === "clear-summary" ? "" : englishSummary },
      { locale: "pt-BR", summary: importedSummary },
    ]);
  } finally { await browser.close(); }
});

test("BUG148 category selects and native drag reject cycles and a subtree deeper than four levels",{timeout:30_000},async()=>{
  const categories=[{id:"catA0001",parent:"section01",name:"A"},{id:"catA0002",parent:"catA0001",name:"A child"},{id:"catA0003",parent:"catA0002",name:"A grandchild"},{id:"catX0001",parent:"section01",name:"X"},{id:"catY0001",parent:"catX0001",name:"Y"}].map((value,index)=>({...rootSection,publicId:value.id,parentPublicId:value.parent,ordinal:index,localizations:[{locale:"en-US",name:value.name,summary:"",contentMarkdown:""}],resourceCount:0}));
  const writes:Array<Record<string,unknown>>=[];
  const browser=await controlled(({path,method,body,url})=>{
    if(path==="/api/v1/mods/fixture-mod/content-sections/section01/layout"){
      if(method==="PATCH"){writes.push(JSON.parse(body));return {status:503,error:"Controlled layout write failure"};}
      assert.equal(url.searchParams.get("limit"),"500");return {data:{section:rootSection,categories,items:[],total:0,limit:500,hasMore:false,nextCursor:"",capabilities:{manageLayout:true,createResource:true,editResource:true}}};
    }
  });
  try{
    const {page}=browser;await page.goto(`${fixture.origin}/mods/fixture-mod/data/sections/section01/arrange`);
    const row=page.locator("section").filter({has:page.getByRole("textbox",{name:"Localized name: A",exact:true})}).last(),parent=row.getByRole("combobox",{name:"Parent category",exact:true});await parent.focus();
    for(const id of ["catA0001","catA0002","catA0003","catY0001"])assert.equal(await parent.locator(`option[value="${id}"]`).count(),0);
    const a=page.locator('article[draggable="true"]').filter({has:page.locator("strong").filter({hasText:/^A$/})}),y=page.locator('article[draggable="true"]').filter({has:page.locator("strong").filter({hasText:/^Y$/})});
    await a.dragTo(y);assert.equal(await parent.inputValue(),"section01");await parent.focus();await parent.selectOption("catX0001");assert.equal(await parent.inputValue(),"catX0001");
    await page.getByRole("button",{name:"Submit layout for review",exact:true}).first().click();await page.getByText("Controlled layout write failure",{exact:true}).waitFor();
    const payload=writes[0].categoryChanges as Array<{publicId:string;parentPublicId:string}>;assert.equal(payload.find(value=>value.publicId==="catA0001")?.parentPublicId,"catX0001");assert.equal(payload.find(value=>value.publicId==="catA0003")?.parentPublicId,"catA0002");
  }finally{await browser.close();}
});

test("advancement drag previews only incident nodes and edges, cancels and commits a single undo step", async () => {
  const group = "initial";
  const node = (id: string, parent: string, x: number, y: number, groupId = group) => ({
    versionPublicId: "version01", sectionPublicId: "section01", resourcePublicId: id, label: id,
    ordinal: 0, advancement: { parentResourcePublicId: parent, groupId, x, y },
  });
  const items = [node("parent001", "", 0, 0), node("child0001", "parent001", 1, 0), node("other0001", "", 0, 0, "other")];
  const writes: { resources: typeof items }[] = [];
  const browser = await controlled(({ path, method, body }) => {
    if (path !== "/api/v1/mods/fixture-mod/content-sections/section01/layout") return;
    if (method === "PATCH") { writes.push(JSON.parse(body)); return { status: 503, error: "Preview write captured" }; }
    return { data: { section: { ...rootSection, templateCode: "advancement" }, items, categories: [], total: items.length,
      limit: 500, hasMore: false, nextCursor: "", capabilities: { manageLayout: true } } };
  });
  try {
    const { page } = browser;
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.goto(fixture.origin + "/mods/fixture-mod/data/sections/section01/arrange");
    const parent = page.locator('[data-advancement-node="parent001"]');
    const child = page.locator('[data-advancement-node="child0001"]');
    const edge = page.locator('[data-advancement-child="child0001"] path').first();
    const undo = page.getByRole("button", { name: "Undo last step" });
    await parent.waitFor();
    const originalPath = await edge.getAttribute("d");
    const handle = parent.locator("div.touch-none");
    async function beginDrag() {
      const pos = await handle.boundingBox();
      assert.ok(pos);
      const start = { x: pos.x + pos.width / 2, y: pos.y + pos.height / 2 };
      assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[data-advancement-node]")?.getAttribute("data-advancement-node"), start), "parent001");
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      return start;
    }
    async function drag() {
      const start = await beginDrag();
      await page.mouse.move(start.x + 140, start.y + 66, { steps: 3 });
      await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-advancement-node="parent001"]')?.style.transform);
    }
    await drag();
    assert.equal(await child.evaluate((el) => (el as HTMLElement).style.transform), "");
    assert.notEqual(await edge.getAttribute("d"), originalPath);
    assert.equal(await undo.isDisabled(), true);
    await parent.locator("div.touch-none").dispatchEvent("pointercancel", { pointerId: 1, bubbles: true });
    await page.mouse.up();
    assert.equal(await edge.getAttribute("d"), originalPath);
    assert.equal(await undo.isDisabled(), true);

    await drag();
    await page.mouse.up();
    assert.equal(await undo.isEnabled(), true);
    await undo.click();
    assert.equal(await undo.isDisabled(), true);
    assert.equal(await edge.getAttribute("d"), originalPath);

    const target = await page.locator('[data-advancement-group-id="other"]').boundingBox();
    assert.ok(target);
    await beginDrag();
    await page.mouse.move(target.x + 90, target.y + 50, { steps: 4 });
    await page.mouse.up();
    await page.locator('[data-advancement-group-id="other"] [data-advancement-node="parent001"]').waitFor();
    await page.getByRole("button", { name: "Submit layout for review", exact: true }).first().click();
    await page.getByText("Preview write captured", { exact: true }).waitFor();
    const layouts = new Map(writes[0].resources.map((r) => [r.resourcePublicId, r.advancement]));
    assert.equal(layouts.get("parent001")?.groupId, "other");
    assert.equal(layouts.get("child0001")?.parentResourcePublicId, "");
  } finally { await browser.close(); }
});

test("FP041 combining a 200k-entry catalog reaches its upload contract and successful version creation is not repeated after refresh fails",{timeout:35_000},async()=>{
  let tickets=0;const entries=Array.from({length:200_000},(_,index)=>index),expected=Buffer.byteLength(entries.map(value=>JSON.stringify(value)).join("\n"));
  const browser=await controlled(request=>{
    if(request.path==="/api/v1/mods/fixture-mod/catalog-imports/uploads/presign"){tickets++;assert.equal(JSON.parse(request.body).sizeBytes,expected);return {status:503,error:"Controlled combined-catalog upload failure"};}return baseWorkspace(request);
  });
  try{const {page}=browser;
    await page.addInitScript(() => {
      Worker.prototype.postMessage = new Proxy(Worker.prototype.postMessage, {
        apply(post, worker, args) {
          const files: unknown = args[0];
          if (Array.isArray(files) && files[0] instanceof File && files[0].name === "synthetic-200k.json") {
            document.documentElement.dataset.catalogWorker = "started";
          }
          return Reflect.apply(post, worker, args);
        },
      });
    });
    await page.goto(`${fixture.origin}/mods/fixture-mod/data/edit?version=version01&import=iconrenderer`);
    const input = page.locator('input[accept=".json,.ndjson"]:enabled').first();
    await input.setInputFiles({ name: "synthetic-200k.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(entries)) });
    await page.getByText("Controlled combined-catalog upload failure", { exact: true }).waitFor();
    assert.equal(tickets, 1);
    assert.equal(await page.locator("html").getAttribute("data-catalog-worker"), "started");
  } finally { await browser.close(); }

  let writes = 0;
  const second = await controlled(request => {
    if (request.path !== "/api/v1/mods/fixture-mod/content-versions") return baseWorkspace(request);
    if (request.method === "POST") {
      writes++;
      return { data: { publicId: "version02", reviewStatus: "approved" } };
    }
    if (writes) return { status: 503, error: "Controlled post-create refresh failure" };
    return { data: { items: [] } };
  });
  try {
    const { page } = second;
    await page.goto(`${fixture.origin}/mods/fixture-mod/data/edit?new=1`);
    await page.getByRole("button", { name: "fabric", exact: true }).click();
    await page.getByTitle("Select Minecraft versions", { exact: true }).click();
    const picker = page.getByRole("dialog");
    await picker.getByRole("button", { name: "1.21 Release", exact: true }).click();
    await picker.getByRole("button", { name: "Confirm", exact: true }).click();
    const create = page.getByRole("button", { name: "Add version", exact: true });
    await create.evaluate((node: HTMLButtonElement) => { node.click(); node.click(); });
    await page.getByRole("alert").filter({ hasText: "Controlled post-create refresh failure" }).waitFor();
    assert.equal(writes, 1);
    assert.equal(await create.count(), 0, "a refresh failure must not expose another create action");
    const refresh = page.waitForResponse(res => res.request().method() === "GET" && new URL(res.url()).pathname.endsWith("/content-versions"));
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await refresh;
    assert.equal(writes, 1);
  } finally { await second.close(); }
});

test("TEST047 seven unresolved source producers retain diagnostics and an externally emptied cursor page can return safely",{timeout:30_000},async()=>{
  const producers=["mod_relationship","community_post_project","community_post_resource","modpack_mod","minecraft_server_mod","simple_project_parent","mod_content_resource"];
  const types=["mod","modpack","plugin","map","resource_pack","shader_pack","datapack","addon","community_post","user","tag","recipe_type","minecraft_server","skin"];
  let emptyContinuation=false;const reads:Array<{cursor:string;type:string}>=[];
  const rows=producers.map((sourceType,index)=>({id:`source${index}`,rawIdentifier:`unresolved-${index}`,referenceType:types[index],sourceType,sourceId:`internal-${index}`,sourcePublicId:`public000${index}`,sourceLabel:`Producer ${index}`,fieldPath:`definition.references[${index}]`,status:"pending",createdAt:stamp}));
  const browser=await controlled(({path,url})=>{
    if(path==="/api/v1/admin/unresolved-reference-types")return {data:{items:types}};
    if(path==="/api/v1/admin/unresolved-references"){const cursor=url.searchParams.get("cursor")||"",type=url.searchParams.get("type")||"";reads.push({cursor,type});assert.equal(url.searchParams.get("limit"),"50");assert.equal(url.searchParams.has("offset"),false);return {data:{items:cursor&&emptyContinuation?[]:rows,hasMore:!cursor,nextCursor:cursor?"":"next-page",limit:50}};}
  });
  try{
    const {page}=browser;await page.goto(`${fixture.origin}/admin`);await page.locator('[data-admin-group="content"]').click();await page.locator('[data-admin-panel="unresolved-references"]').click();await page.getByText("unresolved-6",{exact:true}).waitFor();
    for(let index=0;index<producers.length;index++){await page.getByText(`${producers[index]} · public000${index} · definition.references[${index}]`,{exact:true}).waitFor();if(index<6)assert.equal(await page.getByRole("link",{name:`Producer ${index}`,exact:true}).getAttribute("href"),`/public000${index}`);else{assert.equal(await page.getByRole("link",{name:`Producer ${index}`,exact:true}).count(),0);assert.equal(await page.getByText(`Producer ${index}`,{exact:true}).count(),1);}}
    const select=page.locator('select:has(option[value="recipe_type"])');assert.equal(await select.locator("option").count(),15);
    for(const type of types){const done=page.waitForResponse(response=>new URL(response.url()).searchParams.get("type")===type);await select.selectOption(type);await (await done).finished();await page.getByText("unresolved-6",{exact:true}).waitFor();assert.equal(reads.at(-1)?.type,type);}
    emptyContinuation=true;await page.getByRole("button",{name:"Next",exact:true}).click();await page.getByText("No references match the current filters.").waitFor();assert.equal(await page.getByRole("button",{name:"Previous",exact:true}).isDisabled(),false);await page.getByRole("button",{name:"Previous",exact:true}).click();await page.getByText("unresolved-6",{exact:true}).waitFor();assert.equal(reads.at(-1)?.cursor,"");
  }finally{await browser.close();}
});

test("custom template changes retain body-only translations and retry only the post-save refresh", { timeout: 30_000 }, async () => {
  const primary = { locale: "en-US", name: "Tools", summary: "", contentMarkdown: "Existing English body" };
  const other = { locale: "de-DE", name: "", summary: "", contentMarkdown: "Bestehender Text" };
  const template = { publicId: "template01", code: "tools", builtin: false, i18nKey: "", defaultLocale: "en-US", defaultDisplayMode: "compact",
    definition: { resourceKinds: ["minecraft.item"] }, status: "active", publishedRevisionId: "revision01", localizations: [primary, other] };
  const section = { publicId: "section01", versionPublicId: "version01", templatePublicId: template.publicId, templateCode: template.code,
    templateBuiltin: false, templateI18nKey: "", parentPublicId: "", defaultLocale: "en-US", localizations: [primary], displayMode: "compact", resourceCount: 0, status: "active" };
  const writes: Array<{ localizations: typeof template.localizations; baseRevisionId: string }> = [];
  let postSaveReads = 0;
  const browser = await controlled(request => {
    const root = "/api/v1/mods/fixture-mod";
    if (request.path === `${root}/content-templates/${template.publicId}` && request.method === "PUT") {
      writes.push(JSON.parse(request.body)); return { data: { publicId: template.publicId, reviewStatus: "pending" } };
    }
    if (request.path === `${root}/content-templates`) {
      if (writes.length && ++postSaveReads === 1) return { status: 503, error: "Synthetic post-save template refresh failure" };
      return { data: { items: [template] } };
    }
    if (request.path === `${root}/content-sections`) return { data: { items: [section] } };
    return baseWorkspace(request);
  });
  try {
    const { page } = browser;
    await page.goto(`${fixture.origin}/mods/fixture-mod/data/edit?version=version01`);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "" }).filter({ has: page.getByRole("heading", { name: "Custom data page settings" }) });
    await dialog.getByRole("textbox", { name: "Localized name", exact: true }).fill("Named tools");
    await dialog.getByRole("button", { name: "Save", exact: true }).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
    await page.getByRole("alert").filter({ hasText: "Synthetic post-save template refresh failure" }).waitFor();
    assert.deepEqual(writes.map(write => write.localizations), [[{ ...primary, name: "Named tools" }, other]]);
    assert.equal(writes[0].baseRevisionId, template.publishedRevisionId);
    await dialog.waitFor({ state: "detached" });
    assert.equal(postSaveReads, 1);
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    await retry.click();
    await retry.waitFor({ state: "detached" });
    // Retry disappears as soon as loading starts. The settings control only
    // returns after the successful template read has reached the workspace.
    await page.getByRole("button", { name: "Settings", exact: true }).waitFor();
    assert.equal(postSaveReads, 2);
    assert.equal(writes.length, 1);
  } finally { await browser.close(); }
});

test("autosaving edits to separate versions of a resource keeps two recoverable drafts", { timeout: 30_000 }, async () => {
  const versionIDs = ["version01", "version02"];
  const active = new Map<string, { payload: { activeVersionId: string; reason: string }; editUrl: string }>();
  const resource = resourceSnapshot("minecraft.item", {});
  const browser = await controlled(({ path, method, body }) => {
    if (path === "/api/v1/mods/fixture-mod/content-templates") return { data: { items: [rangeTemplate] } };
    if (path === "/api/v1/mods/fixture-mod/content-sections") return { data: { items: versionIDs.map((versionPublicId, i) => ({ ...rootSection, publicId: "section0" + (i + 1), versionPublicId })) } };
    if (path === "/api/v1/mods/fixture-mod/content-resources/resource01") return { data: { ...resource,
      versions: versionIDs.map(publicId => ({ ...resource.versions[0], publicId })),
      details: versionIDs.map((versionPublicId, i) => ({ ...resource.details[0], sectionPublicId: "section0" + (i + 1), versionPublicId })),
    } };
    if (path.startsWith("/api/v1/users/me/drafts/")) {
      const version = path.split("/").at(-1);
      const entry = [...active].find(([, draft]) => draft.payload.activeVersionId === (version === "other-version" ? "version01" : version));
      if (!entry) return { status: 404, error: "Draft unavailable" };
      return { data: { ...entry[1], draftKey: version === "other-version" ? "mod-resource:fixture-mod:edit:resource01" : entry[0], updatedAt: stamp } };
    }
    if (path === "/api/v1/users/me/drafts" && method === "POST") {
      const draft = JSON.parse(body);
      active.set(draft.draftKey, draft);
      assert.deepEqual([draft.generation, draft.baseRevision, draft.clientSequence], [1, 0, 1]);
      return { data: { id: "draft00" + active.size, updatedAt: stamp, generation: 1, revision: 1, clientSequence: 1 } };
    }
  });
  try {
    const { page } = browser;
    for (const [i, versionId] of versionIDs.entries()) {
      await page.goto(`${fixture.origin}/mods/fixture-mod/resources/resource01/edit?version=${versionId}&section=section0${i + 1}`);
      const reason = page.locator("aside textarea").first();
      await reason.fill("Editing " + versionId);
      const saved = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/users/me/drafts" && response.request().method() === "POST");
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await saved;
    }
    assert.deepEqual([...active.values()].map(d => [d.payload.activeVersionId, d.payload.reason, new URL(d.editUrl, fixture.origin).searchParams.get("version")]), [
      ["version01", "Editing version01", "version01"], ["version02", "Editing version02", "version02"],
    ]);
    for (const [i, versionId] of versionIDs.entries()) {
      await page.goto(`${fixture.origin}/mods/fixture-mod/resources/resource01/edit?version=${versionId}&section=section0${i + 1}&draft=${versionId}`);
      await page.waitForFunction(reason => document.querySelector<HTMLTextAreaElement>("aside textarea")?.value === reason, "Editing " + versionId);
    }
    await page.goto(fixture.origin + "/mods/fixture-mod/resources/resource01/edit?version=version02&section=section02&draft=other-version");
    const failure = page.locator("details").filter({ hasText: "draft editor does not match" });
    await failure.locator("summary").click();
    assert.match(await failure.innerText(), /draft editor does not match/);
    assert.equal(await page.locator("aside textarea").inputValue(), "");
  } finally { await browser.close(); }
});

test("changing resource editors cancels the previous write before draft completion and navigation", { timeout: 20_000 }, async () => {
  const root = "/api/v1/mods/fixture-mod/content-resources/resource01";
  const held = Promise.withResolvers<APIReply>();
  const started = Promise.withResolvers<void>();
  let actorId = "editor001", completions = 0;
  const browser = await controlled(({ path, method }) => {
    if (path === "/api/v1/auth/me") return { data: actor(actorId) };
    if (path === "/api/v1/mods/fixture-mod/content-templates") return { data: { items: [rangeTemplate] } };
    if (path === "/api/v1/mods/fixture-mod/content-sections") return { data: { items: [rootSection] } };
    if (path === root && method === "PUT") { started.resolve(); return held.promise; }
    if (path === root) return { data: resourceSnapshot("minecraft.item", {}) };
    if (path === "/api/v1/users/me/drafts/complete") { completions++; return { data: { completed: true } }; }
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/mods/fixture-mod/resources/resource01/edit?version=version01&section=section01");
    const cancelled = page.waitForEvent("requestfailed", { predicate: req => req.method() === "PUT" && new URL(req.url()).pathname === root, timeout: 6000 });
    void cancelled.catch(() => {});
    await page.getByRole("button", { name: "Save", exact: true }).first().click();
    await started.promise;
    actorId = "editor002";
    const identity = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/auth/me");
    await page.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "mcmods-auth-sync", newValue: "login:resource-editor" })));
    assert.equal((await (await identity).json()).data.id, actorId);
    assert.equal((await cancelled).failure()?.errorText, "net::ERR_ABORTED");
    held.resolve({ data: { publicId: "resource01", revisionId: "newrev001", reviewStatus: "approved" } });
    await page.getByRole("button", { name: "Save", exact: true }).first().waitFor();
    assert.match(page.url(), /resource01\/edit\?/);
    assert.equal(completions, 0);
  } finally { held.resolve({ status: 503, error: "Fixture closed" }); await browser.close(); }
});

test("four community resource cards share one rotation clock, release it and respect reduced motion", async () => {
  const items = Array.from({ length: 4 }, (_, i) => ({
    id: "post0000" + i, kind: "news", category: "", title: "Card " + i, sourceLocale: "en-US", summary: "",
    reviewStatus: "approved", minecraftVersions: [], authorName: "Author", projects: [], createdAt: stamp,
    resources: [{ identifier: "first", name: "AA first" }, { identifier: "second", name: "BB second" }],
  }));
  const browser = await controlled(({ path, url }) => {
    if (path === "/api/v1/community/posts") return { data: { items: url.searchParams.get("q") ? [] : items,
      hasMore: false, nextCursor: "", categories: [] } };
  });
  try {
    const { page } = browser;
    await page.addInitScript(() => {
      const clocks = new Map<number, () => void>();
      let id = -1;
      window.setInterval = new Proxy(window.setInterval, {
        apply(start, receiver, args) {
          if (args[1] !== 1000 || typeof args[0] !== "function") return Reflect.apply(start, receiver, args);
          clocks.set(--id, args[0]);
          document.documentElement.dataset.resourceClocks = String(clocks.size);
          return id;
        },
      });
      window.clearInterval = new Proxy(window.clearInterval, {
        apply(stop, receiver, args) {
          if (!clocks.delete(args[0])) return Reflect.apply(stop, receiver, args);
          document.documentElement.dataset.resourceClocks = String(clocks.size);
        },
      });
      window.addEventListener("advance-card-clock", () => { for (const tick of clocks.values()) tick(); });
    });
    await page.setViewportSize({ width: 1440, height: 1550 });
    for (const reducedMotion of ["no-preference", "reduce"] as const) {
      await page.emulateMedia({ reducedMotion });
      await page.goto(fixture.origin + "/news");
      await page.getByRole("heading", { name: "Card 3" }).waitFor();
      assert.equal(await page.getByText("AA", { exact: true }).count(), 4);
      const active = () => page.locator("html").getAttribute("data-resource-clocks");
      if (reducedMotion === "no-preference") {
        await page.waitForFunction(() => document.documentElement.dataset.resourceClocks === "1");
        assert.equal(await active(), "1");
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.waitForFunction(() => document.documentElement.dataset.resourceClocks === "0");
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await page.waitForFunction(() => document.documentElement.dataset.resourceClocks === "1");
        await page.evaluate(() => dispatchEvent(new Event("advance-card-clock")));
        await page.getByText("BB", { exact: true }).first().waitFor();
        await page.waitForFunction(() => document.querySelectorAll("main a[href^='/news/']").length >= 4);
        assert.equal(await page.getByText("BB", { exact: true }).count(), 4);
        const last = page.getByText("BB", { exact: true }).last();
        await last.evaluate(el => new Promise<void>(resolve => {
          const card = el.closest("a")!;
          const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) { observer.disconnect(); resolve(); }
          });
          observer.observe(card);
          card.style.transition = "none";
          card.style.transform = "translateY(2000px)";
        }));
        await page.evaluate(() => dispatchEvent(new Event("advance-card-clock")));
        await page.getByText("AA", { exact: true }).first().waitFor();
        assert.equal(await page.getByText("AA", { exact: true }).count(), 3);
        assert.equal(await page.getByText("BB", { exact: true }).count(), 1);
        const search = page.locator('main input[type="search"]').first();
        await search.fill("empty");
        await search.press("Enter");
        await page.getByRole("heading", { name: "Card 3" }).waitFor({ state: "detached" });
        await page.waitForFunction(() => document.documentElement.dataset.resourceClocks === "0");
      } else {
        assert.equal(Number(await active()), 0);
        await page.evaluate(() => dispatchEvent(new Event("advance-card-clock")));
        assert.equal(await page.getByText("AA", { exact: true }).count(), 4);
      }
    }
  } finally { await browser.close(); }
});

test("resource properties display reported zero, fractional and missing values distinctly", async () => {
  const similarVersions: string[] = [];
  const browser = await controlled(({ path, url }) => {
    if (path === "/api/v1/mods/fixture-mod/content-sections") return { data: { items: [rootSection] } };
    if (/^\/api\/v1\/catalog\/resources\/resource0[12]\/versions$/.test(path)) return { data: { versions: [] } };
    if (path.startsWith("/api/v1/mods/fixture-mod/content-resources/") && !path.endsWith("/similar")) {
      const numeric = path.endsWith("/resource01");
      const resource = resourceSnapshot("minecraft.item", numeric ? { health: 0, armor: 0.5 } : {
        attributeModifiers: [{ modifiers: [{ name: "fixture:missing" }, { name: "fixture:zero", amount: 0, operation_id: 0 }] }],
      });
      if (numeric) Object.assign(resource.details[0], { schemaDefinition: { entryTypes: [{ code: "default", names: {}, groups: [{
        code: "numbers", names: { "en-US": "Reported numbers" }, fields: [
          { code: "health", names: { "en-US": "Reported health" }, format: "health" },
          { code: "armor", names: { "en-US": "Reported armor" }, format: "armor" },
        ],
      }] }] } });
      return { data: resource };
    }
    if (path.endsWith("/similar")) { similarVersions.push(url.searchParams.get("version") || ""); return { data: { items: [] } }; }
    if (path.startsWith("/api/v1/content-metrics/")) return { status: 404, error: "No metrics" };
    if (path.startsWith("/api/v1/comment-targets/")) return { data: { items: [], capabilities: { canCreate: false }, total: 0, nextCursor: "" } };
    if (path === "/api/v1/projects/follows" || url.pathname.endsWith("/follow")) return { data: { following: false } };
  });
  try {
    const { page } = browser;
    await page.goto(fixture.origin + "/mods/fixture-mod/resources/resource01?version=absent001");
    await page.getByText("This resource has no entry for the requested version.", { exact: true }).waitFor();
    assert.deepEqual(similarVersions, []);
    assert.equal(await page.getByRole("heading", { name: "Reported numbers" }).count(), 0);
    await page.getByRole("link", { name: /Fixture version/ }).click();
    await page.getByRole("heading", { name: "Reported numbers", exact: true }).waitFor();
    assert.equal(await page.getByText("Reported health", { exact: true }).locator("+ dd").innerText(), "0");
    assert.equal(await page.getByText("Reported armor", { exact: true }).locator("+ dd").innerText(), "0.5");
    await page.goto(fixture.origin + "/mods/fixture-mod/resources/resource02");
    await page.getByText("fixture:missing", { exact: true }).waitFor();
    assert.equal(await page.getByText("fixture:missing", { exact: true }).locator("+ span").innerText(), "Not provided · Not provided");
    assert.equal(await page.getByText("fixture:zero", { exact: true }).locator("+ span").innerText(), "0 · 0");
  } finally { await browser.close(); }
});
