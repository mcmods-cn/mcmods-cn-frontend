import { captureAuthenticatedSession } from "./auth";
import { withVerifiedSession } from "./verified-session-write";
import type { LevelConfig } from "./community-api";
import { apiRequest } from "./api";

export function sameLevels(a: LevelConfig, b: LevelConfig) {
  return a.roleTrackCode === b.roleTrackCode && JSON.stringify(a.levelThresholds) === JSON.stringify(b.levelThresholds);
}

export async function saveLevels(token: string, base: LevelConfig, draft: LevelConfig, conflict: string) {
  if (sameLevels(base, draft)) return base;
  const path = "/api/v1/admin/levels/config";
  const session = captureAuthenticatedSession(token);
  return withVerifiedSession(token, session, async (verify, signal) => {
    const current = await apiRequest<LevelConfig>(path, { cache: "no-store", signal }, token);
    if (sameLevels(current, draft)) return current;
    if (!Number.isSafeInteger(current.version) || !current.version || base.version !== current.version || !sameLevels(base, current)) throw new Error(conflict);
    const { roleTrackCode, levelThresholds } = draft;
    await verify();
    return apiRequest<LevelConfig>(path, { method: "PUT", signal, body: JSON.stringify({ version: current.version, roleTrackCode, levelThresholds }) }, token);
  });
}
