import assert from "node:assert/strict";
import test from "node:test";
import { parseCatalogPreview, contentReviewHistoryHref, parseRevisionPreview, reviewChanges } from "./admin-review-preview.mts";

const envelope = () => ({ id: "oct02rev1", projectId: "oct02prj1", entityType: "project_changelog", status: "pending", snapshot: { eventAt: "2026-10-02T00:00:00Z", minecraftVersions: ["1.21"], projectVersion: "1.0", defaultLocale: "en-US", localizations: [{ locale: "en-US", bodyMarkdown: '<script>alert("inert")</script>' }] } });
test("review previews accept the typed pending proposal and preserve untrusted text as text", () => {
  const value = envelope();
  assert.deepEqual(parseRevisionPreview(value, value.id), value);
});
test("published changelog edits accept the optional baseline only as a public revision ID", () => {
  const proposal = envelope();
  const snapshot = { ...proposal.snapshot, baseRevisionId: "oct02base" };
  const parse = (fields: object) => parseRevisionPreview({ ...proposal, snapshot: { ...snapshot, ...fields } }, proposal.id);
  assert.deepEqual(parse({}).snapshot, snapshot);
  for (const baseRevisionId of [null, "", "not/an/id", 123]) assert.throws(() => parse({ baseRevisionId }));
  assert.throws(() => parse({ extra: "unauthorized" }));
});

test("review previews reject wrong identities, states, types and unexpected sensitive fields", () => {
  for (const patch of [{ id: "oct02rev2" }, { projectId: 123 }, { projectId: "invalid" }, { status: "approved" }, { entityType: "user" }, { accessKeySecret: "synthetic forbidden field" }]) {
    assert.throws(() => parseRevisionPreview({ ...envelope(), ...patch }, "oct02rev1"));
  }
});
test("review previews reject malformed or unexpected nested snapshots", () => {
  for (const snapshot of [null, [], {}, { ...envelope().snapshot, localizations: [{ locale: "en-US", bodyMarkdown: "ok", secret: "synthetic" }] }, { ...envelope().snapshot, minecraftVersions: "1.21" }, { ...envelope().snapshot, eventAt: "invalid" }]) {
    assert.throws(() => parseRevisionPreview({ ...envelope(), snapshot }, "oct02rev1"));
  }
});

test("every queue source has an explicit destination and unidentified creators never resolve to a mod", () => {
  const target = { id: "revision1", title: "", modSiteId: "example01" };
  const path = (source: string, title = "") => contentReviewHistoryHref({ ...target, title, source });
  for (const [source, route] of Object.entries({
    revision: "mods", mod_content: "mods", entry: "mods", modpack: "modpacks", plugin: "plugins", map: "maps",
    resource_pack: "resource-packs", shader_pack: "shaders", datapack: "datapacks", addon: "addons",
  })) assert.equal(path(source), "/" + route + "/example01/history");
  for (const [source, route] of Object.entries({
    blueprint: "blueprints", skin: "skins", tutorial: "tutorials", issue: "issues", news: "news", discussion: "discussions",
  })) assert.equal(path(source), "/" + route + "/example01");
  assert.equal(path("export"), "/mods/example01/history?importRevisionId=revision1");
  assert.equal(path("creator", "Author: Team: A"), "/authors/example01");
  assert.equal(path("creator", "Team: B"), "/teams/example01");
  for (const source of ["creator", "catalog", "localization", "unknown", "constructor"]) assert.equal(path(source), "");
  assert.equal(contentReviewHistoryHref({ ...target, source: "changelog", modSiteId: "/maps/workshop" }), "/maps/workshop?tab=changelog");
  assert.equal(contentReviewHistoryHref({ ...target, source: "changelog", modSiteId: "//other.example" }), "");
});

test("diffs exclude unchanged fields and locale reordering but retain deletions and individual dependency edits", () => {
  const en = { locale: "en-US", summary: "same" };
  const zh = { locale: "zh-CN", summary: "旧值" };
  const changes = reviewChanges(
    { localizations: [en, zh], tags: ["old"], relationships: [{ name: "One", type: "optional" }], siteId: "test" },
    { localizations: [{ ...zh, summary: "新值" }, en], tags: [], relationships: [{ name: "One", type: "required" }], siteId: "test" },
  );
  assert.deepEqual(changes.map(item => [item.field + item.path, item.before, item.after]), [
    ["localizations · zh-CN · summary", "旧值", "新值"],
    ["tags[1]", "old", undefined],
    ["relationships[1] · type", "optional", "required"],
  ]);
});

test("catalog review binds the subject, aggregate and language on both sides", () => {
  const row = { subjectPublicId: "target001", subjectType: "tag", locale: "en-US", name: "New", contentMarkdown: "Body" };
  const value = { id: "preview01", targetId: row.subjectPublicId, aggregateType: "catalog_localization", status: "pending", before: { ...row, name: "Old" }, after: row };
  assert.equal(parseCatalogPreview(value, value.id, value.aggregateType).before?.name, "Old");
  for (const patch of [{ locale: "other" }, { subjectPublicId: "wrong0001" }, { privateKey: "private" }]) {
    assert.throws(() => parseCatalogPreview({ ...value, before: { ...row, ...patch } }, value.id, value.aggregateType));
  }
  assert.throws(() => parseCatalogPreview(value, value.id, "catalog_editor_recipe"));
});
