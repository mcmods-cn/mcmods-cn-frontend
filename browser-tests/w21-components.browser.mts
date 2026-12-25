import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { loadLocaleDictionary } from "../app/_lib/locale-dictionaries.mts";
import { mountComponents } from "./component-mount.mts";
import { ProductionBrowserFixture } from "./fixture.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());

const i18n = `const messages=${JSON.stringify((await loadLocaleDictionary("en-US")).default)};
const t=(key,params={})=>String(key.split(".").reduce((node,k)=>node?.[k],messages)??key).replace(/\\{(\\w+)\\}/g,(_,k)=>params[k]??k);
exports.useI18n=()=>({locale:window.uiLocale||"en-US",t});exports.supportedLocales=[{code:"en-US",label:"English"},{code:"zh-CN",label:"中文"}];`;
const common = {
  "../_lib/i18n-provider": i18n,
  "../../_lib/i18n-provider": i18n,
  "next/link": 'module.exports="a";',
  "next/image": 'module.exports="img";',
};
async function surface() {
  const browser = await fixture.page(() => undefined, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await browser.page.goto(fixture.origin + "/login");
  await browser.page.addStyleTag({ content: "body > :not(#component-test,dialog) { display:none!important }" });
  return browser;
}

const auth =
  'exports.useAuthSnapshot=()=>({user:{id:"viewer"},token:"viewer-token",generation:1,ready:true});exports.hasPermission=()=>true;';
const api = "exports.ApiError=class extends Error{};exports.apiRequest=(...args)=>window.request(...args);";
const errors = "exports.apiErrorMessage=e=>e.message;";
const status = "exports.LocalizationStatusBadge=()=>null;";
test("M-745 M-1416 M-1688 project pagination retries only the failed cursor and late pages respect completed row actions", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(
      page,
      {
        panel: "app/_components/project-follows-panel.tsx",
        "../_lib/project-follow-pagination": "app/_lib/project-follow-pagination.ts",
        "./append-unique-page.mts": "app/_lib/append-unique-page.mts",
      },
      {
        ...common,
        "../_lib/auth": auth,
        "../_lib/project-follow-api": `
 exports.loadFollowedProjects=async(token,q,type,cursor)=>{
 window.reads.push(cursor);
 if(!cursor)return {items:[window.row("one"),window.row("two")],hasMore:true,nextCursor:"next"};
 if(window.reads.length===2)throw Error("Page unavailable");
 return new Promise(resolve=>window.finishPage=()=>resolve({items:[window.row("one"),window.row("two"),window.row("three")]}))};
 exports.unfollowProject=async()=>{};
 exports.setProjectFollowNotifications=async()=>new Promise(resolve=>window.finishRow=()=>resolve({notificationsEnabled:true}));`,
      },
      `window.reads=[];window.row=id=>({id,name:id,notificationsEnabled:false,type:"minecraft_server",url:"/servers/"+id,updatedAt:"2026-12-01T00:00:00Z"});
 root.render(h(require("panel").ProjectFollowsPanel,{token:"viewer-token"}));`,
    );
    const panel = page.locator("#component-test");
    const row = (id: string) => panel.locator("article").filter({ hasText: id });
    await panel.getByRole("button", { name: "Load more", exact: true }).click();
    await panel.getByRole("button", { name: "Retry" }).click();
    await page.waitForFunction(() => "finishPage" in window);
    const toggle = row("one").getByRole("checkbox", { name: "Update notifications" });
    await toggle.click();
    assert(await toggle.isDisabled());
    assert(await row("two").getByRole("button", { name: "Unfollow" }).isEnabled());
    await row("two").getByRole("button", { name: "Unfollow" }).click();
    await row("two").waitFor({ state: "detached" });
    await page.evaluate("window.finishRow()");
    await page.waitForFunction(() => document.querySelector("#component-test article input:checked"));
    await page.evaluate("window.finishPage()");
    await row("three").waitFor();
    assert(await toggle.isChecked());
    assert.equal(await row("two").count(), 0);
    assert.match(await row("one").innerText(), /Minecraft server/);
    assert.deepEqual(await page.evaluate("window.reads"), ["", "next", "next"]);
  } finally {
    await close();
  }
});
test("M-1648 M-1686 M-1324 changing a saved preference clears success, unbound language controls and mixed drops are accessible", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(
      page,
      {
        prefs: "app/_components/content-language-preferences.tsx",
        zone: "app/_components/file-drop-zone.tsx",
        switcher: "app/_components/editor/content-language-switcher.tsx",
      },
      {
        ...common,
        "../_lib/auth": auth,
        "../_lib/api-error.mts": errors,
        "./localization-status-badge": status,
        "../../_lib/content-language":
          "exports.findLocalizationVersion=()=>null;exports.toEditableContentLanguage=x=>x;",
        "../_lib/content-language-api": `const settings={editableLocales:["en-US","zh-CN"],primaryLocale:"en-US",secondaryLocale:"zh-CN"};
 exports.loadContentLanguageSettings=async()=>settings;exports.saveContentLanguageSettings=async(primaryLocale,secondaryLocale)=>({...settings,primaryLocale,secondaryLocale});`,
        "./minecraft-language-picker": `exports.MinecraftLanguagePicker=({values,onChange,disabled})=>require("react").createElement("button",{disabled,onClick:()=>onChange([values[0]==="ja-JP"?"en-US":"ja-JP"])},values[0]);`,
      },
      `root.render(h(React.Fragment,null,h(require("prefs").ContentLanguagePreferences,{token:"viewer-token"}),
 h(require("zone").FileDropZone,{title:"Files",hint:"ZIP",accept:".zip",multiple:true,onFiles:files=>window.accepted=files.map(f=>f.name)}),
 h(require("switcher").ContentLanguageSwitcher,{defaultLocale:"en-US",value:"en-US",versions:[],onChange:()=>{}})));`,
    );
    const host = page.locator("#component-test");
    await host.getByRole("button", { name: "en-US", exact: true }).click();
    await host.locator(".button-primary").click();
    await host.getByText(/preferences saved/).waitFor();
    await host.getByRole("button", { name: "ja-JP" }).click();
    await host.getByText("Unsaved changes", { exact: true }).waitFor();
    assert.equal(await host.getByText(/preferences saved/).count(), 0);
    assert.equal(await host.getByRole("tab").count(), 2);
    assert.equal(await host.getByRole("tab", { name: /^English/ }).getAttribute("aria-selected"), "true");
    await host
      .locator("input[type=file]")
      .setInputFiles(
        ["archive.zip", "notes.txt"].map((name) => ({
          name,
          mimeType: "application/octet-stream",
          buffer: Buffer.from("example"),
        })),
      );
    await host.getByText(/notes.txt.*Unsupported format/).waitFor();
    assert.deepEqual(await page.evaluate("window.accepted"), ["archive.zip"]);
  } finally {
    await close();
  }
});
test("M-716 M-1083 translation defers resolution until preferences arrive and backs off after temporary status failures", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(
      page,
      { translation: "app/_components/editor/content-translation-control.tsx" },
      {
        ...common,
        "../../_lib/auth": auth,
        "../../_lib/api": api,
        "./localization-status-badge": status,
        "../../_lib/content-language-api": `exports.contentLanguages=()=>new Promise(resolve=>window.resume=()=>resolve({primaryLocale:"zh-CN",secondaryLocale:"en-US"}));`,
        "../../_lib/editor-api": `exports.loadResolvedContent=async(id,first,second)=>{
 window.reads.push([id,first,second]);return {requestedLocale:first,resolvedLocale:first,editableLocales:[first],translation:window.reads.length===1?{status:"queued",taskId:"job1"}:{status:"ready"}}};
 exports.loadContentTranslationTask=async id=>{window.polls.push([id,Date.now()]);if(window.polls.length===1)throw new Error("Temporary failure");return {status:"completed"}};`,
      },
      `window.reads=[];window.polls=[];root.render(h(require("translation").ContentTranslationControl,{publicId:"entry"}));`,
    );
    await page.waitForFunction(() => "resume" in window);
    assert.deepEqual(await page.evaluate("window.reads"), []);
    await page.evaluate("window.resume()");
    await page.getByText(/Progress unavailable/).waitFor();
    await page.waitForFunction(() => Reflect.get(window, "reads").length === 2, undefined, { timeout: 8000 });
    assert.deepEqual(await page.evaluate("window.reads"), [
      ["entry", "zh-CN", "en-US"],
      ["entry", "zh-CN", "en-US"],
    ]);
    assert(await page.evaluate("window.polls[1][1]-window.polls[0][1]>=3400"));
    assert.deepEqual(await page.evaluate("window.polls.map(p=>p[0])"), ["job1", "job1"]);
  } finally {
    await close();
  }
});
test("M-667 M-1334 M-709 M-1415 M-744 stale locks are isolated and retries for metrics and follows keep the correct owner", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(
      page,
      {
        lock: "app/_components/review-edit-lock.tsx",
        follow: "app/_components/project-follow-button.tsx",
        metrics: "app/_components/content-metrics-panel.tsx",
      },
      {
        ...common,
        "../_lib/auth": auth,
        "../_lib/api": api,
        "../_lib/api-error.mts": errors,
        "next/navigation":
          "exports.usePathname=()=>'/plugins/sample';exports.useSearchParams=()=>new URLSearchParams();",
        "../_lib/project-follow-api": `exports.loadProjectFollowStatus=async()=>{if(++window.follows===1)throw Error("Failed");return {followed:false}};exports.followProject=async()=>({followed:true});`,
        "../_lib/content-metrics-api": `exports.recordContentMetricView=async()=>{window.views++};
 exports.getContentMetrics=async(id,locale)=>{window.locales.push(locale);if(window.locales.length===1)throw Error("Failed");
 return {statisticsAsOf:"2026-12-01T00:00:00Z",createdAt:"2026-11-20T00:00:00Z",editCount:3,directViews:163,childViews:10,totalViews:173,recentEditors:[],editors:[],developers:[],tutorials:[],issues:[],news:[],discussions:[]}};`,
      },
      `window.locales=[];window.follows=window.views=window.locks=0;
 window.request=async path=>{if(++window.locks===1)throw Error("Lock failed");if(path.endsWith("/two"))return new Promise(resolve=>window.unlock=()=>resolve({locked:false}));return {locked:false}};
 window.render=id=>root.render(h(React.Fragment,null,
 h("div",{id:"lock"},h(require("lock").ReviewLockGate,{entityType:"plugin",publicId:id,returnHref:"/plugins"},"editor "+id)),
 h("div",{id:"follow"},h(require("follow").ProjectFollowButton,{publicId:"entry"})),
 h("div",{id:"metrics"},h(require("metrics").ContentMetricsPanel,{publicId:"entry"}))));
 window.render("one");`,
    );
    for (const id of ["lock", "follow", "metrics"])
      await page
        .locator("#" + id)
        .getByRole("button", { name: "Retry" })
        .click();
    await page.getByText("editor one").waitFor();
    await page.locator("#follow").getByRole("button", { name: "Follow", exact: true }).click();
    await page.locator("#follow button[aria-pressed=true]").waitFor();
    await page.locator("#metrics h2").waitFor();
    await page.evaluate("window.uiLocale='zh-CN';window.render('two')");
    await page.waitForFunction(() => "unlock" in window && Reflect.get(window, "locales").length === 3);
    assert(
      !(await page
        .locator("#lock")
        .getByText(/editor/)
        .count()),
    );
    await page.evaluate("window.unlock()");
    await page.getByText("editor two").waitFor();
    assert.equal(await page.evaluate("window.follows"), 2);
    assert.equal(await page.evaluate("window.views"), 1);
    assert.deepEqual(await page.evaluate("window.locales"), ["en-US", "en-US", "zh-CN"]);
  } finally {
    await close();
  }
});
