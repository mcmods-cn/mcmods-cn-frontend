"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "./api";
import { defaultMarkdownConfig, normalizeMarkdownConfig, type MarkdownRendererConfig } from "./markdown-config";
import { realtimeQueryCoordinator } from "./realtime-query-cache.mts";

const configKey = "public-markdown-config";

export function invalidateSiteMarkdownConfig() {
  realtimeQueryCoordinator.invalidate(configKey);
}

export function useSiteMarkdownConfig() {
  const [config, setConfig] = useState(defaultMarkdownConfig);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void realtimeQueryCoordinator.readQuery(configKey, async () =>
        normalizeMarkdownConfig(await apiRequest<MarkdownRendererConfig>("/api/v1/markdown/config")),
        { maxAgeMs: 60_000 },
      ).then(value => { if (active) setConfig(value); }).catch(() => {
        // Keep the last usable settings, or the defaults during an initial outage.
      });
    };
    const unsubscribe = realtimeQueryCoordinator.subscribe(configKey, refresh);
    refresh();
    window.addEventListener("focus", refresh);
    return () => { active = false; unsubscribe(); window.removeEventListener("focus", refresh); };
  }, []);
  return config;
}
