import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function git(repo, ...args) {
  return execFileSync("git", ["-c", "safe.directory=" + resolve(repo).replaceAll("\\", "/"), ...args],
    { cwd: repo, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}

function fixedTree(repo, ref) {
  const commit = git(repo, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}").trim();
  const files = new Map();
  for (const entry of git(repo, "ls-tree", "-rz", commit).split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t");
    files.set(entry.slice(tab + 1), entry.slice(0, tab).split(" ")[2]);
  }
  return { commit, files };
}

function currentFiles(repo, target) {
  if (target !== "index" && target !== "worktree") return fixedTree(repo, target);
  const files = new Map();
  for (const entry of git(repo, "ls-files", "-sz").split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t"), path = entry.slice(tab + 1);
    if (target === "index" || existsSync(resolve(repo, path))) files.set(path, entry.slice(0, tab).split(" ")[1]);
  }
  return { commit: target, files };
}

export function compareReview(repo, baseline, target, evidence = {}) {
  const before = fixedTree(repo, baseline), after = currentFiles(repo, target);
  const paths = [...new Set([...before.files.keys(), ...after.files.keys()])].sort();
  const validNote = value => typeof value === "string" && value.trim() && !/^(true|false|not[_ ]reviewed|not[_ ]verified)$/i.test(value.trim());
  const items = paths.map(path => {
    if (after.files.has(path)) return { path, presence: before.files.has(path) ? "retained" : "added" };
    const proof = Object.hasOwn(evidence, path) && evidence[path];
    const blob = before.files.get(path);
    const reviewed = proof?.baselineBlob === blob && validNote(proof.reason) && validNote(proof.review);
    return { path, presence: "deleted", baselineBlob: blob, status: reviewed ? "reviewed" : "pending",
      ...(reviewed && { reason: proof.reason, review: proof.review }) };
  });
  return { baseline: before.commit, target: after.commit, baselineCount: before.files.size, targetCount: after.files.size, items };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [baseline, target, evidenceFile] = process.argv.slice(2);
  if (!baseline || !target) throw new Error("Usage: node scripts/compare-review.mjs BASELINE TARGET|index|worktree [EVIDENCE.json]");
  const report = compareReview(process.cwd(), baseline, target, evidenceFile ? JSON.parse(readFileSync(evidenceFile, "utf8")) : {});
  console.log(JSON.stringify(report, null, 2));
  if (report.items.some(item => item.status === "pending")) process.exitCode = 1;
}
