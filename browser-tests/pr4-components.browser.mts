import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ProductionBrowserFixture } from "./fixture.mts";
import { mountComponents } from "./component-mount.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());
const translate = 'const t=k=>k;exports.useI18n=()=>({locale:"en-US",t});';
const i18nFiles = {
  provider: "app/_lib/i18n-provider.tsx", "./browser-storage.mts": "app/_lib/browser-storage.mts",
  "./locale-dictionaries.mts": "app/_lib/locale-dictionaries.mts", "./ui-locale.mts": "app/_lib/ui-locale.mts",
  "./i18n-message.mts": "app/_lib/i18n-message.mts", "./messages-with-fallback.ts": "app/_locales/messages-with-fallback.ts",
  "../_locales/zh-CN.ts": "app/_locales/zh-CN.ts", "../_locales/zh-TW.ts": "app/_locales/zh-TW.ts",
  "../_locales/en-US.ts": "app/_locales/en-US.ts", "../_locales/de.ts": "app/_locales/de.ts",
  "../_locales/es.ts": "app/_locales/es.ts", "../_locales/fr.ts": "app/_locales/fr.ts",
  "../_locales/ja.ts": "app/_locales/ja.ts", "../_locales/ru.ts": "app/_locales/ru.ts",
};
// Dictionary fallbacks import the same modules from within _locales.
const localeAliases = {
  "./en-US.ts": 'module.exports=require("../_locales/en-US.ts");',
  "./zh-CN.ts": 'module.exports=require("../_locales/zh-CN.ts");',
};

async function surface(cdnFailures = 0) {
  const browser = await fixture.page(() => undefined, cdnFailures ? { expectedFailures: [
    { method: "GET", path: "/t/c/font_123abc.js", status: "net::ERR_FAILED", count: cdnFailures },
  ] } : {});
  await browser.page.goto(fixture.origin + "/login");
  return browser;
}

test("StrictMode replays the real draft hook and restores the selected draft exactly once", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, {
      hook: "app/_lib/use-auto-draft.ts", "./auto-draft-save-state": "app/_lib/auto-draft-save-state.ts",
      "./auto-draft-recovery": "app/_lib/auto-draft-recovery.ts",
    }, {
      "./i18n-provider": translate, "../_lib/i18n-provider": translate,
      "next/navigation": 'exports.useSearchParams=()=>new URLSearchParams("draft=chosen");',
      "./auth": 'exports.useAuthSnapshot=()=>({generation:1,user:{id:"A"}});exports.captureAuthenticatedSession=()=>({isCurrent:()=>true});',
      "./draft-api": 'exports.loadUserDraft=(id,token,signal)=>{window.reads.push({id,signal});return window.pending.promise};',
    }, `
      window.pending=Promise.withResolvers();window.reads=[];window.restored=[];window.mounts=[];
      function Editor(){
        React.useLayoutEffect(()=>{window.mounts.push("setup");return ()=>window.mounts.push("cleanup")},[]);
        const [value,setValue]=React.useState({name:"initial"});
        const draft=require("hook").useAutoDraft({token:"cookie-session",draftKey:"editor",enabled:true,projectKey:"test",editUrl:"/edit",kind:"test",title:"Test",value,onRestore:v=>{window.restored.push(v);setValue(v)}});
        return h("output",null,draft.status+" "+value.name);
      }
      root.render(h(React.StrictMode,null,h(Editor)));
    `);
    await page.locator("#component-test output").waitFor().catch(async error => { throw new Error(await page.locator("#component-test").innerText(), { cause: error }); });
    assert.equal(await page.evaluate("window.reads.filter(read=>!read.signal.aborted).length"), 1);
    assert.deepEqual(await page.evaluate("window.mounts"), ["setup", "cleanup", "setup"]);
    await page.evaluate('window.pending.resolve({draftKey:"editor",payload:{name:"recovered"},updatedAt:"now"})');
    await page.getByText("restored recovered", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate("window.restored"), [{ name: "recovered" }]);
  } finally { await close(); }
});

