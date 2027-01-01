// Run from the supervising rollout job *after* the one-shot switch has exited.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";

function portNumber(value) {
  if (!/^[1-9]\d{0,4}$/.test(value) || Number(value) > 65535) throw new Error("Expected a listener port");
  return Number(value);
}

export function verifyOwner(unit, properties, membership) {
  const { ActiveState, MainPID, ControlGroup } = properties;
  if (ActiveState !== "active" || !/^[1-9]\d*$/.test(MainPID) || !ControlGroup?.endsWith("/" + unit)
      || !membership.split("\n").some(row => row.split(":")[2] === ControlGroup))
    throw new Error(`Web process outside the active ${unit} service`);
  return MainPID;
}

async function owner(unit) {
  const { stdout } = await promisify(execFile)("systemctl", [
    "show", "--property=ActiveState,MainPID,ControlGroup", unit,
  ], { timeout: 5000 });
  const properties = Object.fromEntries(stdout.trim().split("\n").map(row => row.split("=")));
  if (!/^[1-9]\d*$/.test(properties.MainPID)) throw new Error("No web service PID");
  return verifyOwner(unit, properties, await readFile(`/proc/${properties.MainPID}/cgroup`, "utf8"));
}

async function probe(port, path) {
  const url = `http://127.0.0.1:${port}${path}`;
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000) });
  const body = await response.text();
  if (response.status !== 200 || (path === "/" && !/<main\b/i.test(body)) ||
      (path === "/api/ready" && JSON.parse(body)?.data?.status !== "ready"))
    throw new Error(`Failed release probe ${url} (HTTP ${response.status})`);
}

export async function checkWebRelease(webPort, apiPort, readOwner = owner, wait = ms => sleep(ms)) {
  const web = portNumber(webPort), api = portNumber(apiPort);
  const unit = `mcmods-web@${web}.service`;
  const started = performance.now();
  const pid = await readOwner(unit);
  for (const at of [0, 15000, 60000]) {
    if (at) await wait(Math.max(0, started + at - performance.now()));
    await Promise.all([probe(web, "/api/ready"), probe(web, "/"), probe(api, "/ready")]);
    if (pid !== await readOwner(unit)) throw new Error(`${unit} restarted during verification`);
    console.log(`${unit} pid=${pid} +${at / 1000}s web and API ready`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await checkWebRelease(process.argv[2], process.argv[3]);
}
