import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mountComponents } from "./component-mount.mts";
import { ProductionBrowserFixture } from "./fixture.mts";
import { loadLocaleDictionary } from "../app/_lib/locale-dictionaries.mts";

const fixture = new ProductionBrowserFixture();
before(() => fixture.start());
after(() => fixture.close());
const messages = (await loadLocaleDictionary("en-US")).default;
const i18n = `const messages=${JSON.stringify(messages)};
const t=(key,params={})=>String(key.split(".").reduce((node,k)=>node?.[k],messages)??key).replace(/\\{(\\w+)\\}/g,(_,k)=>params[k]??k);
exports.useI18n=()=>({locale:"en-US",t});`;
const common = {
  "../_lib/i18n-provider": i18n, "../../_lib/i18n-provider": i18n,
  "next/link": 'module.exports=({prefetch,...props})=>require("react").createElement("a",props);', "next/image": 'module.exports=({unoptimized, ...props})=>require("react").createElement("img",props);',
};
const icons = {
  "./resource-icons": "app/_components/resource-icons.tsx",
  "./rotating-resource": "app/_components/rotating-resource.ts",
};
async function surface() {
  const browser = await fixture.page(() => undefined, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await browser.page.goto(fixture.origin + "/login");
  await browser.page.addStyleTag({ content: "body > :not(#component-test,dialog,[role=tooltip]) { display: none !important }" });
  return browser;
}

test("M-371 M-1523 advancement parent paths adapt to a phone and linked desktop nodes never overlap", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, {
      index: "app/_components/mod-resource-indexes.tsx", ...icons,
      "../_lib/advancement-graph": "app/_lib/advancement-graph.ts",
      "../_lib/similar-resource-groups": "app/_lib/similar-resource-groups.ts",
    }, common, `
      const {CompactResourceIndex,AdvancementResourceIndex}=require("index");
      const entries=[0,0.05,1,1].map((x,i)=>({id:"a"+i,key:"a"+i,name:"Advancement"+i+"x".repeat(64),href:"#"+i,x,y:0,parentId:i?"a0":""}));
      const groups=Array.from({length:7},(_,depth)=>({key:depth,label:"Depth"+depth+"x".repeat(48),depth,entries:entries.slice(0,1)}));
      root.render(h(React.Fragment,null,h(AdvancementResourceIndex,{entries}),h(CompactResourceIndex,{groups})));
    `);
    const board = page.locator("#component-test section").first();
    await board.locator("ul:visible").waitFor();
    assert.equal(await board.getByRole("link").count(), 4);
    assert.match(await board.innerText(), /→/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    const path = page.locator("h6[title]").last();
    assert.match(await path.getAttribute("title") ?? "", /Depth0.*Depth6/);
    assert.equal(await page.locator("section[data-section-id] section[data-section-id]").count(), 6);
    assert.ok((await path.boundingBox())!.x > (await page.locator("h2[title]").first().boundingBox())!.x);
    await page.setViewportSize({ width: 1280, height: 840 });
    await board.locator("svg.absolute:visible").waitFor();
    const rects = await board.locator("a:visible").evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
    assert.equal(rects.length, 4);
    assert.equal(await board.locator("svg.absolute path").count(), 3);
    for (const a of rects) for (const b of rects) if (a !== b) {
      assert.ok(a.right <= b.left || a.bottom <= b.top || a.left >= b.right || a.top >= b.bottom);
    }
  } finally { await close(); }
});