test("disabled and concurrent comment attachments keep removals and admit one drop batch", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, { editor: "app/_components/comment-markdown-editor.tsx",
      "../_lib/comment-text-limit.mts": "app/_lib/comment-text-limit.mts" }, {
      "../_lib/i18n-provider": translate, "../_lib/use-textarea-selection": "exports.useTextareaSelection=()=>()=>{};",
      "./markdown-renderer": "exports.MarkdownRenderer=()=>null;", "./sticker-picker": "exports.StickerPicker=()=>null;",
      "../_lib/oss-upload": "exports.formatBytes=String;exports.uploadUserFileToOSS=f=>{window.uploads.push(f.name);return window.pending.promise.then(()=>({id:f.name[0],originalName:f.name,sizeBytes:4,contentType:'text/plain'}));};",
    }, `
      window.pending=Promise.withResolvers();window.uploads=[];window.changes=[];
      function Editor(){
        const [disabled,setDisabled]=React.useState(true),[attachments,change]=React.useState([{id:"A",name:"A.txt",sizeBytes:1,contentType:"text/plain"}]);
        return h(React.Fragment,null,h("button",{onClick:()=>setDisabled(false)},"Enable"),
          h(require("editor").CommentMarkdownEditor,{disabled,attachments,value:"",token:"t",onChange:()=>{},onError:message=>{throw Error(message)},onAttachmentsChange:next=>{window.changes.push(next.map(x=>x.id));change(next)}}));
      }
      root.render(h(Editor));
    `);
    const remove = page.getByRole("button", { name: "common.delete" });
    await remove.waitFor();
    assert(await remove.isDisabled());
    const drop = async (names: string[]) => page.evaluate(files => {
      const input = document.querySelector('input[type="file"]')!;
      for (const name of files) {
        const data = new DataTransfer(); data.items.add(new File(["test"], name, { type: "text/plain" }));
        input.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
      }
    }, names);
    await drop(["disabled.txt"]);
    assert.deepEqual(await page.evaluate("[window.uploads,window.changes]"), [[], []]);
    await page.getByRole("button", { name: "Enable" }).click();
    await drop(["B.txt", "C.txt"]);
    await remove.click();
    await page.evaluate('window.pending.resolve({id:"B",originalName:"B.txt",sizeBytes:4,contentType:"text/plain"})');
    await page.getByText("B.txt", { exact: true }).waitFor();
    await page.getByText("C.txt", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate("[window.uploads,window.changes]"), [["B.txt", "C.txt"], [[], ["B"], ["B", "C"]]]);
  } finally { await close(); }
});

test("iconfont script survives StrictMode cleanup and updates both consumers on load", async () => {
  const { page, close } = await surface(1);
  try {
    const url = "https://at.alicdn.com/t/c/font_123abc.js";
    const integrity = "sha384-" + "A".repeat(64);
    const release = Promise.withResolvers<void>();
    await page.route(url, async route => { await release.promise; await route.abort().catch(() => {}); });
    try {
      await mountComponents(page, { icons: "app/_components/iconfont.tsx", "../_lib/iconfont-url.mts": "app/_lib/iconfont-url.mts" }, {}, `
        const {IconfontLoader,IconFont}=require("icons");window.notices=0;
        addEventListener("mcmods-iconfont-change",()=>window.notices++);
        function Icons(){return h(React.Fragment,null,h(IconfontLoader,{symbolUrl:${JSON.stringify(url)},integrity:${JSON.stringify(integrity)}}),h(IconFont,{name:"ok",fallback:"first"}),h(IconFont,{name:"ok",fallback:"second"}));}
        window.show=()=>root.render(h(React.StrictMode,null,h(Icons))); window.show();
      `);
      await page.getByText("first", { exact: true }).waitFor();
      const script = page.locator("script[data-mcmods-iconfont]");
      await script.waitFor({ state: "attached" });
      assert.equal(await script.count(), 1);
      await script.evaluate(node => { const symbol = document.createElementNS("http://www.w3.org/2000/svg","symbol");symbol.id="icon-ok";document.body.append(symbol);node.dispatchEvent(new Event("load")); });
      await page.waitForFunction("document.querySelectorAll('use[href=\"#icon-ok\"]').length === 2");
      assert.equal(await page.evaluate("window.notices"), 1);
      const aborted = page.waitForEvent("requestfailed", request => request.url() === url);
      release.resolve();
      await aborted;
    } finally { release.resolve(); }
  } finally { await close(); }
});

