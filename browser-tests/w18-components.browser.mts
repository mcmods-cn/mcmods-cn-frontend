import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { mountComponents } from "./component-mount.mts";
import { loadLocaleDictionary } from "../app/_lib/locale-dictionaries.mts";

let browser: Browser;
before(async () => { browser = await chromium.launch({ channel: process.env.MCMODS_BROWSER_CHANNEL || undefined }); });
after(async () => browser?.close());
const dialogFiles = {
  "./picker-dialog": "app/_components/picker-dialog.tsx",
  "./picker-dialog-focus": "app/_components/picker-dialog-focus.ts",
};
const translations = (await loadLocaleDictionary("en-US")).default;
const i18n = `const messages = ${JSON.stringify(translations)};
const t=(key,values={})=>String(key.split('.').reduce((m,k)=>m?.[k],messages)??key).replace(/\\{(\\w+)\\}/g,(_,name)=>values[name]??name);
exports.useI18n=()=>({locale:"en-US",t});`;
async function mount(files: Record<string, string>, mocks: Record<string, string>, setup: string, run: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: "Europe/Paris" });
  page.setDefaultTimeout(4000);
  try {
    await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1">');
    const folder = new URL("../.next/static/chunks/", import.meta.url);
    for (const name of await readdir(folder)) if (name.endsWith(".css")) await page.addStyleTag({ path: fileURLToPath(new URL(name, folder)) });
    await mountComponents(page, files, {
      "../_lib/i18n-provider": i18n, "../../_lib/i18n-provider": i18n, "next/link": 'module.exports="a"', ...mocks,
    }, setup);
    await run(page);
  } catch (error) {
    console.error((await page.locator("body").innerText()).slice(0, 700));
    throw error;
  } finally { await page.close(); }
}

test("M-152 M-365 stable custom loot input, nested quantity bounds and JSON conflict", async () => {
  await mount({
    loot: "app/_components/editor/loot-table-visual-editor.tsx",
    "../../_lib/loot-table-model": "app/_lib/loot-table-model.ts",
    "../../_lib/api-normalizers.ts": "app/_lib/api-normalizers.ts",
    "./api-normalizers.ts": "app/_lib/api-normalizers.ts",
  }, {
    "../../_lib/catalog-resource-identifiers": 'exports.catalogRegistryForKind=()=>"minecraft:item"',
    "../../_lib/mod-content-api": "", "../../_lib/mod-export-api": "", "../../_lib/resource-picker-loaders": "",
    "./resource-picker-dialog": "exports.ResourcePickerDialog=()=>null", "./selected-resource-list": "exports.CatalogResourceIcon=()=>null",
  }, `
    const count = {type:"minecraft:item",name:"minecraft:stone",count:{type:"minecraft:uniform",min:1,max:4}};
    const nested=Array.from({length:4}).reduce(child=>({type:"minecraft:group",children:[child]}),count);
    const validity=()=>{};
    function Editor(){
      const [definition,set]=React.useState({pools:[{entries:[{type:"example:original"},nested]}]});
      return h(require("loot").LootTableVisualEditor,{definition,onChange:set,onValidityChange:validity,token:"test"});
    }
    root.render(h(Editor));
  `, async page => {
    const field = page.locator('input[value="example:original"]');
    await field.waitFor();
    const input = await field.elementHandle();
    assert(input);
    await input.selectText();
    await page.keyboard.type("custom:example", { delay: 10 });
    assert(await input.evaluate(el => el === document.activeElement && (el as HTMLInputElement).value === "custom:example"));
    assert.equal(await page.locator("textarea").count(), 0);
    const bounds = await page.locator('input[type="number"]:visible').evaluateAll(nodes => nodes.map(node => {
      const box = node.getBoundingClientRect();
      return [box.left, box.right, box.width, node.getAttribute("aria-label")];
    }));
    assert(bounds.some(([,,, label]) => !!label), JSON.stringify(bounds));
    assert(bounds.every(([left, right, width]) => Number(left) >= 0 && Number(right) <= 390 && Number(width) > 20), JSON.stringify(bounds));
    assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth, visualViewport!.width]), [390, 390, 390]);
    const advanced = page.locator("details:not([open]) > summary").first();
    await advanced.click();
    const json = page.locator("textarea:visible").first();
    await json.fill('{"draft":');
    await input.fill("custom:updated");
    assert.equal(await json.inputValue(), '{"draft":');
    await page.getByText(/Visual fields changed/).waitFor();
    await page.getByRole("button", { name: "Load current visual fields" }).click();
    assert.match(await json.inputValue(), /custom:updated/);
  });
});

