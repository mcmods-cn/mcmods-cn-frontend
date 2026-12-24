import assert from "node:assert/strict";
import { humanEditProvenance } from "./content-language.ts";
import test from "node:test";
import {
  nudge,
  createsAdvancementCycle,
  cloneAdvancementLayouts,
  advancementDescendantIDs,
  sameAdvancementLayouts,
} from "./advancement-commands.mts";
import { undoLayout } from "./layout-changes.mts";
import { compareDraft, mergeImported } from "./editor-merge.mts";
import { appendToCategory, displaced, layoutChanges, reorderPage, type LayoutBase } from "./layout-changes.mts";
import {
  changeDefinition,
  initialDefinition,
  definitionOverrides,
  mergeDefinitions,
  setDefinitionValue,
  updateDefinitionPatch,
} from "./mod-definition.mts";
import {
  githubRepository,
  identifierPattern,
  modErrorField,
  sitePattern,
  submissionKey,
  unsupportedConditions,
  reconcileConditions,
} from "./mod-editor-rules.mts";
import {
  matchesResourceDraft,
  resourceConflict,
  resolveRootSection,
  resourceEditorEditURL,
  restoreResource,
  sectionsForRoot,
  type ModResourceAutoDraft,
  type ResourceFields,
} from "./mod-resource-draft.mts";

test("M-211 M-360 M-735 M-736 M-737 validate both Chrome patterns, field mapping, retries, links and dependent scopes", () => {
  for (const [pattern, good, bad] of [
    [sitePattern, "a-b_c", "a-"],
    [identifierPattern, "a-b.c_", "a b"],
  ]) {
    const expression = new RegExp("^(?:" + pattern + ")$", "v");
    assert(expression.test(good));
    assert(!expression.test(bad));
  }
  assert.equal(modErrorField("invalid", "modIds[1].identifier"), "modIds[1]");
  assert.equal(githubRepository("https://github.com/org/repo.git"), "org/repo");
  for (const input of [
    "org/repo/issues",
    "org/repo.git/issues",
    "https://github.com/org/repo#readme",
    "https://github.com.attacker.example/a/b",
  ])
    assert.equal(githubRepository(input), "");
  const attempt = submissionKey(undefined, "first");
  assert.equal(submissionKey(attempt, "first"), attempt);
  assert.notEqual(submissionKey(attempt, "changed").key, attempt.key);
  const scope = {
    compatibilities: [{ loader: "Fabric", versions: ["1.21"] }],
    modIds: [{ identifier: "x", minecraftVersions: ["1.20"] }],
    relationshipGroups: [
      { direction: "outgoing", loader: "fabric", minecraftVersions: ["1.21"] },
      { direction: "outgoing", loader: "forge", minecraftVersions: [] },
      { direction: "incoming", loader: "forge", minecraftVersions: [] },
    ],
  } as Parameters<typeof unsupportedConditions>[0];
  const problems = unsupportedConditions(scope);
  const corrected = reconcileConditions(scope);
  assert.deepEqual(corrected.modIds[0].minecraftVersions, []);
  assert.equal(corrected.relationshipGroups[1].loader, "");
  assert.deepEqual(corrected.relationshipGroups[0].minecraftVersions, ["1.21"]);
  assert.equal(corrected.relationshipGroups[2], scope.relationshipGroups[2]);
  assert.deepEqual(unsupportedConditions({ ...scope, ...corrected }), []);
  assert.equal(problems.length, 2);
  assert.match(problems[0], /1.20/);
  assert.match(problems[1], /forge/);
});

