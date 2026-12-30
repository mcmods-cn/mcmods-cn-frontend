import assert from "node:assert/strict";
import test from "node:test";
import { catalogPageRequest, catalogSections } from "./project-catalog.mts";
import { loadLocaleDictionary, readMessage } from "./locale-dictionaries.mts";
import { bundleForPath, projectMessages } from "./route-messages.mts";
import { uiLocaleCodes } from "./ui-locale.mts";

test("the page identity excludes view and stale address locales but retains all request filters", () => {
  const filters = { page: 3, pageSize: 40, sort: "heat", sortDirection: "desc" };
  const path = (query: string) => catalogPageRequest("/api/v1/mods", query, filters, "zh-CN").path;
  const search = "q=a%26b&loader=Fabric";
  assert.equal(path(search), "/api/v1/mods?q=a%26b&loader=Fabric&sort=heat&order=desc&limit=40&offset=80");
  assert.equal(path(search), path(search + "&locale=zh-CN&view=grid&locale=ja-JP&page=3&size=40"));
  assert.notEqual(path(search), path("q=a%26b&loader=Forge"));
  assert.notEqual(path(search), catalogPageRequest("/api/v1/modpacks", search, filters, "zh-CN").path);
  for (const locale of uiLocaleCodes) {
    const request = catalogPageRequest("/api/v1/mods", search + "&locale=zh-CN&locale=fr-FR", filters, locale);
    assert.equal(request.path, path(search));
    assert.equal(request.url, request.path + "&locale=" + locale);
  }
});

test("all client catalog titles use keys in the projected locale bundles", async () => {
  assert.equal(catalogSections.size, 9);
  for (const locale of uiLocaleCodes) {
    const { ownMessages } = await loadLocaleDictionary(locale);
    for (const [slug, key] of catalogSections) {
      const messages = projectMessages(ownMessages, bundleForPath("/" + slug));
      assert(readMessage(messages, key)?.trim(), locale + " " + slug);
    }
  }
});