const resourceFiles = {
  "../_lib/recipe-image": "app/_lib/recipe-image.ts",
  ...icons, resources: "app/_components/mod-resource-components.tsx", "../_lib/mod-definition.mts": "app/_lib/mod-definition.mts", canonical: "app/_components/canonical-recipe-card.tsx",
  "../_lib/api-normalizers.ts": "app/_lib/api-normalizers.ts", "./api-normalizers.ts": "app/_lib/api-normalizers.ts",
  "../_lib/loot-table-model": "app/_lib/loot-table-model.ts", "../_lib/navigation": "app/_lib/navigation.ts",
  "../_lib/content-language": "app/_lib/content-language.ts", "./ui-locale.mts": "app/_lib/ui-locale.mts",
  "../_lib/recipe-slot-amount.mts": "app/_lib/recipe-slot-amount.mts", "../_lib/recipe-slot-geometry.mts": "app/_lib/recipe-slot-geometry.mts",
  "../_lib/recipe-slot-chance.mts": "app/_lib/recipe-slot-chance.mts", "../_lib/recipe-identity.mts": "app/_lib/recipe-identity.mts",
  "./recipe-resource-slot": "app/_components/recipe-resource-slot.tsx", "./unified-recipe-card": "app/_components/unified-recipe-card.tsx",
  "./floating-tooltip": "app/_components/floating-tooltip.tsx",
};
const resourceMocks = {
  "./api": 'exports.API_BASE_URL="https://api.example.test";',
  ...common, "../_lib/auth": "exports.useAuthSnapshot=()=>({});exports.hasPermission=()=>false;", "./recipe-edit-link": "",
  "../_lib/mod-export-api": 'exports.minecraftLocale=()=>"en_us";',
  "../_lib/editor-api": 'exports.catalogResourceIconURL=()=>"";',
  "../_lib/global-catalog-api": 'exports.localizedCatalogName=(names,locale,id)=>names[locale]||id;',
};

test("M-205 imported and canonical recipes keep alternatives, full identifiers, tag choices, amount and scaled hit areas", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, resourceFiles, resourceMocks, `
      const alternatives=[{id:"ore:a",names:{en_us:"Alpha"},amount:2},{id:"ore:b",names:{en_us:"Beta"},amount:3}];
      const rect={x:14,y:27,width:16,height:16},canvas={width:280,height:80};
      const slots=[{role:"input",tag:"example:metals",coordinates_available:false,ingredient_present:true,alternatives},
        {role:"output",rect,alternatives:[{id:"example:"+"r".repeat(96),probability:0.25,amount:7}]}];
      const recipe={id:"imported",jeiLayout:{canvas,slots}};
      const candidates=alternatives.map(a=>({amount:a.amount,resource:{id:a.id,names:{"en-US":a.names.en_us}}}));
      root.render(h(React.Fragment,null,
        h(require("resources").ModRecipeGallery,{title:"Inputs",recipes:[recipe],revisionId:"abc"}),
        h(require("canonical").CanonicalRecipeCard,{recipe:{bindings:{one:{candidates}},canonicalSourceId:"manual"},template:{canvas,slots:[{slotKey:"one",role:"input",rect}]}})));
    `);
    await page.waitForFunction(() => !!document.getElementById("component-test")?.textContent);
    assert.doesNotMatch((await page.locator("#component-test").innerText()).slice(0, 300), /Error:/);
    const cards = page.locator("#component-test article");
    await cards.nth(1).waitFor();
    for (const card of await cards.all()) {
      const materials = card.locator("aside").first();
      assert.match(await materials.innerText(), /Alpha\s*× 2[\s\S]*Beta\s*× 3/);
      assert.doesNotMatch(await materials.innerText(), /example:rr/);
    }
    const imported = cards.first();
    await imported.getByText("Any member of #example:metals").waitFor();
    const slot = imported.locator("[tabindex='0']");
    assert.equal(await slot.count(), 1);
    const canvas = imported.locator("[data-recipe-canvas]");
    const zoom = imported.getByRole("button", { name: "Enlarge recipe" });
    await zoom.waitFor();
    assert.ok(await canvas.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    const small = (await slot.boundingBox())!;
    assert.ok(small.width < 32 && small.width > 10);
    await zoom.click();
    assert.equal((await slot.boundingBox())!.width, 32);
    await imported.getByRole("button", { name: "Fit to width" }).click();
    await slot.focus();
    const tooltip = page.getByRole("tooltip");
    await tooltip.waitFor();
    assert.equal(await tooltip.locator("code").innerText(), "example:" + "r".repeat(96));
    assert.ok(await tooltip.locator("code").evaluate(node => node.clientWidth >= node.scrollWidth && node.clientHeight > 16));
    assert.match(await tooltip.innerText(), /25%/);
    assert.equal(await slot.getAttribute("aria-describedby"), await tooltip.getAttribute("id"));
  } finally { await close(); }
});