test("M-204 M-1321 import and three-way merges preserve typed fields, language identity, atomic files and deletions", () => {
  const base = {
    localizations: [{ locale: "en-US", name: "one", summary: "original" }],
    iconPair: { small: "old", large: "old" },
  };
  const latest = {
    localizations: [
      { locale: "zh-CN", name: "two", summary: "2" },
      { locale: "en-US", name: "changed", summary: "new" },
    ],
    iconPair: { small: "new", large: "new" },
  };
  const draft = { ...base, localizations: [{ locale: "en-US", name: "typed", summary: "original" }] };
  const merged = mergeImported(draft, base, latest);
  assert.equal(merged.localizations.length, 2);
  assert.deepEqual(merged.localizations[0], { locale: "en-US", name: "typed", summary: "new" });
  assert.deepEqual(merged.iconPair, latest.iconPair);
  const result = compareDraft(draft, latest, base);
  assert.deepEqual(
    result.differences.filter((row) => row.conflict).map((row) => row.label),
    ["localizations › en-US › name"],
  );
  assert.equal(result.differences.filter((row) => row.label.includes("iconPair")).length, 1);
  assert.equal(result.merge(new Set()).localizations.length, 1);
  assert.equal(draft.localizations[0].name, "typed");
});

const sections = [
  ["root", ""],
  ["parent", "root"],
  ["child", "parent"],
  ["other", ""],
  ["inactive", "root"],
  ["bad", "missing"],
].map(([publicId, parentPublicId]) => ({
  publicId,
  parentPublicId,
  ordinal: 0,
  versionPublicId: "v",
  status: publicId === "inactive" ? "archived" : "active",
})) as LayoutBase["categories"];
const published: ResourceFields = {
  canonicalId: "demo:item",
  kindCode: "item",
  entryTypeCode: "retired",
  defaultLocale: "en-US",
  localizations: [],
  definition: { remote: 2, removed: true },
  selectedSectionId: "parent",
  iconPair: { small: "32", large: "128" },
  renderFilePublicId: "",
};
const payload: ModResourceAutoDraft = {
  ...published,
  activeVersionId: "v",
  publishedRevisionId: "r1",
  importGeneration: "g1",
  selectedSectionId: "child",
  baseline: { ...published, definition: { remote: 1, removed: true } },
  definition: { removed: null, manual: "yes" },
  iconSmallFilePublicId: "new",
  iconFilePublicId: "",
  reason: "test",
};

test("M-200 M-202 M-725 recovery replays a patch on its original version, guards revision and import generations and omits half an icon", () => {
  assert.equal(resourceConflict(payload, "r1", "g1"), false);
  assert(resourceConflict(payload, "r2", "g1"));
  assert(resourceConflict(payload, "r1", "g2"));
  assert(resourceConflict({ ...payload, baseline: undefined }, "r1", "g1"));
  const { incomplete, fields } = restoreResource(payload, published);
  assert(incomplete);
  assert.deepEqual(fields.definition, { remote: 1, manual: "yes" });
  assert.equal(fields.entryTypeCode, "retired");
  assert.deepEqual(fields.iconPair, published.iconPair);
  const merged = mergeImported(fields, payload.baseline!, published);
  assert.deepEqual(merged.definition, { remote: 2, manual: "yes" });
});

test("M-201 M-726 creation keys accept the same tree only and reject a different version, archived, missing and cyclic parents", () => {
  const branch = sectionsForRoot(sections, resolveRootSection(sections, "child", "v")!);
  assert.deepEqual(
    branch.map((s) => s.publicId),
    ["root", "parent", "child"],
  );
  for (const [id, valid] of Object.entries({ root: true, child: true, other: false, inactive: false }))
    assert.equal(matchesResourceDraft("mod-resource:m:create:v:" + id, payload, "create", "m", "v", "", branch), valid);
  assert.equal(resourceEditorEditURL("create", "m", "", "v", "root"), "/mods/m/resources/new?version=v&section=root");
  assert(!matchesResourceDraft("mod-resource:m:edit:i:v", payload, "edit", "m", "v2", "i", branch));
  assert(!resolveRootSection(sections, "bad", "v"));
  assert(!resolveRootSection(sections, "child", "v2"));
  assert(!resolveRootSection([{ ...sections[0], parentPublicId: "root" }], "root", "v"));
});

