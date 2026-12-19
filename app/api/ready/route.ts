import { locallyReady, probe } from "../../_lib/frontend-probe.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return probe(await locallyReady() ? "ready" : "not_ready", false);
}

export async function HEAD() {
  return probe(await locallyReady() ? "ready" : "not_ready", true);
}