test("M-1177 M-1525 M-666 M-1408 imported property groups, schema JSON, icon parity and all drop links", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, resourceFiles, resourceMocks, `
      const {ModResourceProperties,ModLootTableView}=require("resources");
      const fields={blocks:"hardness",items:"durability",entity_types:"width",natural_generation:"size",world_structures:"jigsawSize",
        dimensions:"coordinateScale",biomes:"temperature",enchantments:"minimumLevel",mob_effects:"colorRGB",fluids:"density",advancements:"maximumCriteriaRequired",key_mappings:"defaultKey"};
      const ids=Array.from({length:31},(_,i)=>"ore:item_"+i);
      const data={possibleItemIds:ids,resourceSources:{"ore:item_30":{detailUrl:"/mods/one/resources/last",names:{en_us:"Last item"}}}};
      const entryType={groups:[
        {code:"details",names:{"en-US":"Data"},fields:[{code:"entries",names:{"en-US":"Entries"},editable:false}]},
        {code:"hidden",names:{"en-US":"Empty section"},fields:[{code:"private",names:{"en-US":"Disabled field"},enabled:false}]},
      ]};
      root.render(h(React.Fragment,null,
        ...Object.entries(fields).map(([registry,key],i)=>h("div",{className:"registry",key:registry},h(ModResourceProperties,{registry,data:{[key]:101+i}}))),
        h(ModResourceProperties,{entryType,data:{entries:[{count:2,values:["foo"]}],private:"hidden-value"},registry:"manual"}),
        ...["preview","published"].map(display=>h("section",{className:display,key:display},...(display==="preview"?[""," ","invalid","0","0.5","3"]:[0,0.5,3]).map(value=>h(require("./resource-icons").NumericResourceIcons,{kind:"health",size:16,display,value,key:value})))),
        h(ModLootTableView,{data})));
    `);
    const rows = page.locator(".registry dd");
    await page.waitForFunction(() => document.querySelector("#component-test")?.textContent);
    assert.doesNotMatch(await page.locator("#component-test").innerText(), /Error:/);
    await rows.first().waitFor();
    assert.deepEqual(await rows.allInnerTexts(), Array.from({ length: 12 }, (_, i) => String(101 + i)));
    assert.doesNotMatch(await page.locator("#component-test").innerText(), /Empty section|Disabled field|hidden-value/);
    await page.getByText("Inspect full data").click();
    assert.deepEqual(JSON.parse(await page.locator("pre").innerText()), [{ count: 2, values: ["foo"] }]);
    assert.equal(await page.locator(".preview").innerHTML(), await page.locator(".published").innerHTML());
    assert.match(await page.locator(".preview").innerText(), /00\.5/);
    assert.equal(await page.locator(".preview img").count(), 2);
    const last = page.locator('a[href="/mods/one/resources/last"]');
    assert.equal(await last.count(), 0);
    await page.getByRole("button", { name: "Show all 31" }).click();
    await last.waitFor();
    await page.getByRole("button", { name: "Show less" }).click();
    assert.equal(await last.count(), 0);
    await page.getByRole("searchbox").fill("Last item");
    await last.waitFor();
    await page.getByRole("searchbox").fill("ore:item_30");
    await last.waitFor();
  } finally { await close(); }
});

