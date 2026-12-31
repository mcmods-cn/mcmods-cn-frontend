import assert from "node:assert/strict";
import test from "node:test";
import { advancementBoardLinkPath, createAdvancementDragPreview, dragSelection, draggedCoordinates } from "./advancement-drag.mts";
import { advancementOrigin } from "./advancement-graph.ts";
import type { ModContentSection } from "./mod-content-api.ts";
import { loadLocaleDictionary, readMessage } from "./locale-dictionaries.mts";
import { uiLocaleCodes } from "./ui-locale.mts";
import { buildCatalogCategories, localizedSectionName } from "./mod-content-catalog.mts";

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
    ["section01", "section01", 3, "modContent.templates.entity"],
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

test("advancement drag batches pointer moves, updating only the selected nodes and their adjacent paths", (t) => {
  const nodes = ["selected", "child", "other"].map((id, i) => ({
    dataset: { advancementNode: id }, style: { left: (i * 280) + "px", top: "0px", transform: "" },
  }));
  const edges = [["selected", "child"], ["child", "other"]].map(([parent, child]) => {
    const writes: string[] = [];
    return { dataset: { advancementParent: parent, advancementChild: child }, writes,
      querySelectorAll: () => [{ setAttribute: (attribute: string, d: string) => {
        assert.equal(attribute, "d"); writes.push(d);
      } }] };
  });
  let indexReads = 0;
  const workspace = { querySelectorAll: (selector: string) => {
    indexReads++;
    return selector === "[data-advancement-node]" ? nodes : edges;
  } };
  let nextFrame: FrameRequestCallback | undefined;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
  Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: (draw: FrameRequestCallback) => {
    assert.equal(nextFrame, undefined); nextFrame = draw; return 1;
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "requestAnimationFrame", previous);
    else Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  });
  const preview = createAdvancementDragPreview(workspace as unknown as HTMLElement, { selected: { x: 1, y: -2 } });
  preview.move(20, 20);
  preview.move(140, 132);
  assert.equal(nodes[0].style.transform, "");
  assert.ok(nextFrame);
  nextFrame(0);
  assert.deepEqual(nodes.map(node => node.style.transform), ["translate(140px, 132px)", "", ""]);
  assert.deepEqual(edges[0].writes, [advancementBoardLinkPath({ x: 140, y: 132 }, { x: 280, y: 0 })]);
  assert.deepEqual(edges[1].writes, []);
  assert.equal(indexReads, 2);
  preview.reset();
  assert.equal(nodes[0].style.transform, "");
  assert.equal(edges[0].writes.at(-1), advancementBoardLinkPath({ x: 0, y: 0 }, { x: 280, y: 0 }));
  assert.deepEqual(draggedCoordinates({ x: -1, y: 101 }, -140, 0), { x: -1.5, y: 101 });
});

test("advancement dragging preserves large coordinates and constrains the entire selection", () => {
  for (const y of [99, 100, 150, 1000]) {
    assert.deepEqual(draggedCoordinates({ x: 1, y }, 0, 0), { x: 1, y });
    assert.equal(draggedCoordinates({ x: 1, y }, 0, 14).y, Math.min(1000, y + .1));
  }
  const a = { x: -999, y: 999 }, b = { x: 100, y: 150 };
  const move = dragSelection({ a, b }, -900, 900);
  assert.deepEqual(move(a), { x: -1000, y: 1000 });
  assert.deepEqual(move(b), { x: 99, y: 151 });
});

test("section labels honor authored titles and replace legacy names across every UI locale", async () => {
  const section: ModContentSection = {
    publicId: "section01", versionPublicId: "version01", templatePublicId: "templat01", templateCode: "",
    templateBuiltin: true, templateI18nKey: "", parentPublicId: "", defaultLocale: "en-US", displayMode: "compact",
    ordinal: 0, status: "active", localizations: [], resourceCount: 2,
  };
  for (const locale of uiLocaleCodes) {
    const messages = (await loadLocaleDictionary(locale)).ownMessages;
    const t = (key: string) => readMessage(messages, key) ?? key;
    for (const [name, code] of Object.entries({
      "Item Block": "item_block", Fluid: "fluid", Entity: "entity", Advancement: "advancement", Enchantment: "enchantment",
      "Mob Effect": "mob_effect", Effect: "mob_effect", Worldgen: "natural_generation", Structure: "world_structure",
      "Key Mapping": "key_mapping", Dimension: "dimension", Biome: "biome", Chemical: "chemical", Multiblock: "multiblock",
      Command: "command", "Game Setting": "game_setting", Element: "element", Skill: "skill", "Loot Table": "loot_table",
    })) {
      const localizations = [{ name, locale, summary: "", contentMarkdown: "" }];
      const title = t("modContent.templates." + code);
      assert(!title.includes("modContent."), locale + code);
      for (const metadata of [{ displayName: name }, { templateCode: code }, { code }, { localizations }]) {
        const row = { ...section, ...metadata };
        assert.equal(localizedSectionName(row, locale, t), title, locale + name);
        assert.equal(buildCatalogCategories([row], [], locale, t)[0].title, title);
      }
    }
    for (const systemKey of ["blocks", "items"]) {
      assert.equal(localizedSectionName({ ...section, templateCode: "item_block", parentPublicId: "root",
        displayName: "Item Block", systemKey }, locale, t), t("mods.detail.dataCategories." + systemKey));
    }
    assert.equal(localizedSectionName({ ...section, templateCode: "entity", displayName: "Curated creatures" }, locale, t), "Curated creatures");
    assert.equal(localizedSectionName({ ...section, templateCode: "entity", parentPublicId: "root", displayName: "Fluid" }, locale, t), "Fluid");
    assert.equal(localizedSectionName({ ...section, templateBuiltin: false, displayName: "Fluid" }, locale, t), "Fluid");
  }
});
