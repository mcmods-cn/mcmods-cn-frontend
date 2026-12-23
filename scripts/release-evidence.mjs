import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function buildIdentity(env) {
  const sha = env.GITHUB_SHA;
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Invalid commit");
  const fields = Object.keys(env).filter(key => key.startsWith("NEXT_PUBLIC_") || key === "PUBLIC_ORIGIN_ALLOWLIST").sort();
  // Keep interior whitespace and order, both can change inlined build bytes.
  const config = fields.map(key => {
    const value = env[key].trim();
    if (value !== env[key] || /[\r\n]/.test(value)) throw new Error("Normalize public variable " + key);
    return [key, value];
  });
  const digest = createHash("sha256").update(JSON.stringify(config)).digest("hex");
  const deployment = env.DEPLOYMENT_OVERRIDE || sha + "-" + digest.slice(0, 40);
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,95}$/.test(deployment)) throw new Error("Invalid deployment");
  return { sha, digest, deployment };
}

export function selectEvidence(pages, jobs, env, arch) {
  const { sha } = buildIdentity(env);
  const run = env.GITHUB_RUN_ID;
  const prefix = "native-" + run + "-" + sha + "-" + arch + "-";
  const successful = new Set(jobs.flatMap(page => page.jobs)
    .filter(job => job.name === "native-" + arch && job.conclusion === "success" &&
      job.head_sha === sha && String(job.run_id) === run).map(job => job.run_attempt));
  const candidates = pages.flatMap(page => page.artifacts)
    .filter(a => !a.expired && a.name.startsWith(prefix) &&
      String(a.workflow_run?.id) === run && a.workflow_run.head_sha === sha)
    .map(a => ({ id: a.id, digest: a.digest, attempt: Number(a.name.slice(prefix.length)), name: a.name }))
    .filter(a => a.name === prefix + a.attempt && a.attempt > 0 && a.attempt <= Number(env.GITHUB_RUN_ATTEMPT) && successful.has(a.attempt))
    .sort((a, b) => b.attempt - a.attempt);
  const found = candidates[0];
  if (!Number.isSafeInteger(found?.id) || !/^sha256:[0-9a-f]{64}$/.test(found.digest) || candidates[1]?.attempt === found.attempt) {
    throw new Error("Missing or ambiguous successful evidence for " + arch);
  }
  return found;
}

function identity(env, arch, attempt) {
  const build = buildIdentity(env);
  if (build.digest !== env.EXPECTED_CONFIG || build.deployment !== env.NEXT_DEPLOYMENT_ID) throw new Error("Release configuration changed since gates");
  return { ...build, arch, run: env.GITHUB_RUN_ID, attempt };
}

const json = file => JSON.parse(readFileSync(file, "utf8"));
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, arch] = process.argv.slice(2);
  const env = process.env;
  if (command === "plan") {
    const { deployment, digest } = buildIdentity(env);
    console.log("deployment=" + deployment);
    console.log("config=" + digest);
  } else if (command === "record") {
    const info = identity(env, env.ARCH, Number(env.GITHUB_RUN_ATTEMPT));
    writeFileSync("evidence/identity.json", JSON.stringify(info));
    writeFileSync("evidence/config.sha256", info.digest + "\n");
  } else if (command === "select") {
    const selected = selectEvidence(json("artifacts.json"), json("jobs.json"), env, arch);
    writeFileSync("release/" + arch + ".json", JSON.stringify(selected));
    console.log(selected.id);
  } else if (command === "verify") {
    const { attempt } = json("release/" + arch + ".json");
    const expected = identity(env, arch, attempt);
    const read = name => readFileSync(arch + "/" + name, "utf8").trim();
    const image = "ghcr.io/" + env.GITHUB_REPOSITORY.toLowerCase();
    const digest = json(arch + "/build.json")["containerimage.digest"];
    if (read("identity.json") !== JSON.stringify(expected) || read("config.sha256") !== expected.digest ||
        read("BUILD_ID") !== expected.deployment || json(arch + "/manifest.json").deploymentId !== expected.deployment ||
        !/^sha256:[0-9a-f]{64}$/.test(digest) || read("ref") !== image + "@" + digest) throw new Error("Invalid native evidence for " + arch);
  } else throw new Error("Invalid release command");
}