test("actual i18n provider validates persisted overrides against own dictionary keys and interpolates once", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, i18nFiles, localeAliases, `
      const {I18nProvider,useI18n}=require("provider");
      const messages=Object.assign(Object.create({inherited:"hidden"}),{valid:"Original {who}",missing:"Base {who}",extra:"Extra",blank:"Blank",numeric:"Number"});
      const values={valid:"Override {who}",missing:"No parameter",extra:"Extra {unused}",blank:" ",numeric:7,unknown:"unlisted",inherited:"bad"};
      for(const [key,value] of Object.entries(values)) if(typeof value==="string") localStorage.setItem("mcmods-i18n-overrides:en-US:"+key,value);
      function Samples(){const {t}=useI18n();return h("output",null,Object.keys(values).map(k=>t(k,{who:"$&{who}"})).join("|"));}
      root.render(h(I18nProvider,{initialLocale:"en-US",initialMessages:messages},h(Samples)));
    `);
    await page.getByText("Override $&{who}|Base $&{who}|Extra|Blank|Number|unknown|inherited", { exact: true }).waitFor();
  } finally { await close(); }
});

test("late rating summary for target A leaves B's visible score intact", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, { rating: "app/_components/rating-panel.tsx" }, {
      "../_lib/navigation": "exports.loginReturnHref=()=>'/login';", "./picker-dialog": "", "next/image": "", "next/link": "", "../_lib/i18n-provider": translate,
      "../_lib/auth": 'exports.useAuthSnapshot=()=>({ready:true,user:{id:"viewer"},token:"cookie-session"});',
      "../_lib/rating-api": 'exports.getRatingSummary=(_,id)=>{window.requested.push(id);return id==="A"?window.pending.promise:Promise.resolve(window.summary(4.5));};',
    }, `
      window.requested=[];window.pending=Promise.withResolvers();
      window.summary=overallAverage=>({overallAverage,ratingCount:1,heatScore:0,engagement:{views:0,favorites:0,downloads:0,comments:0},dimensions:[]});
      window.show=id=>root.render(h(require("rating").RatingPanel,{targetId:id,targetName:id,targetType:"mod"}));window.show("A");
    `);
    await page.waitForFunction(() => (window as Window & {requested?: string[]}).requested?.length === 1);
    await page.evaluate('window.show("B")');
    await page.getByText("4.5", { exact: true }).waitFor();
    await page.evaluate("window.pending.resolve(window.summary(1.2))");
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await page.getByText("1.2", { exact: true }).count(), 0);
    assert.equal(await page.getByText("4.5", { exact: true }).count(), 1);
  } finally { await close(); }
});

for (const operation of ["read", "follow", "block"]) test("public profile ignores late " + operation + " after switching targets", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, { profile: "app/_components/user-profile.tsx", "./use-section-data": "app/_components/use-section-data.ts" }, {
      "./section-status": "exports.SectionStatus=()=>null;",
      "next/link": 'module.exports="a";', "next/navigation": "exports.useSearchParams=()=>new URLSearchParams();",
      "../_lib/i18n-provider": translate, "../_lib/auth": 'exports.useAuthSnapshot=()=>({ready:true,user:{id:"viewer"},token:"session"});',
      "../_lib/api": "exports.apiRequest=url=>{window.writes.push(url);return window.pending.promise;};",
      "../_lib/user-api": 'exports.loadPublicUserProfile=id=>{window.reads.push(id);return id==="A" && window.op==="read"?window.pending.promise:Promise.resolve(window.record(id));};',
      "../_lib/skin-api": "exports.loadPublicPlayerProfiles=async()=>[];", "./user-home": "", "./skin-preview": "",
      "./user-profile-overview": "exports.UserProfileOverview=()=>null;", "./user-avatar": "exports.UserAvatar=()=>null;",
      "./unified-report-dialog": "exports.UnifiedReportButton=()=>null;",
    }, `
      window.pending=Promise.withResolvers();window.reads=[];window.writes=[];window.op=${JSON.stringify(operation)};
      window.record=id=>({id,username:"Profile "+id,createdAt:"2026-01-01",followers:0,following:0,blocked:0,isFollowing:false,isBlocked:false,canFollow:id==="A",canBlock:id==="A"});
      window.show=id=>root.render(h(require("profile").UserProfile,{userId:id}));window.show("A");
    `);
    if (operation === "read") {
      await page.waitForFunction(() => (window as Window & {reads?: string[]}).reads?.length === 1);
    } else {
      if (operation === "block") page.once("dialog", dialog => dialog.accept());
      await page.locator("#component-test button").filter({ hasText: new RegExp("^user\\." + operation + "$") }).click();
    }
    await page.evaluate('window.show("B")');
    await page.getByRole("heading", { name: "Profile B" }).waitFor();
    await page.evaluate('window.pending.resolve(window.op==="read"?window.record("A"):{following:true,blocked:true})');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await page.evaluate("window.reads"), ["A","B"]);
    assert.deepEqual(await page.evaluate("window.writes"), operation === "read" ? [] : ["/api/v1/users/A/" + operation]);
    assert(await page.locator("#component-test button").filter({ hasText: /^user\.follow$/ }).isDisabled());
    assert.equal(await page.getByRole("heading", { name: "Profile A" }).count(), 0);
  } finally { await close(); }
});

