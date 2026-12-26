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
exports.useI18n=()=>({locale:"en-US",t});`;
const common = {
  "../_lib/i18n-provider": i18n,
  "../../_lib/i18n-provider": i18n,
  "next/link": 'module.exports="a";',
  "next/image": 'module.exports=({unoptimized, ...props})=>require("react").createElement("img",props);',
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

test("M-194 M-1600 unchanged catalog references survive slow and failed hydration, Enter and Escape keep focus inside the picker", async () => {
  const { page, close } = await surface();
  try {
    const api = `exports.catalogResourceIconURL=()=>"";
    exports.loadCatalogResourcePresentation=()=>{window.reads++;return new Promise(()=>{});};
    exports.loadCatalogResources=async()=>({items:[],total:0,limit:40,offset:0});
    exports.loadCatalogResourcePresentations=()=>window.fail ? Promise.reject(Error("Hydration failed")) : new Promise(()=>{});`;
    await mountComponents(
      page,
      {
        icon: "app/_components/catalog-resource-icon.tsx",
        "../_lib/sticker-catalog-cache.mts": "app/_lib/sticker-catalog-cache.mts",
        "./editor/resource-picker-dialog": "app/_components/editor/resource-picker-dialog.tsx",
        "./editor/selected-resource-list": "app/_components/editor/selected-resource-list.tsx",
        "./selected-resource-list": "app/_components/editor/selected-resource-list.tsx",
        "../../_lib/content-language": "app/_lib/content-language.ts",
        "./ui-locale.mts": "app/_lib/ui-locale.mts",
        "../../_lib/resource-selection.mts": "app/_lib/resource-selection.mts",
        "./catalog-resource-identifiers.ts": "app/_lib/catalog-resource-identifiers.ts",
        "../../_lib/catalog-resource-identifiers": "app/_lib/catalog-resource-identifiers.ts",
      },
      { ...common, "../_lib/editor-api": api, "../../_lib/editor-api": api },
      `
      window.reads=0;window.confirmed=[];
      const Icon=require("icon").CatalogResourceIconPicker;
      function Wrapper(){
        const [version,update]=React.useState(0);
        return h(React.Fragment,null,h(Icon,{token:"token",fallbackName:"Test icon",value:"catalog:abc",
          onChange:value=>{window.confirmed.push(value);update(v=>v+1);}}),h("output",null,version));
      }
      root.render(h(Wrapper));
    `,
    );
    const open = page.getByRole("button", { name: "Select", exact: true });
    for (const failed of [false, true]) {
      await page.evaluate((value) => Reflect.set(window, "fail", value), failed);
      await open.click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      await page.keyboard.press("Tab");
      assert(await dialog.evaluate((e) => e.contains(document.activeElement)));
      await dialog.getByRole("button", { name: "Confirm" }).press("Enter");
      await dialog.waitFor({ state: "hidden" });
    }
    assert.deepEqual(await page.evaluate(() => Reflect.get(window, "confirmed")), ["catalog:abc", "catalog:abc"]);
    assert.equal(await page.evaluate(() => Reflect.get(window, "reads")), 1);
    await open.click();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(
      await page.evaluate(
        () =>
          document.documentElement.clientWidth === visualViewport!.width && document.documentElement.scrollWidth <= 390,
      ),
      true,
    );
  } finally {
    await close();
  }
});

test("M-1517 M-1518 M-1683 M-1599 grouped radios, current page, readable fallback and normalized selected filters", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(
      page,
      {
        list: "app/_components/catalog-list-ui.tsx",
        "../_lib/navigation": "app/_lib/navigation.ts",
        filter: "app/_components/catalog-contained-mod-filter.tsx",
      },
      {
        ...common,
        "./picker-dialog": "",
        "./editor/mod-resource-picker": `
      exports.unresolvedModResource=id=>({id});exports.modIdentifierFromResource=item=>item.id;
      exports.ModResourceSelectionField=({value})=>require("react").createElement("output",null,value.map(item=>item.id).join("/"));`,
      },
      `
      const {CatalogRadioList, CatalogPagination, CatalogPageFallback}=require("list");
      function Test(){
        const [value,set]=React.useState("first");
        const props={selected:value,onChange:set,options:["first","second"],label:v=>v};
        return h(React.Fragment,null,h(CatalogRadioList,props),h(CatalogRadioList,props),
          h(CatalogPagination,{currentPage:2,totalPages:4,pageSize:20,labels:{previous:"Previous",next:"Next"},onPageChange:()=>{}}),
          h(require("filter").CatalogContainedModFilter,{values:["a","b",value],onChange:()=>{}}),h(CatalogPageFallback));
      }
      root.render(h(Test));
    `,
    );
    const radios = page.getByRole("radio");
    await radios.first().focus();
    assert.equal(await radios.nth(0).getAttribute("name"), await radios.nth(1).getAttribute("name"));
    assert.notEqual(await radios.nth(0).getAttribute("name"), await radios.nth(2).getAttribute("name"));
    await page.keyboard.press("ArrowDown");
    assert(await radios.nth(1).isChecked());
    await page.getByText("a/b/second").waitFor();
    assert.equal(await page.locator('button[aria-current="page"]').innerText(), "2");
    await page
      .locator('#component-test [role="status"]')
      .getByText(/Loading/)
      .or(page.getByText(/^Loading/))
      .first()
      .waitFor();
  } finally {
    await close();
  }
});

test("M-734 M-973 M-1470 M-1666 M-1668 retry details, renewable file previews, ETA boundaries and failure-first upload lists", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(
      page,
      {
        preview: "app/_components/editor/file-preview.tsx",
        progress: "app/_components/import-progress.tsx",
        draft: "app/_components/draft-autosave-status.tsx",
        batch: "app/_components/oss-upload-batch-status.tsx",
        "../_lib/editor-merge.mts": "app/_lib/editor-merge.mts",
      },
      {
        ...common,
        "../_lib/oss-upload": "exports.formatBytes=String;",
        "../_lib/auto-draft-save-state": "",
        "../../_lib/api": `exports.apiRequest=async (path,opts)=>{window.files.push(JSON.parse(opts.body).fileId);return {url:window.files.length===1?"data:image/png;base64,AA==":"data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="}};`,
      },
      `
      window.files=[];window.retried=false;
      root.render(h(React.Fragment,null,
        h(require("preview").FilePreview,{token:"session",fileId:"private",alt:"Draft icon"}),
        ...[undefined,59.9].map((etaSeconds,i)=>h(require("progress").ImportProgress,{key:i,label:"Test",percent:50,upload:{phase:"uploading",loadedBytes:1,totalBytes:2,etaSeconds}})),
        h(require("draft").DraftAutosaveStatus,{status:"error",error:"Offline copy",retry:()=>window.retried=true}),
        h(require("batch").OSSUploadBatchStatus,{busy:false,onRetry:()=>{},tasks:[
          {key:"1",name:"Ready",stage:"uploaded",uploadedFileId:"oss-private-id"},
          {key:"2",name:"Waiting",stage:"queued"},{key:"3",name:"Failure",stage:"failed"}]})));
    `,
    );
    await page.getByText(/Calculating/).waitFor();
    await page.getByText(/1m 0s/).waitFor();
    const alert = page.getByRole("alert");
    await alert.locator("summary").click();
    await alert.getByText("Offline copy").first().waitFor();
    await alert.getByRole("button").click();
    assert(await page.evaluate(() => Reflect.get(window, "retried")));
    assert.match(await page.locator("#component-test li").first().innerText(), /Failure/);
    assert(!(await page.getByText("oss-private-id", { exact: true }).isVisible()));
    await page.getByText(/Show file IDs/).click();
    await page.getByText("oss-private-id", { exact: true }).waitFor();
    await page.waitForFunction(
      () => document.querySelector<HTMLImageElement>("#component-test img")?.naturalWidth === 1,
    );
    assert.deepEqual(await page.evaluate(() => Reflect.get(window, "files")), ["private", "private"]);
  } finally {
    await close();
  }
});

test("M-1565 layout receipt checks origin, status and pending request identity", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(
      page,
      { actions: "app/_components/mod-content-section-actions.tsx" },
      common,
      `
      window.changes=0;
      root.render(h(require("actions").ModContentSectionActions,{siteId:"demo",section:{publicId:"root"},canArrange:true,
        onChanged:()=>window.changes++}));`,
    );
    await page.locator("#component-test a").first().waitFor();
    await page.evaluate(() => {
      function send(result: unknown, origin = location.origin) {
        window.dispatchEvent(
          new MessageEvent("message", {
            origin,
            data: { type: "mcmods:content-layout-saved", siteId: "demo", sectionId: "root", result },
          }),
        );
      }
      send({ reviewStatus: "approved" }, "https://elsewhere.example");
      send({ reviewStatus: "pending" });
      send({ reviewStatus: "other" });
      send({ reviewStatus: "pending", changeRequestId: "pending01" });
    });
    await page.getByText("pending01").waitFor();
    assert.equal(await page.evaluate(() => Reflect.get(window, "changes")), 2);
  } finally {
    await close();
  }
});
