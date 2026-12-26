import assert from "node:assert/strict";
import type { Page, Route } from "playwright";
import { loadLocaleDictionary, readMessage } from "../app/_lib/locale-dictionaries.mts";

// The editor loads its target dictionary as a lazy locale chunk. Supply missing
// data only to this page, leaving the shipped files and editor logic intact.
export async function selectIncompleteTarget(page: Page, locale: "de-DE" | "fr-FR", count = 1) {
  const { ownMessages } = await loadLocaleDictionary(locale);
  const missing = [readMessage(ownMessages, "apiErrors.invalidLanguageTag")!];
  if (count > 1) {
    const labels = Object.values(ownMessages.editorFlow);
    for (const label of labels) {
      if (typeof label === "string" && label.length > 12 && !label.includes("{")) missing.push(label);
      if (missing.length === count) break;
    }
    assert.equal(missing.length, count);
  }
  const literal = JSON.stringify(missing[0]);
  const chunks = "**/_next/static/chunks/*.js*";
  let replaced = 0;
  const partialDictionary = async (route: Route) => {
    const response = await route.fetch();
    let body = await response.text();
    if (body.includes(literal)) {
      for (const value of missing) {
        const text = JSON.stringify(value);
        if (body.includes(text)) {
          body = body.replace(text, '""');
          replaced++;
        }
      }
    }
    await route.fulfill({ response, body });
  };
  const tab = page.getByRole("tablist", { name: "Target language" }).getByRole("tab", {
    name: locale === "de-DE" ? /^Deutsch/ : /^Français/,
  });
  await tab.waitFor();
  await page.route(chunks, partialDictionary);
  try {
    await tab.click();
    await page.locator(`tbody textarea[lang="${locale}"]`).first().waitFor();
    assert.equal(replaced, count, "the target locale fixture must have the requested gaps");
  } finally {
    await page.unroute(chunks, partialDictionary);
  }
}
