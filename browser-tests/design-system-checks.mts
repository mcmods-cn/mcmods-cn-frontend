import assert from "node:assert/strict";
import type { Page } from "playwright";
import { mountComponents } from "./component-mount.mts";

export async function checkDesktopHeader(page: Page) {
  const items = page.locator(".desktop-nav nav .nav-item");
  const account = page.locator(".account-trigger");
  await account.waitFor();
  await items.first().waitFor();
  const styles = await items.evaluateAll(nodes => nodes.map(node => {
    const s = getComputedStyle(node);
    return [s.fontSize, s.lineHeight, s.fontWeight, s.height];
  }));
  assert.equal(styles.length, 18);
  const menus = items.and(page.locator('[aria-haspopup="menu"]'));
  assert.equal(await menus.count(), 2);
  for (const trigger of await menus.all()) {
    assert.ok((await trigger.textContent())?.trim());
    assert.equal(await trigger.locator("svg").count(), 1);
  }
  for (const style of styles) assert.deepEqual(style, ["14px", "20px", "700", "44px"]);

  const next = page.locator(".desktop-nav > button").last();
  const visited = new Set<number>();
  for (let i = 0; i < styles.length; i++) {
    const batch = await items.evaluateAll(nodes => nodes.flatMap((node, index) => {
      if (node.closest("[inert]")) return [];
      const bounds = node.closest("nav")!.getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      if (rect.left < bounds.left - 0.5 || rect.right > bounds.right + 0.5) throw Error("Partial navigation item");
      return [index];
    }));
    batch.forEach(index => visited.add(index));
    if (await next.isDisabled()) break;
    await next.click();
  }
  assert.equal(visited.size, styles.length);
  await items.last().press("ArrowDown");
  await page.locator('[role="menuitem"]:focus').waitFor();
  await page.keyboard.press("Escape");
  assert(await items.last().evaluate(node => node === document.activeElement));
  await page.keyboard.press("Home");
  await page.locator(".nav-item:focus").first().waitFor();
  assert(await items.first().evaluate(node => node === document.activeElement));

  const card = page.locator(".account-popover[data-open=true] .ui-popover-surface");
  await account.hover();
  await card.waitFor();
  const trigger = (await account.boundingBox())!;
  await page.mouse.move(trigger.x + 16, trigger.y + trigger.height + 4, { steps: 8 });
  // Stay on the bridge beyond both the CSS reveal and the close grace period.
  await page.waitForTimeout(260);
  // The backend status row may appear while the hover grace period elapses.
  // Compare both rectangles in one frame so a header shift is not a popover offset.
  const { bounds, current } = await card.evaluate(surface => {
    const button = surface.closest(".account-anchor")!.querySelector(".account-trigger")!;
    return { bounds: surface.getBoundingClientRect().toJSON(), current: button.getBoundingClientRect().toJSON() };
  });
  assert(bounds.y >= current.bottom && bounds.y <= current.bottom + 12, JSON.stringify({ bounds, current }));
  assert(bounds.width <= 336 && bounds.x + bounds.width <= page.viewportSize()!.width);
  assert.equal(await page.locator("dialog[open]").count(), 0);
  await card.locator('a[href="/messages?tab=chats"]').hover();
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "hidden" });
  await page.locator('.site-header a.icon-button[href="/messages"]').focus();
  await page.keyboard.press("Tab");
  await card.waitFor();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  assert(await card.locator("a").first().evaluate(el => el === document.activeElement));
  await page.keyboard.press("Escape");
  assert(await account.evaluate(el => el === document.activeElement));
}

export async function checkLocaleEditor(page: Page) {
  await mountComponents(page, {
    tabs: "app/_components/ui/compact-locale-tabs.tsx",
    "./controls": "app/_components/ui/controls.tsx",
    "./icon-button": "app/_components/ui/icon-button.tsx",
    "./icon": "app/_components/ui/icon.tsx",
    "./tooltip": "app/_components/ui/tooltip.tsx",
  }, {
    "next/link": "module.exports='a'",
    "../../_lib/i18n-provider": "exports.useI18n=()=>({t:key=>key})",
  }, `
    const {CompactLocaleTabs}=require("tabs");
    const {Input,Button}=require("./controls");
    function Editor(){
      const [value,select]=React.useState("zh-CN");
      const [draft,setDraft]=React.useState({"zh-CN":"Default"});
      const [busy,setBusy]=React.useState(false);
      const locales=["zh-CN","zh-TW","en-US","ja-JP","fr-FR","de-DE","es-ES","ru-RU"].map(code=>({
        code,label:code,complete:!!draft[code],disabled:code==="zh-TW",error:code==="fr-FR"?"Missing title":undefined
      }));
      return h(CompactLocaleTabs,{
        locales,value,onChange:select,defaultLocale:"zh-CN",panelId:"draft",
        onCopyDefault:code=>setDraft({...draft,[code]:draft["zh-CN"]})
      },h(Input,{"aria-label":"Title",value:draft[value]||"",onChange:e=>setDraft({...draft,[value]:e.target.value})}),
        h(Button,{busy,onClick:()=>setBusy(true)},"Save translation"));
    }
    root.render(h(React.StrictMode,null,h(Editor)));
  `);
  const host = page.locator("#component-test");
  const tabs = host.getByRole("tab");
  const input = host.locator("input");
  await tabs.first().waitFor();
  assert.equal(await tabs.count(), 8);
  assert.equal(await host.locator('[role="tab"][tabindex="0"]').count(), 1);
  assert.match((await tabs.nth(4).getAttribute("aria-label"))!, /Missing title/);
  const completePills = () => tabs.evaluateAll(elements => elements.every(tab => {
    const pill = tab.getBoundingClientRect(), strip = tab.parentElement!.getBoundingClientRect();
    return pill.right <= strip.left || pill.left >= strip.right ||
      (pill.left >= strip.left + 3 && pill.right <= strip.right - 3 && tab.scrollWidth <= tab.clientWidth);
  }));
  assert(await completePills());
  await tabs.first().press("ArrowRight");
  assert.equal(await tabs.nth(2).getAttribute("aria-selected"), "true");
  assert(await completePills());
  await input.fill("Independent");
  await tabs.nth(2).press("End");
  assert.equal(await host.locator('[role="tabpanel"]').getAttribute("aria-labelledby"), "draft-tab-ru-RU");
  assert(await tabs.last().evaluate(el => {
    const tab = el.getBoundingClientRect(), list = el.parentElement!.getBoundingClientRect();
    return tab.left >= list.left + 3 && tab.right <= list.right - 3;
  }));
  await host.locator(".icon-button").click();
  assert.equal(await input.inputValue(), "Default");
  await host.locator("select").selectOption("en-US");
  assert.equal(await input.inputValue(), "Independent");
  await tabs.nth(2).press("Home");
  assert.equal(await input.inputValue(), "Default");
  assert.equal(await host.locator(".icon-button").count(), 0);
  await input.focus();
  const ring = await input.evaluate(node => {
    const s = getComputedStyle(node);
    return [s.outlineWidth, s.outlineOffset, s.boxShadow, s.fontSize];
  });
  assert.deepEqual(ring, ["2px", "2px", "none", "16px"]);
  const save = host.getByRole("button", { name: "Save translation" });
  const width = (await save.boundingBox())!.width;
  await save.click();
  assert(await save.isDisabled());
  assert.equal((await save.boundingBox())!.width, width);
}
