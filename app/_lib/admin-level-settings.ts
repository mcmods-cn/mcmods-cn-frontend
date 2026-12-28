import { captureAuthenticatedSession } from "./auth";
import { withVerifiedSession } from "./verified-session-write";
import type { LevelConfig } from "./community-api";
import { ApiError, apiRequest } from "./api";
import { sameLevels } from "./level-edit.mts";
export { sameLevels };

export function changedLevels(error: unknown) {
  if (!(error instanceof ApiError) || error.code !== "LEVEL_CONFIG_CHANGED") return;
  const current = (error.details as { current?: LevelConfig })?.current;
  if (current && Number.isSafeInteger(current.version) && Number(current.version) > 0 &&
      typeof current.roleTrackCode === "string" && Array.isArray(current.levelThresholds) &&
      current.levelThresholds.every(Number.isSafeInteger)) return current;
}

export async function saveLevels(token: string, base: LevelConfig, draft: LevelConfig, conflict: string) {
  if (sameLevels(base, draft)) return base;
  const path = "/api/v1/admin/levels/config";
  const session = captureAuthenticatedSession(token);
  return withVerifiedSession(token, session, async (verify, signal) => {
    const current = await apiRequest<LevelConfig>(path, { cache: "no-store", signal }, token);
    if (sameLevels(current, draft)) return current;
    if (!Number.isSafeInteger(current.version) || Number(current.version) <= 0) throw new Error(conflict);
    if (base.version !== current.version || !sameLevels(base, current)) {
      throw new ApiError(conflict, 409, "LEVEL_CONFIG_CHANGED", 0, { current });
    }
    const { roleTrackCode, levelThresholds } = draft;
    await verify();
    return apiRequest<LevelConfig>(path, { method: "PUT", signal, body: JSON.stringify({ version: current.version, roleTrackCode, levelThresholds }) }, token);
  });
}