test("M-198 M-199 M-721 M-919 later pages keep absolute slots, reversing edits is clean and deleted categories defer all rows to the server", () => {
  const rows = [505, 510, 550].map((ordinal, index) => ({
    ordinal,
    sectionPublicId: "child",
    resourcePublicId: "r" + index,
    similarGroupId: "g",
  })) as LayoutBase["resources"];
  const base: LayoutBase = { categories: sections.slice(1, 3), resources: rows, layouts: {} };
  const moved = reorderPage(rows, "r0", 1);
  assert.deepEqual(
    moved.map((r) => r.ordinal),
    [510, 505, 550],
  );
  assert.equal(layoutChanges(base, { ...base, resources: moved }, "root", false).resources.length, 2);
  assert(!layoutChanges(base, { ...base, resources: reorderPage(moved, "r0", -1) }, "root", false).dirty);
  const transferred = appendToCategory(rows, new Set(["r0"]), "root");
  assert.equal(transferred[0].similarGroupId, "");
  const removed = layoutChanges(
    base,
    {
      ...base,
      categories: [sections[1]],
      resources: rows.map((row) => ({ ...row, sectionPublicId: "root", ordinal: displaced, similarGroupId: "" })),
    },
    "root",
    false,
  );
  assert.deepEqual(removed.removedCategories, ["child"]);
  assert.deepEqual(removed.resources, []);
  assert(removed.dirty);
});

test("M-1086 M-728 recursive definition edits retain untouched branches and apply deletion patches consistently", () => {
  const base = { a: { x: 1, y: 2 }, untouched: { large: Array(1000).fill("constant") } };
  const removed = setDefinitionValue(base, ["a", "x"], undefined);
  const next = setDefinitionValue(removed, ["a", "y"], 3);
  assert.equal(base.untouched, next.untouched);
  const pending = initialDefinition(base, { ...base, untouched: { large: Array(10000).fill("draft") } });
  const changed = changeDefinition(pending, setDefinitionValue(pending.effective, ["a", "x"], 6), "a");
  assert.equal(changed.effective.untouched, pending.effective.untouched);
  assert.equal(changed.patch.untouched, pending.patch.untouched);
  assert.deepEqual(changed.effective.a, { x: 6, y: 2 });
  const patch = updateDefinitionPatch(base, definitionOverrides(base, removed), removed, next);
  assert.deepEqual(mergeDefinitions(base, patch), next);
  assert.equal(mergeDefinitions(base, patch).untouched, base.untouched);
  assert.equal(JSON.stringify(patch), '{"a":{"x":null,"y":3}}');
  assert.deepEqual(updateDefinitionPatch(base, patch, next, base), {});
});

test("M-727 consecutive edits keep AI corrections marked", () => {
  assert.equal(humanEditProvenance(humanEditProvenance("ai")), "human_corrected");
  assert.equal(humanEditProvenance("human"), "human");
  assert.equal(humanEditProvenance(), "human");
});

test("M-1173 M-1521 M-721 graph changes preserve sibling nodes and undo to the original layout", () => {
  const base = {
    a: { x: 0, y: 1, groupId: "group", parentResourcePublicId: "" },
    b: { x: 1, y: 1, groupId: "group", parentResourcePublicId: "a" },
    c: { x: 2, y: 2, groupId: "group", parentResourcePublicId: "b" },
  };
  assert(createsAdvancementCycle(base, "c", "a"));
  assert(!createsAdvancementCycle(base, "a", "c"));
  assert.deepEqual([...advancementDescendantIDs(base, "b")], ["b", "c"]);
  const moved = nudge(base, "b", "ArrowRight");
  assert.equal(moved.b.x, 1.1);
  assert.equal(moved.c, base.c);
  assert(!sameAdvancementLayouts(base, moved));
  assert(sameAdvancementLayouts(base, nudge(moved, "b", "ArrowLeft")));
  const result = undoLayout([cloneAdvancementLayouts(base)])!;
  assert(sameAdvancementLayouts(result.previous, base));
  assert.notEqual(result.previous.a, base.a);
  assert.equal(result.history.length, 0);
  assert.equal(undoLayout(result.history), undefined);
});
