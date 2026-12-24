import assert from "node:assert/strict";
import test from "node:test";
import { appendPermissionEntries, isRoleBinding, normalizeGrantCode, permissionTokens, validGrantCodes, saveChangedPermissionNodes } from "./permission-editor.mts";

test("user grants append to the current draft once and role memberships always allow", () => {
  const original = [{ code: "group.owner", allow: true, expiresAt: "" }];
  const next = appendPermissionEntries(original, ["group.owner", "group.editor", "post.write", "post.write"], false, "2027-01-01", true);
  assert.deepEqual(next.map(({ code, allow }) => [code, allow]), [["group.owner", true], ["group.editor", true], ["post.write", false]]);
  assert.equal(isRoleBinding(" Group.moderator "), true);
  assert.equal(isRoleBinding("project.group.admin"), false);
  assert.equal(original.length, 1);
});

test("permission catalog saves dirty nodes independently and retries only unconfirmed nodes", async () => {
  const baseline = new Map([["A", "a"], ["B", "b"], ["C", "c"]]);
  const remote = new Map(baseline).set("B", "foreign edit");
  const draft = [{ code: "A", body: "aa" }, { code: "B", body: "b" }, { code: "C", body: "cc" }];
  const writes: string[] = [];
  let offline = true;
  const save = () => saveChangedPermissionNodes(baseline, draft, async () => new Map(remote), async body => {
    writes.push(body);
    if (body === "cc" && offline) throw Error("offline");
    remote.set(body[0].toUpperCase(), body);
  }, () => true, code => code + " changed");
  await assert.rejects(save, /offline/);
  assert.equal(baseline.get("A"), "aa");
  offline = false;
  await save();
  assert.deepEqual(writes, ["aa", "cc", "cc"]);
  assert.equal(remote.get("B"), "foreign edit");
  draft[0].body = "new local edit";
  remote.set("A", "foreign edit");
  await assert.rejects(save, /A changed/);
  assert.equal(writes.length, 3);
});

test("permission catalog reads completing after a session change cannot write", async () => {
  let current = true;
  const read = Promise.withResolvers<Map<string, string>>();
  const saved = saveChangedPermissionNodes(new Map([["A", "a"]]), [{ code: "A", body: "aa" }],
    () => read.promise, async () => assert.fail("expired write"), () => current, String);
  current = false;
  read.resolve(new Map([["A", "a"]]));
  await saved;
});

test("grant tokens replace the incomplete search and normalize concrete codes without rewriting templates", () => {
  assert.deepEqual(permissionTokens("FOO.Read,foo.read log"), { selected: ["foo.read"], query: "log" });
  assert.equal(normalizeGrantCode(" Project.Edit.<projectID> "), "project.edit.<projectID>");
  assert.equal(validGrantCodes(["project.edit.<projectID>"]), false);
  assert.equal(validGrantCodes(["x.y.[id]"]), false);
  assert.equal(validGrantCodes(["x.y", "x.y"]), false);
  assert.equal(validGrantCodes(["log"]), false);
  assert.equal(validGrantCodes(["project.edit.abcdef123", "quota.limit.0"]), true);
  assert.equal(appendPermissionEntries([{ code: "log.read", allow: false }], ["LOG.READ"], true, "").length, 1);
});

test("a hundred translation edits take two catalog reads, skip conflicts, and bound writes", async () => {
  const edits = Array.from({ length: 100 }, (_, i) => ({ code: String(i), body: "new:" + i }));
  const baseline = new Map(edits.map(({ code }) => [code, "initial"]));
  const remote = new Map(baseline).set("40", "foreign");
  let reads = 0, active = 0, peak = 0, writes = 0;
  await assert.rejects(saveChangedPermissionNodes(baseline, edits, async () => {
    reads++;
    return new Map(remote);
  }, async body => {
    peak = Math.max(++active, peak);
    await Promise.resolve();
    remote.set(body.slice(4), body);
    active--; writes++;
  }, () => true, code => "conflict " + code), /conflict 40/);
  assert.equal(reads, 2);
  assert.equal(writes, 99);
  assert.equal(peak, 4);
  assert.equal(remote.get("40"), "foreign");
  assert.equal(baseline.get("99"), "new:99");
});
