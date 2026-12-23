import assert from "node:assert/strict";
import test from "node:test";
import { draftProjectURL, modDraftProject } from "./draft-project-link.mts";
import { loginReturnHref } from "./navigation.ts";
import { parseProjectImportQuery } from "./project-import-query.mts";

test("completed mod drafts resolve the stable project across pending, approved and rejected renames", () => {
  for (const status of ["reviewing", "approved", "rejected"] as const) {
    const target = modDraftProject("project01", status === "approved" ? "new-name" : "old-name");
    assert.equal(target.projectKey, "mod:project01");
    assert.equal(draftProjectURL({ kind: "mod", status, targetUrl: target.targetUrl, editUrl: "/mods/old-name/edit" }), "/project01");
    const legacy = draftProjectURL({ kind: "mod", status, targetUrl: "/mods/new-name", editUrl: "/mods/old-name/edit" });
    assert.equal(legacy, status === "approved" ? "/mods/new-name" : "/mods/old-name");
  }
});

test("login returns to the full internal resource, import and recipient queries", () => {
  for (const [path, query] of [
    ["/mods/test/resources/new", "version=v&section=s"], ["/mods/test/resources/item/edit", "version=v&section=s"],
    ["/modpacks/new", "method=modrinth&url=https%3A%2F%2Fmodrinth.com%2Fmodpack%2Fexample"],
    ["/messages", "to=user"], ["/plugins/new", "draft=draft0001"],
  ]) {
    const href = loginReturnHref(path, path, query);
    assert.equal(new URL(href, "https://example.test").searchParams.get("next"), path + "?" + query);
  }
  assert.equal(loginReturnHref("/login", "/login", "next=%2Fmods%2Fnew"), "/login?next=%2Fmods%2Fnew");
  assert.equal(loginReturnHref("/login", "/login", "next=%2Flogin"), "/login");
  assert.equal(loginReturnHref("//external.test", "//external.test", "x=y"), "/login?next=%2F");
});

test("Next repeated import parameters are rejected before an editor can start a job", () => {
  const allowed = "plugin";
  for (const input of [{ url: ["a", "b"] }, { method: ["x"] }, { provider: ["x"] }, { method: "modrinth", provider: "curseforge" },
    { url: "a", method: "github" }, { method: "modrinth", url: "  " }]) assert.equal(parseProjectImportQuery(input, allowed), null);
  assert.deepEqual(parseProjectImportQuery({}, allowed), { importMethod: "manual", importURL: "" });
  assert.deepEqual(parseProjectImportQuery({ method: "modrinth", url: " https://modrinth.com/plugin/a/files?secret=private#details " }, allowed), { importMethod: "modrinth", importURL: "https://modrinth.com/plugin/a" });
});
