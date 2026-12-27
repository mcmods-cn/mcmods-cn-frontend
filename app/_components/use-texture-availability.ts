"use client";

import { useCallback, useMemo } from "react";
import { readFailure } from "../_lib/api-error.mts";
import { loadSkinService } from "../_lib/skin-api";
import { useSectionData } from "./use-section-data";

export function useTextureAvailability(token: string, permitted: boolean) {
  const { data, error, loading, refresh } = useSectionData(useCallback(
    (signal: AbortSignal) => loadSkinService(token, AbortSignal.any([signal, AbortSignal.timeout(10_000)])),
    [token],
  ), permitted && !!token);
  const failure = useMemo(() => error ? readFailure(error) : undefined, [error]);
  return { data, failure, loading, refresh, available: permitted && data?.textureUploadEnabled === true && !failure };
}