test("Mobile recipe identifiers and amount remain visible in expandable details", async () => {
  await mount({
    recipe: "app/_components/unified-recipe-card.tsx",
    "../_lib/recipe-identity.mts": "app/_lib/recipe-identity.mts",
    "../_lib/recipe-slot-amount.mts": "app/_lib/recipe-slot-amount.mts",
  }, {}, `
    const long="namespace:"+"x".repeat(220);
    root.render(h(require("recipe").UnifiedRecipeCard,{technicalInfo:{id:long},recipeId:long,note:long,source:long,recipeType:long,
      materials:[{name:long,id:"test",amount:"237 mB"}], visual:"demo"}));
  `, async page => {
    await page.locator("summary").click();
    await page.locator("details[open] dd").first().waitFor();
    const amount = page.getByText("× 237 mB");
    assert(await amount.evaluate(el => el.getBoundingClientRect().right <= 390 && el.scrollWidth <= el.clientWidth));
    assert(await page.locator("article").evaluate(el => el.scrollWidth === el.clientWidth && el.clientWidth <= 390));
  });
});

test("Picker search is immediate and group toggles exclude locked and filtered versions", async () => {
  await mount({
    ...dialogFiles, version: "app/_components/minecraft-version-picker.tsx", language: "app/_components/minecraft-language-picker.tsx",
    zone: "app/_components/timezone-picker.tsx", "../_lib/timezones": "app/_lib/timezones.ts",
    "../_lib/minecraft-languages": "app/_lib/minecraft-languages.ts", "../_lib/minecraft-version-selection.mts": "app/_lib/minecraft-version-selection.mts",
  }, { "../_lib/minecraft-version-api": "exports.getCachedMinecraftVersionConfig=()=>undefined" }, `
    const props={values:[],onChange:()=>{}};
    const config={versions:["1.21","1.21.1","1.21.2"].map(code=>({code,type:"release"})),loaders:[]};
    root.render(h(React.Fragment,null,
      h("div",{id:"versions"},h(require("version").MinecraftVersionPicker,{...props,config,disabledCodes:["1.21"],values:["1.21"]})),
      h("div",{id:"langs"},h(require("language").MinecraftLanguagePicker,props)),
      h("div",{id:"zones"},h(require("zone").TimezonePicker,{value:"Asia/Shanghai",onChange:()=>{}}))));
  `, async page => {
    const dialog = page.locator("dialog[open]");
    await page.locator("#versions button").first().click();
    assert(await dialog.getByRole("button", { name: /Locked/ }).isDisabled());
    await dialog.locator('input:not([type="checkbox"])').first().fill("1.21.1");
    const matching = dialog.getByRole("checkbox", { name: /Only 1/ });
    await matching.check();
    assert.equal(await dialog.getByRole("checkbox", { name: /All 3/ }).getAttribute("aria-checked"), "mixed");
    await dialog.getByRole("checkbox", { name: /All 3/ }).check();
    await dialog.getByRole("checkbox", { name: /All 3/ }).uncheck();
    assert(await dialog.getByRole("button", { name: /Locked/ }).isDisabled());
    await page.keyboard.press("Escape");
    await page.locator("#langs button").first().click();
    await dialog.getByRole("searchbox").fill("fr_fr");
    assert.equal(await dialog.locator("button[aria-pressed]").count(), 1);
    await dialog.getByRole("searchbox").press("Enter");
    assert(await dialog.locator("button[aria-pressed]").evaluate(el => el === document.activeElement));
    await page.keyboard.press("Escape");
    await page.locator("#zones button").click();
    await dialog.getByRole("searchbox").fill("New_York");
    assert.equal(await dialog.locator("button[aria-pressed]").count(), 1);
    await dialog.locator('form button[type="button"]').click();
    await dialog.locator('button[aria-pressed="true"]:focus').waitFor();
    assert.match(await dialog.locator('button[aria-pressed="true"]').innerText(), /Europe\/Paris/);
    assert.equal(await dialog.getByRole("searchbox").inputValue(), "");
  });
});

