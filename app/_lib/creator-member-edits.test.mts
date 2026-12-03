import assert from "node:assert/strict";
import test from "node:test";
import { mergeTeamMembers, membershipKey, sameTeamMemberships, validTeamMembers } from "./creator-member-edits.mts";

const member = (creatorId: string, roleId = "author", title = "") => ({ creatorId, roleId, title });
const a = member("a"), b = member("b"), c = member("c");

test("team membership edits preserve independent additions, removals and title changes", () => {
  assert.deepEqual(mergeTeamMembers([a], [a, b], [a, c]), { members: [a, c, b], conflicts: [] });
  assert.deepEqual(mergeTeamMembers([a, b], [a, b, c], [b]).members, [b, c]);
  assert.deepEqual(mergeTeamMembers([a, b], [a], [{ ...a, title: "new" }, b]).members, [{ ...a, title: "new" }]);
});

test("concurrent edits of the same membership require review and same changes converge", () => {
  const mine = { ...a, title: "mine" }, theirs = { ...a, title: "theirs" };
  assert.deepEqual(mergeTeamMembers([a], [mine], [theirs, b]), { members: [mine, b], conflicts: [membershipKey(a)] });
  assert.deepEqual(mergeTeamMembers([a], [], [theirs]).conflicts, [membershipKey(a)]);
  assert.deepEqual(mergeTeamMembers([a], [mine], [mine]).conflicts, []);
});

test("one author may hold several distinct roles and cannot hold the same role twice", () => {
  assert.equal(validTeamMembers([a, member("a", "editor")]), true);
  assert.equal(validTeamMembers([a, { ...a, title: "extra" }]), false);
  assert.equal(validTeamMembers([member("a", "")]), false);
});

test("readback distinguishes a lost addition from a concurrent unrelated addition", () => {
  const expectedOn = (latest: typeof a[]) => mergeTeamMembers([a], [a, b], latest).members;
  assert.equal(sameTeamMemberships([a, c], expectedOn([a, c])), false);
  assert.equal(sameTeamMemberships([a, c, b], expectedOn([a, c, b])), true);
  assert.equal(sameTeamMemberships([a], [{ ...a, title: "new" }]), false);
});
