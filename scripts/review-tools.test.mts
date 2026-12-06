import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join, resolve, sep } from "node:path";
import test from "node:test";
import { compareReview } from "./compare-review.mjs";
import { checkBindings } from "./audit-contracts.mjs";

test("dynamic contracts report route, expression, verb and request field drift", () => {
  const binding = { file: "review.ts", expression: "reviewURL", method: "PATCH", paths: ["/reviews/{id}"], fields: ["note"] };
  const call = { ...binding, methods: ["PATCH"], requestFields: ["note"] };
  const route = { Method: "PATCH", Path: "/reviews/{id}" };
  assert.deepEqual(checkBindings([call], [route], [binding]), []);
  for (const changed of [{ expression: "other" }, { methods: ["POST"] }, { requestFields: [] }]) {
    assert(checkBindings([{ ...call, ...changed }], [route], [binding]).length);
  }
  assert(checkBindings([call], [], [binding]).length);
});

test("baseline deletions retain the source blob across worktree, index, committed rename and deletion", () => {
  const dir = mkdtempSync(join(tmpdir(), "review-compare-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  try {
    git("init", "-q");
    for (const file of ["a", "b"]) writeFileSync(join(dir, file), file);
    git("add", ".");
    // Construct detached fixture trees with plumbing; the user's branch and index are never involved.
    const tree = git("write-tree");
    const commit = (tree: string) => git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit-tree", tree, "-m", "fixture");
    const base = commit(tree);
    rmSync(join(dir, "a"));
    const removed = (target: string, evidence = {}): { presence: string; status?: string; baselineBlob?: string } => compareReview(dir, base, target, evidence).items.find((item: { path: string }) => item.path === "a")!;
    assert.equal(removed("worktree").status, "pending");
    assert.equal(removed("index").presence, "retained");
    git("add", "-u"); assert.equal(removed("index").status, "pending");
    renameSync(join(dir, "b"), join(dir, "c")); git("add", "-A");
    const target = commit(git("write-tree"));
    const blob = removed(target).baselineBlob;
    for (const note of [false, true, " TRUE ", "false"]) assert.equal(removed(target, { a: { baselineBlob: blob, reason: "Retired", review: note } }).status, "pending");
    assert.equal(removed(target, { a: { baselineBlob: blob, reason: "Removed unused input", review: "Verified its callers were retired" } }).status, "reviewed");
    assert.equal(removed(target, { a: { baselineBlob: "old", reason: "Removed", review: "Examined callers" } }).status, "pending");
    const report = compareReview(dir, base, target);
    assert.equal(report.baselineCount, 2); assert.equal(report.targetCount, 1);
    assert.deepEqual(report.items.map((row: { presence: string }) => row.presence), ["deleted", "deleted", "added"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const auditDirectory = fileURLToPath(new URL("../../mcmods-cn-backend/tools/audit/", import.meta.url));
test("shared snapshot evaluator rejects boolean notes on an actual frontend baseline blob", {
  skip: !existsSync(join(auditDirectory, "review_snapshot.py")) && "requires the sibling audit checkout",
}, () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const git = (...args: string[]) => execFileSync("git", ["-c", "safe.directory=" + resolve(root).split(sep).join("/"), ...args], { cwd: root });
  const commit = git("rev-parse","HEAD").toString().trim();
  const file = "app/_lib/auth.ts";
  const oid = git("rev-parse", commit + ":" + file).toString().trim();
  const content = git("cat-file","blob",oid);
  const sha = createHash("sha256").update(content).digest("hex");
  const lines = content.toString().trimEnd().split("\n").length;
  const result = execFileSync(process.platform === "win32" ? "python" : "python3", ["-B","-c",`
import json, sys
from review_snapshot import evaluate
commit, oid, sha, length = sys.argv[1:]
length = int(length)
def status(note, fingerprint=sha, stop=length):
    record = {"baseline_commit":commit,"blob_sha":oid,"final_sha256":fingerprint,"read_ranges":[[1,stop]],"status":"reviewed","semantic_review":note}
    return evaluate([("frontend",record)],commit,oid,sha,length,{})["status"]
print(json.dumps([status(n) for n in (False,"  FaLsE ","TRUE","Followed the frontend session lifecycle")] + [status("Reviewed","0"*64),status("Reviewed",stop=length-1)]))
`,commit,oid,sha,String(lines)],{cwd:auditDirectory,encoding:"utf8"});
  assert.deepEqual(JSON.parse(result),["reviewing","reviewing","reviewing","reviewed","stale","reviewing"]);
});