test("Keyboard crop and failed challenge script recover inside native dialogs", async () => {
  await mount({ ...dialogFiles, crop: "app/_components/aspect-image-crop-dialog.tsx", "../_lib/crop-image.mts": "app/_lib/crop-image.mts", challenge: "app/_components/anti-abuse-challenge.tsx" }, {}, `
    const canvas=document.createElement('canvas');canvas.width=128;canvas.height=64;
    const showChallenge=()=>root.render(h(require("challenge").AntiAbuseChallengeDialog,{challenge:{siteKey:"synthetic",provider:"turnstile"},onCancel:()=>{},onSubmit:()=>{}}));
    const original=document.head.appendChild.bind(document.head);
    let attempts=0;
    document.head.appendChild=node=>{
      if(node.tagName!=="SCRIPT") return original(node);
      queueMicrotask(()=>{
        if(!attempts++)node.dispatchEvent(new Event("error"));
        else {window.turnstile={render:(host,options)=>{options.callback("proof");return "id"},remove:()=>{}};node.dispatchEvent(new Event("load"));}
      });
      return node;
    };
    canvas.toBlob(blob=>root.render(h(require("crop").AspectImageCropDialog,{file:new File([blob],"input.png"),aspectWidth:1,aspectHeight:1,outputs:[],onCancel:showChallenge})));
  `, async page => {
    await page.getByText(/X 32 \/ Y 0/).waitFor();
    await page.getByLabel("Crop preview").waitFor();
    await page.locator('dialog canvas[tabindex="0"]').press("Shift+ArrowRight");
    await page.getByText(/X 42 \/ Y 0/).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Retry" }).click();
    await page.locator('dialog button[type="submit"]:enabled').waitFor();
  });
});

test("Viewer keeps selected block above the layer control and recovers denied fullscreen", async () => {
  await mount({ viewer: "app/_components/blueprint-viewer.tsx" }, {
    "next/dynamic": `module.exports=()=>props=>require("react").createElement("button",{className:props.className,onClick:()=>props.onSelectBlock({position:[0,0,0],state:{id:"minecraft:stone"}})},"pick block")`,
    "next/image": 'module.exports="img"', "../_lib/api": "", "../_lib/auth": "exports.useAuthSnapshot=()=>({generation:1})", "../_lib/mod-export-api": "",
    "@/lib/mcmods-exporter/renderer": "exports.IndexedHttpAssetSource=class {}", "@/components/mcmods-exporter/StructureCanvas": "",
  }, `
    Element.prototype.requestFullscreen=async()=>{throw new Error("Denied")};
    root.render(h(require("viewer").BlueprintViewer,{publicId:"example01",record:{size:[4,4,4],renderAvailable:true,materials:[]}}));
  `, async page => {
    await page.getByText("pick block").click();
    const panel = page.locator("aside");
    await panel.waitFor();
    const controls = page.getByRole("button", { name: "Layer up" });
    const info = await panel.boundingBox(), layer = await controls.boundingBox();
    assert(info && layer && info.y + info.height <= layer.y);
    await page.getByRole("button", { name: "Fullscreen", exact: true }).click();
    await page.getByRole("status").getByText(/Full screen is unavailable/).or(page.getByText(/Full screen is unavailable/)).waitFor();
    await page.getByRole("button", { name: "Exit fullscreen" }).click();
  });
});