test("M-717 M-1322 M-1473 M-1474 M-1520 mixed project references preserve type, language, results and full ID", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, {
      picker: "app/_components/editor/mod-resource-picker.tsx", "./resource-picker-dialog": "app/_components/editor/resource-picker-dialog.tsx",
      "./selected-resource-list": "app/_components/editor/selected-resource-list.tsx",
      "../../_lib/resource-selection.mts": "app/_lib/resource-selection.mts",
      "../../_lib/project-resource-pagination.mts": "app/_lib/project-resource-pagination.mts",
      "../../_lib/catalog-resource-identifiers": "app/_lib/catalog-resource-identifiers.ts",
      "./catalog-resource-identifiers.ts": "app/_lib/catalog-resource-identifiers.ts",
      "../../_lib/content-language": "app/_lib/content-language.ts", "./ui-locale.mts": "app/_lib/ui-locale.mts",
      "./project-import-source.mts": "app/_lib/project-import-source.mts",
      "../../_lib/simple-project-api": "app/_lib/simple-project-api.ts", "./simple-project-facets.mts": "app/_lib/simple-project-facets.mts",
    }, {
      ...common, "./api": "", "../../_lib/auth": "", "../../_lib/editor-api": 'exports.catalogResourceIconURL=()=>"";',
      "../../_lib/api": `exports.apiRequest=async path=>{
        window.reads++;
        if(path.includes("/plugin?") && path.includes("locale=en-US") && !path.includes("q="))return {total:1,items:[{projectType:"plugin",id:"plugin001",siteId:"a".repeat(95),defaultLocale:"zh-CN",localizations:[{locale:"zh-CN",name:"默认标题"},{locale:"en-US",name:"Localized plugin"}]}]};
        return {total:0,items:[]};
      }`,
    }, `
      window.reads=0;
      Object.defineProperty(navigator,"clipboard",{value:{writeText:async id=>window.copied=id}});
      function Panel() {
        const [selected,update]=React.useState([]);
        return h(React.Fragment,null,h(require("picker").ModResourceSelectionField,{value:selected,buttonLabel:"Pick project",allowUnresolved:true,projectTypes:["mod","modpack","plugin"],onChange:update}),
          h("output",{id:"selection"},JSON.stringify(selected.map(item=>[item.id,item.kind,item.registry]))));
      }
      root.render(h(Panel));
    `);
    await page.getByRole("button", { name: "Pick project" }).click();
    const dialog = page.getByRole("dialog");
    const plugin = dialog.locator("button[aria-pressed]").filter({ hasText: "Localized plugin" });
    await plugin.click();
    assert.equal(await plugin.getAttribute("aria-pressed"), "true");
    const reads = await page.evaluate("window.reads");
    const manual = dialog.getByRole("button", { name: /can't find|not listed|not found|manually/i });
    await manual.click();
    const input = dialog.getByPlaceholder("Project identifier");
    assert.equal(await input.isDisabled(), true);
    await dialog.getByLabel("Project type").selectOption("modpack");
    await input.fill("discard");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await plugin.getAttribute("aria-pressed"), "true");
    assert.equal(await page.evaluate("window.reads"), reads);
    assert.ok(await dialog.getByRole("searchbox").evaluate(node => node.clientWidth > 180));
    await dialog.getByRole("searchbox").fill("absent");
    await dialog.getByRole("searchbox").press("Enter");
    await dialog.getByRole("button", { name: "Reset search and filters" }).click();
    await plugin.waitFor();
    await manual.click();
    await dialog.getByLabel("Project type").selectOption("modpack");
    assert.equal(await input.inputValue(), "");
    await input.fill("bad id!");
    const add = dialog.getByRole("button", { name: "Add to selection" });
    assert.equal(await add.isDisabled(), true);
    await input.fill("example-pack");
    await add.click();
    await dialog.getByRole("button", { name: "Insert" }).click();
    assert.deepEqual(JSON.parse(await page.locator("#selection").innerText()), [["a".repeat(95), "plugin", "plugin"], ["example-pack", "modpack", "modpacks"]]);
    assert.ok(await page.locator("#component-test code").first().evaluate(node => node.scrollWidth === node.clientWidth && node.clientHeight > 16));
    await page.getByRole("button", { name: "Copy ID" }).first().click();
    assert.equal(await page.evaluate("window.copied"), "a".repeat(95));
  } finally { await close(); }
});