test("loot table DOM links a valid detail path or encoded canonical identity and renders unsafe entries as text", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, { loot: "app/_components/mod-resource-components.tsx", "../_lib/mod-definition.mts": "app/_lib/mod-definition.mts",
      "../_lib/api-normalizers.ts": "app/_lib/api-normalizers.ts", "./api-normalizers.ts": "app/_lib/api-normalizers.ts",
      "../_lib/loot-table-model": "app/_lib/loot-table-model.ts", "../_lib/navigation": "app/_lib/navigation.ts",
    }, { "next/image": "", "next/link": 'module.exports="a";', "../_lib/i18n-provider": translate, "../_lib/auth": "",
      "../_lib/mod-export-api": "exports.minecraftLocale=id=>id;", "../_lib/content-language": 'exports.localizedCatalogResourceName=()=>"";',
      "../_lib/global-catalog-api": "", "./resource-icons": "exports.SectionResourceIcon=()=>null;", "../_lib/recipe-slot-amount.mts": "", "./recipe-resource-slot": "", "./unified-recipe-card": "", "./recipe-edit-link": "", "./rotating-resource": "",
    }, `
      const sources={direct:{detailUrl:"/mods/one/resources/x"}, encoded:{detailUrl:"https://example.invalid",sourceModSiteId:"a/b",sourceVersionPublicId:"v 1",publicId:"res?"}};
      ["/%2foutside.test","//outside.test","https://outside.test/x","javascript:void(0)",""].forEach((detailUrl,i)=>sources["plain"+i]={detailUrl});
      const entries=Object.keys(sources).map(name=>({name,type:"minecraft:item"}));
      root.render(h(require("loot").ModLootTableView,{data:{pools:[{entries}],resourceSources:sources}}));
    `);
    const cards = page.locator("#component-test article");
    await cards.first().waitFor();
    for (const [id, url] of [["direct","/mods/one/resources/x"],["encoded","/mods/a%2Fb/resources/res%3F?version=v%201"]]) {
      assert.equal(await cards.locator("a").filter({ hasText: id }).getAttribute("href"), url);
    }
    for (let index = 0; index < 5; index++) await cards.locator("strong").getByText("plain" + index, { exact: true }).or(cards.locator("strong").filter({ hasText: "plain" + index })).first().waitFor();
    assert.equal(await cards.locator("a").count(), 2);
  } finally { await close(); }
});

test("failed skin and block renderer constructors release owned resources and leave navigation usable", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, { skin: "components/minecraft-skin/SkinViewerCanvas.tsx", block: "components/mcmods-exporter/BlockModelCanvas.tsx",
      "@/lib/mcmods-exporter/renderer/renderFrames.mts": "lib/mcmods-exporter/renderer/renderFrames.mts", "@/app/_lib/skin-texture-access.mts": "app/_lib/skin-texture-access.mts",
      "./deployment-env.mts": "app/_lib/deployment-env.mts",
    }, { "@/app/_lib/i18n-provider": translate, "three/examples/jsm/controls/OrbitControls.js": "",
      "@/lib/mcmods-exporter/renderer": "exports.buildMinecraftBlockModel=async()=>({traverseVisible(visit){visit(new (require(\"three\").Mesh)())},getObjectByProperty(){return true}});exports.disposeStructureGroup=()=>window.disposed++;",
      three: 'exports.Mesh=class {geometry={getAttribute(){return {count:3}}}};exports.Scene=class {};exports.PerspectiveCamera=class {position={set(){}}};exports.WebGLRenderer=class {constructor(){window.constructed++;throw Error("Controlled WebGL failure")}};',
    }, `
      window.disposed=0;window.constructed=0;
      root.render(h(React.Fragment,null,h("a",{href:"#after-preview"},"Continue"),h(require("skin").SkinViewerCanvas,{}),h(require("block").BlockModelCanvas,{assetSource:{},blockId:"stone"})));
    `);
    await page.getByText("preview.model", { exact: true }).waitFor();
    await page.getByText("skins.previewLoadFailed", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate("[window.constructed,window.disposed]"), [2,1]);
    await page.getByRole("link", { name: "Continue",exact:true }).click();
    assert.equal(new URL(page.url()).hash, "#after-preview");
  } finally { await close(); }
});

