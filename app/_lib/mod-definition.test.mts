import assert from "node:assert/strict";
import test from "node:test";
import type { ModContentEntryType } from "./mod-content-api";
import { normalizeCatalogResourceKind } from "./catalog-resource-identifiers.ts";
import { projectDefinition, visibleEntryGroups } from "./mod-definition.mts";

const metadata = { names: {}, type: "text" as const, paths: [["shared_import_alias"]] };
const schema: ModContentEntryType = {
  code: "loot_table", names: {},
  groups: [
    { code: "hidden", names: {}, fields: [{ ...metadata, code: "source", enabled: false }] },
    { code: "visible", names: {}, fields: [
      { ...metadata, code: "legacy" },
      { ...metadata, code: "category", enabled: true },
      { ...metadata, code: "private", enabled: false, editable: true },
      { ...metadata, code: "imported", editable: false },
    ] },
  ],
};

test("disabled fields and empty groups disappear without changing the admin template", () => {
  const groups = visibleEntryGroups(schema);
  assert.deepEqual(groups.map(group => group.code), ["visible"]);
  assert.deepEqual(groups[0].fields.map(field => field.code), ["legacy", "category", "imported"]);
  assert.equal(schema.groups[0].fields[0].enabled, false);
  const data = { source: "secret", private: 0, legacy: false, category: "chests", imported: 42 };
  assert.deepEqual(projectDefinition(data, schema, "display"), { legacy: false, category: "chests", imported: 42 });
  assert.equal(projectDefinition(data, undefined, "display"), data);
  assert.equal(data.source, "secret");
});

test("write projections drop protected values and deletion markers even from a recovered patch", () => {
  const patch = { source: null, private: "stale", imported: null, legacy: null, category: "blocks", pools: [] };
  assert.deepEqual(projectDefinition(patch, schema, "write"), { legacy: null, category: "blocks", pools: [] });
  assert.equal(patch.private, "stale");
  const reenabled = { ...schema, groups: [{ ...schema.groups[0], fields: [{ ...metadata, code: "source", enabled: true }] }] };
  assert.equal(projectDefinition(patch, reenabled, "write"), patch);
});

test("short resource targets resolve to catalog kinds without rewriting custom codes or tags", () => {
  for (const kind of ["loot_table", "dimension", "biome", "fluid", "mob_effect", "enchantment", "item", "block", "entity_type"]) {
    assert.equal(normalizeCatalogResourceKind(kind), "minecraft." + kind);
    assert.equal(normalizeCatalogResourceKind("minecraft." + kind), "minecraft." + kind);
  }
  assert.equal(normalizeCatalogResourceKind("custom.ore"), "custom.ore");
  assert.equal(normalizeCatalogResourceKind("tag"), "tag");
});
