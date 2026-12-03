import assert from "node:assert/strict";
import test from "node:test";
import { appendPermissionEntries, isRoleBinding, saveChangedPermissionNodes } from "./permission-editor.mts";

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
  const save = () => saveChangedPermissionNodes(baseline, draft, async code => remote.get(code), async body => {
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
  const read = Promise.withResolvers<string>();
  const saved = saveChangedPermissionNodes(new Map([["A", "a"]]), [{ code: "A", body: "aa" }],
    () => read.promise, async () => assert.fail("expired write"), () => current, String);
  current = false;
  read.resolve("a");
  await saved;
});