test("a late public log metadata read cannot replace the selected share code", async () => {
  const {page,close}=await surface();
  try {
    await mountComponents(page,{share:"app/_components/log-share-viewer.tsx"},{
      "next/link":'module.exports="a";',"../_lib/auth":'exports.useAuthSnapshot=()=>({ready:true});',"../_lib/i18n-provider":translate,
      "./missing-page":'exports.MissingPage=({title})=>require("react").createElement("h1",null,title);',
      "../_lib/log-share-api":'exports.loadPublicLogShare=id=>{window.codes.push(id);return id==="A"?window.old.promise:Promise.resolve(window.record(id));};exports.loadPublicLogShareEntry=async()=>({text:"B chunk",characterOffset:0});',
    },`
      window.old=Promise.withResolvers();window.codes=[];
      window.record=id=>({title:"Share "+id,createdAt:"2026-01-01",expiresAt:"2027-01-01",entries:[{index:0,name:"Entry",lineCount:1,byteSize:7}]});
      window.show=id=>root.render(h(require("share").LogShareViewer,{code:id}));window.show("A");
    `);
    await page.waitForFunction(()=>Reflect.get(window,"codes")?.length===1);
    await page.evaluate('window.show("B")');
    await page.getByText("B chunk",{exact:true}).waitFor();
    await page.evaluate('window.old.resolve(window.record("A"))');
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    assert.equal(await page.getByRole("heading",{name:"Share B"}).count(),1);
    assert.equal(await page.getByRole("heading",{name:"Share A"}).count(),0);
    assert.deepEqual(await page.evaluate("window.codes"),["A","B"]);
  } finally {await close();}
});