test("M-1667 inline MODID confirmations announce independent named regions without stealing focus", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, { card: "app/_components/modid-confirmation-card.tsx" }, common, `
      const card=require("card").MODIDConfirmationCard;
      root.render(h(React.Fragment,null,...["a","b"].map((s,i)=>h(card,{key:s,job:{modSiteId:s,actions:i?["confirm","cancel"]:[],modidAnalysisHash:"verified"}}))));
    `);
    const regions = page.getByRole("region", { name: /Mod ID mismatch/i });
    await regions.nth(1).waitFor();
    assert.equal(await regions.getByRole("alert").count(), 2);
    assert.notEqual(await regions.first().getAttribute("aria-labelledby"), await regions.last().getAttribute("aria-labelledby"));
    assert.equal(await regions.first().locator("button:disabled").count(), 2);
    assert.equal(await regions.last().locator("button:enabled").count(), 2);
    assert.equal(await page.getByRole("alertdialog").count(), 0);
  } finally { await close(); }
});

test("M-1404 translation controls wait for the shared language preference and invalidate it on save and account change", async () => {
  const { page, close } = await surface();
  try {
    await mountComponents(page, {
      control: "app/_components/editor/content-translation-control.tsx",
      "../../_lib/content-language-api": "app/_lib/content-language-api.ts",
    }, {
      ...common,
      "../../_lib/api": "exports.ApiError=class extends Error {};",
      "./auth": 'exports.captureAuthenticatedSession=()=>({signal:window.session.signal,isCurrent:()=>true});',
      "../../_lib/auth": 'exports.useAuthSnapshot=()=>({token:window.account,user:{id:window.account},ready:true});exports.hasPermission=()=>false;',
      "./localization-status-badge": "exports.LocalizationStatusBadge=()=>null;",
      "./api": `exports.apiRequest=async(path,options,token)=>{
        if(options.method==="PUT") return window.preferences=JSON.parse(options.body);
        window.reads.push(token);
        await window.pendingPreferences;
        return window.preferences;
      };`,
      "../../_lib/editor-api": `exports.loadResolvedContent=async(id,primary,secondary,token)=>{
        window.resolutions.push([id,primary,secondary,token]);
        return {requestedLocale:primary,resolvedLocale:secondary,editableLocales:[primary],translation:{status:"ready"}};
      };`,
    }, `
      window.account="first";
      window.session=new AbortController();
      window.preferences={primaryLocale:"ja-JP",secondaryLocale:"fr-FR"};
      window.pendingPreferences=new Promise(resolve=>window.releasePreferences=resolve);
      window.reads=[]; window.resolutions=[];
      const {ContentTranslationControl}=require("control");
      const render=(ids)=>root.render(h(React.StrictMode,null,...ids.map(id=>h(ContentTranslationControl,{key:id,publicId:id}))));
      window.savePreference=async()=>{
        await require("../../_lib/content-language-api").saveContentLanguageSettings("zh-CN","de-DE",window.account);
        render(["c"]);
      };
      window.switchAccount=()=>{
        window.session.abort(); window.session=new AbortController(); window.account="second";
        window.preferences={primaryLocale:"es-ES",secondaryLocale:"it-IT"};
        render(["c"]);
      };
      render(["a","b"]);
    `);
    const waitForResolutions = (count: number) => page.waitForFunction(
      expected => (window as Window & { resolutions?: unknown[] }).resolutions?.length === expected, count,
    );
    await page.waitForFunction(() => (window as Window & { reads?: string[] }).reads?.length);
    assert.deepEqual(await page.evaluate("window.resolutions"), []);
    await page.evaluate("window.releasePreferences()");
    await waitForResolutions(2);
    assert.deepEqual(await page.evaluate("window.reads"), ["first"]);
    await page.evaluate("window.savePreference()");
    await waitForResolutions(3);
    await page.evaluate("window.switchAccount()");
    await waitForResolutions(4);
    assert.deepEqual(await page.evaluate("window.reads"), ["first", "first", "second"]);
    assert.deepEqual(await page.evaluate("window.resolutions"), [
      ["a", "ja-JP", "fr-FR", "first"], ["b", "ja-JP", "fr-FR", "first"],
      ["c", "zh-CN", "de-DE", "first"], ["c", "es-ES", "it-IT", "second"],
    ]);
  } finally { await close(); }
});
