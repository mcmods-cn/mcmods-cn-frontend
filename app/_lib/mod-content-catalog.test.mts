import assert from "node:assert/strict";
import test from "node:test";
import { advancementOrigin } from "./advancement-graph.ts";
import type { ModContentSection } from "./mod-content-api.ts";
import { buildCatalogCategories } from "./mod-content-catalog.mts";

test("each root section retains its own public address, count and localized title", () => {
  const section: ModContentSection = {
    publicId: "section01", versionPublicId: "version01", templatePublicId: "templat01", templateCode: "entity",
    templateBuiltin: true, templateI18nKey: "", parentPublicId: "", defaultLocale: "en-US", displayMode: "compact",
    ordinal: 0, status: "active", localizations: [], resourceCount: 3,
  };
  const named = { ...section, publicId: "section02", resourceCount: 9, localizations: [{ locale: "en-US", name: "Animals", summary: "", contentMarkdown: "" }] };
  const child = { ...section, publicId: "section03", parentPublicId: named.publicId };
  const items = buildCatalogCategories([section, named, child], [], "en-US", key => key);
  assert.deepEqual(items.map(item => [item.key, item.section.publicId, item.count, item.title]), [
    ["section01", "section01", 3, "mods.detail.dataCategories.entities"],
    ["section02", "section02", 9, "Animals"],
  ]);
  assert.equal(items[0].icon, items[1].icon);
});

test("advancement boards retain positive spacing and expose every negative coordinate", () => {
  const points = [{ x: -8, y: 3 }, { x: 2, y: -9 }, { x: 0, y: 0 }];
  const { x, y } = advancementOrigin(points);
  assert.deepEqual(points.map(p => [p.x - x, p.y - y]), [[0, 12], [10, 0], [8, 9]]);
  assert.deepEqual(advancementOrigin([{ x: 5, y: 2 }]), { x: 0, y: 0 });
});