test("real locale dictionaries render compressed version groups, manual resource validation and inherited messages", async () => {
  const {page,close}=await surface();
  try {
    await mountComponents(page,{
      ...i18nFiles,
      picker:"app/_components/minecraft-version-picker.tsx",resource:"app/_components/editor/resource-picker-dialog.tsx",
      "../_lib/minecraft-version-selection.mts":"app/_lib/minecraft-version-selection.mts","../../_lib/resource-selection.mts":"app/_lib/resource-selection.mts",
      "./catalog-resource-identifiers.ts":"app/_lib/catalog-resource-identifiers.ts",
    },{
      ...localeAliases,
      "../_lib/i18n-provider":'module.exports=require("provider");',"../../_lib/i18n-provider":'module.exports=require("provider");',
      "../_lib/minecraft-version-api":"exports.getCachedMinecraftVersionConfig=()=>undefined;exports.subscribeMinecraftVersions=()=>()=>{};",
      "../../_lib/content-language":"","../../_lib/editor-api":"","../../_lib/catalog-resource-identifiers":'module.exports=require("./catalog-resource-identifiers.ts");',"./selected-resource-list":"",
    },`
      const {I18nProvider,useI18n}=require("provider"),load=async()=>({items:[],total:0});
      const versions=["alpha","beta"].map(code=>({code,type:"legacy"}));
      function Controls(){
        const {locale,setLocale,t}=useI18n();window.selectLocale=setLocale;
        return h(React.Fragment,null,h("output",{id:"localized"},t("admin.ai.noUsableTranslations")),
          h(require("picker").MinecraftVersionPicker,{values:["alpha","beta"],config:{versions,loaders:[]},onChange:()=>{}}),
          h(require("resource").ResourcePickerDialog,{open:true,value:[],selected:[],allowUnresolved:true,onClose:()=>{},onConfirm:()=>{},loadPage:load}));
      }
      // Keep the inheritance case separate from the now complete production bundle.
      const en=require("./en-US.ts").default, ja=require("../_locales/ja.ts").ownMessages;
      const partial=require("./messages-with-fallback.ts").messagesWithFallback(en,{
        admin:{ai:{cancelTask:ja.admin.ai.cancelTask}},
      });
      function Inherited(){
        const {t}=useI18n();
        return h("output",{id:"inherited"},t("admin.ai.noUsableTranslations")," ",t("admin.ai.cancelTask"));
      }
      root.render(h(React.Fragment,null,
        h(require("provider").RouteBundleContext.Provider,{value:{initial:"admin",current:"admin"}},
          h(I18nProvider,{initialLocale:"en-US",initialMessages:en},h(Controls))),
        h(I18nProvider,{initialLocale:"ja-JP",initialMessages:partial},h(Inherited))));
    `);
    await page.waitForFunction(() => !!document.getElementById("component-test")?.textContent);
    assert.doesNotMatch((await page.locator("#component-test").innerText()).slice(0, 300), /Error:/);
    const version=page.locator('#component-test button[aria-haspopup="dialog"]');
    await version.waitFor({state:"attached"});
    assert.match(await version.innerText(),/Legacy versions/);
    const dialog=page.getByRole("dialog");
    await dialog.getByRole("button",{name:/not found|not listed|cannot find|can't find/i}).click();
    await dialog.getByPlaceholder("namespace:identifier").fill("bad id!");
    await dialog.getByText("Invalid resource ID",{exact:true}).waitFor();
    await page.evaluate('window.selectLocale("zh-CN")');
    await dialog.getByText("ID 格式无效",{exact:true}).waitFor();
    assert.match(await version.innerText(),/远古版本/);
    await page.evaluate('window.selectLocale("ja-JP")');
    await page.waitForFunction(()=>document.documentElement.lang==="ja-JP");
    await dialog.getByText("ID の形式が無効です",{exact:true}).waitFor();
    assert.match(await version.innerText(),/旧バージョン/);
    assert.equal(await page.locator("#localized").innerText(),"未翻訳の項目があります。有効な訳文を取得できなかったため、再試行してください。");
    await page.locator("#inherited").filter({hasText:/No usable translation was returned/}).waitFor();
    assert.match(await page.locator("#inherited").innerText(),/No usable translation was returned/);
    assert.match(await page.locator("#inherited").innerText(),/タスクをキャンセル/);
  } finally {await close();}
});

test("an old profile cannot dispatch a signature or avatar link in the interval before layout cleanup", async () => {
  const {page,close}=await surface();
  try {
    const leaves=Object.fromEntries([
      ["./user-economy-panel","UserEconomyPanel"],["./user-player-profiles-panel","UserPlayerProfilesPanel"],["./content-language-preferences","ContentLanguagePreferences"],
      ["./connected-accounts","ConnectedAccounts"],
      ["./timezone-picker","TimezonePicker"],["./user-comment-watches-panel","UserCommentWatchesPanel"],["./user-drafts-panel","UserDraftsPanel"],
      ["./user-profile-overview","UserProfileOverview"],["./user-avatar","UserAvatar"],["./user-statistics-panel","UserStatisticsPanel"],
      ["./favorite-collections-panel","FavoriteCollectionsPanel"],["./user-files-panel","UserFilesPanel"],["./project-follows-panel","ProjectFollowsPanel"],
    ].map(([key,name])=>[key,"exports."+name+"=()=>null;"]));
    await mountComponents(page,{ home:"app/_components/user-home.tsx","./user-settings-panel":"app/_components/user-settings-panel.tsx","./use-section-data":"app/_components/use-section-data.ts","./use-owned-file-upload":"app/_components/use-owned-file-upload.ts",
      "./editor/use-editor-write":"app/_components/editor/use-editor-write.ts","../_lib/username-validation":"app/_lib/username-validation.ts",
    },{ ...leaves,"./section-status":"exports.SectionStatus=()=>null;","next/link":'module.exports=({scroll,onNavigate,...props})=>require("react").createElement("a",props);',"next/navigation":'exports.useRouter=()=>({});exports.useSearchParams=()=>new URLSearchParams("section=settings");',
      "../_lib/i18n-provider":translate,"../_lib/favorite-api":"","../_lib/verified-session-write":"",
      "../_lib/auth":'exports.useAuthSnapshot=()=>({ready:true,user:{id:"A",username:"A"},token:"cookie-session",generation:1});exports.captureAuthenticatedSession=()=>({isCurrent:()=>window.owner==="A"});exports.updateAuthProfile=()=>window.publications++;',
      "../_lib/oss-upload":'exports.uploadUserFileToOSS=()=>{window.uploads++;return window.upload.promise;};exports.formatBytes=String;',
      "../_lib/api":'exports.apiRequest=async(path,options)=>{if(options?.method==="PUT") {window.writes.push(JSON.parse(options.body));return window.profile;}return path.endsWith("profile-settings")?window.profile:path.endsWith("overview")?null:{};};',
    },`
      window.owner="A";window.writes=[];window.uploads=0;window.publications=0;window.upload=Promise.withResolvers();
      window.profile={username:"First",publicId:"A",signature:"old",signatureMaxBytes:1000,canUpdateAvatar:true,timezone:"UTC",publicCardStatSlots:[],cardStatisticOptions:[]};
      root.render(h(require("home").UserHome));
    `);
    const host=page.locator("#component-test"), file=host.locator('input[type="file"]'), signature=host.locator("#profile-signature");
    await signature.fill("Local signature");
    const save=signature.locator("..").getByRole("button").last();
    await file.setInputFiles({name:"avatar.jpg",mimeType:"image/jpeg",buffer:Buffer.from("synthetic")});
    await page.waitForFunction(()=>Reflect.get(window,"uploads")===1);
    await page.evaluate('window.owner="B";window.upload.resolve({id:"A-file"})');
    await page.waitForFunction(()=>!document.querySelector<HTMLInputElement>('#component-test input[type="file"]')?.disabled);
    await save.click();
    assert.deepEqual(await page.evaluate("[window.writes,window.publications]"),[[],0]);
    await page.evaluate('window.owner="A";window.upload=Promise.resolve({id:"verified-file"});window.upload={promise:window.upload}');
    await file.setInputFiles({name:"valid.jpg",mimeType:"image/jpeg",buffer:Buffer.from("valid")});
    await page.waitForFunction(()=>Reflect.get(window,"publications")===1);
    assert.deepEqual(await page.evaluate("window.writes"),[{avatarFileId:"verified-file"}]);
  } finally {await close();}
});

test("iconfont retries CDN failures, keeps SRI and stops after the third failure", async () => {
  const { page, close } = await surface(3);
  try {
    let requests = 0;
    const url = "https://at.alicdn.com/t/c/font_123abc.js";
    await page.route(url, async route => {
      requests++;
      assert.equal(await page.locator("script[data-mcmods-iconfont]").getAttribute("integrity"), "sha384-" + "A".repeat(64));
      assert.equal(await page.locator("script[data-mcmods-iconfont]").getAttribute("crossorigin"), "anonymous");
      await route.abort();
    });
    await mountComponents(page, { icons: "app/_components/iconfont.tsx", "../_lib/iconfont-url.mts": "app/_lib/iconfont-url.mts" }, {}, `
      const {IconfontLoader}=require("icons");
      root.render(h(IconfontLoader,{symbolUrl:"https://at.alicdn.com/t/c/font_123abc.js", integrity:"sha384-" + "A".repeat(64)}));
    `);
    await page.waitForTimeout(3800);
    assert.equal(requests, 3);
    assert.equal(await page.locator("script[data-mcmods-iconfont]").count(), 0);
  } finally { await close(); }
});

test("page feedback exposes the stage and bounded progress to assistive technology", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, { feedback: "app/_components/page-feedback.tsx" }, {
      "../_lib/i18n-provider": translate, "next/link": "module.exports='a';",
      "next/navigation": "module.exports={};", "../_lib/navigation": "module.exports={};",
    }, `
      const {PageFeedback}=require("feedback");
      root.render(h(PageFeedback,{title:"Preparing files",progress:75}));
    `);
    const bar = page.getByRole("progressbar", { name: "Preparing files" });
    assert.equal(await bar.getAttribute("value"), "75");
    assert.equal(await bar.getAttribute("max"), "100");
    assert.equal(await page.getByRole("heading", { name: "Preparing files" }).getAttribute("aria-live"), "polite");
  } finally { await close(); }
});
