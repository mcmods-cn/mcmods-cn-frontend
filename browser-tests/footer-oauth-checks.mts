import assert from "node:assert/strict";
import type { Page } from "playwright";
import { oauthProviders } from "../app/_lib/oauth-navigation.mts";
import { assertViewport } from "./viewport.mts";

export const filings = {
  icpNumber: "京ICP备00000000号-1", icpUrl: "https://filing.example.test/icp?id=17&site=mcmods",
  publicSecurityNumber: "京公网安备11000000000000号", publicSecurityUrl: "https://filing.example.test/security/11000000000000",
};
export const sizes = [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 390, height: 844 }];

export async function checkFooter(page: Page, both: boolean) {
  const footer = page.getByRole("contentinfo");
  await footer.getByRole("link", { name: filings.icpNumber, exact: true }).waitFor();
  assert.equal(await footer.getByRole("navigation").count(), 3);
  const security = footer.getByText(filings.publicSecurityNumber, { exact: true });
  if (both) await security.waitFor();
  else assert.equal(await security.count(), 0);
  assert.deepEqual(await footer.locator('a[target="_blank"]').evaluateAll(links =>
    links.map(link => [link.textContent, link.getAttribute("href"), link.getAttribute("rel")])),
  [[filings.icpNumber, filings.icpUrl, "noopener noreferrer"],
    ...(both ? [[filings.publicSecurityNumber, filings.publicSecurityUrl, "noopener noreferrer"]] : [])]);
  await assertViewport(page, page.viewportSize()!.width);
  assert(await footer.evaluate(node => {
    const rect = node.getBoundingClientRect();
    const main = document.querySelector("main");
    return main && main.getBoundingClientRect().bottom <= rect.top + 1 &&
      [...node.querySelectorAll("a, p, nav")].every(el => {
        const box = el.getBoundingClientRect();
        return box.left >= 0 && box.right <= rect.right + 1 && el.scrollWidth <= el.clientWidth + 1;
      });
  }), "Footer links must fit in normal flow below the page content");
}

export const panels = {
  "general-settings": [["icpNumber", "icpUrl"], ["publicSecurityNumber", "publicSecurityUrl"]],
  auth: oauthProviders.map(({ key }) => [key + ".clientId", key + ".clientSecret"]),
  mail: [["host", "port"], ["username", "password"]],
  "oss-config": [["region", "bucket"], ["accessKeyId", "accessKeySecret"]],
  nats: [["url", "subjectPrefix"], ["username", "password"]],
  "ai-providers": [["name", "code"], ["apiKey", "notes"]],
};

export function dirty(page: Page) {
  return page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
}

export async function checkPanel(page: Page, panel: keyof typeof panels) {
  const width = page.viewportSize()!.width;
  const fields = panels[panel];
  const field = (name: string) => page.locator(`main input[name="${name}"]`).first();
  await field(fields[0][0]).waitFor();
  await assertViewport(page, width);
  assert.equal(await page.getByRole("contentinfo").count(), 0);
  assert.equal(await dirty(page), false, panel + " clean on entry");
  for (const [left, right] of fields) {
    const a = (await field(left).boundingBox())!;
    const b = (await field(right).boundingBox())!;
    const detail = JSON.stringify({ panel, width, left, right, a, b });
    assert(a && b && a.x >= 0 && b.x + b.width <= width && a.height === b.height, detail);
    if (width === 390) assert(b.y >= a.y + a.height && Math.abs(a.x - b.x) <= 1, detail);
    else assert(Math.abs(a.y - b.y) <= 4 && b.x >= a.x + a.width, detail);
  }
  // A clean result only means something if the same guard catches real edits.
  const probes = panel === "ai-providers" ? ["name", "code", "baseUrl", "apiKey"] : [fields[0][0]];
  for (const name of probes) {
    const probe = field(name);
    const original = await probe.inputValue();
    await probe.fill(original + "x");
    assert.equal(await dirty(page), true, panel + " edited " + name);
    await probe.fill(original);
    assert.equal(await dirty(page), false, panel + " reverted " + name);
  }
}

export async function holdAuthLock(page: Page) {
  const other = await page.context().newPage();
  await other.goto(new URL("/api/live", page.url()).href);
  await other.evaluate(() => new Promise<void>(resolve => {
    void navigator.locks.request("mcmods-authentication-write-v1", () => {
      resolve();
      return new Promise<void>(() => {});
    });
  }));
  return other;
}

export async function checkTransition(page: Page, provider: string, title: string, reduced: boolean) {
  const card = page.locator("main section");
  await card.getByRole("heading", { name: title, exact: true }).waitFor();
  const width = page.viewportSize()!.width;
  await assertViewport(page, width);
  const bounds = await card.boundingBox();
  assert(bounds && bounds.width <= 448 && bounds.height < 400 && Math.abs(bounds.x * 2 + bounds.width - width) <= 1);
  const header = (await page.locator(".site-header").boundingBox())!;
  assert(Math.abs(2 * bounds.y + bounds.height - page.viewportSize()!.height - header.height) <= 4);
  const logo = (await card.locator('svg[viewBox="0 0 1024 1024"]').boundingBox())!;
  const mark = (await card.locator(`svg[data-provider="${provider}"]`).boundingBox())!;
  const spinner = card.locator(".ui-spinner");
  const progress = (await spinner.boundingBox())!;
  assert(logo.x + logo.width < progress.x && progress.x + progress.width < mark.x);
  assert.equal(await spinner.evaluate(el => getComputedStyle(el).animationName === "none"), reduced);
  const back = card.getByRole("link");
  assert.equal(await back.getAttribute("href"), "/login");
  assert((await back.innerText()).trim().length > 0);
}
