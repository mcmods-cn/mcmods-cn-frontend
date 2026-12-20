import { probe } from "../../_lib/frontend-probe.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return probe("alive", false);
}

export async function HEAD() {
  return probe("alive", true);
}
