"use client";

import { useEffect, useRef, useState } from "react";
import { readCollection } from "../_lib/collection-api";
import { useI18n } from "../_lib/i18n-provider";
import type { ServerDetail } from "../_lib/server-api";
import { IconButton } from "./ui/icon-button";

// Public list responses omit the address. Fetch it only on a copy request,
// then keep it selectable even when browser clipboard permission is denied.
export function ServerAddress({ address, id }: { address?: string; id: string }) {
  const { t } = useI18n();
  const [resolved, setResolved] = useState("");
  const [state, setState] = useState<"idle" | "pending" | "copied" | "failed">("idle");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 2400);
    return () => clearTimeout(timer);
  }, [state]);
  const value = address || resolved;
  async function copy() {
    if (pending.current) return;
    const request = pending.current = new AbortController();
    setState("pending");
    try {
      const text = value || (await readCollection<Pick<ServerDetail, "address">>(
        `/api/v1/servers/${encodeURIComponent(id)}`, ["modLimit"], { signal: request.signal, cache: "no-store" },
      )).address?.trim();
      if (!text) throw new Error("Missing server address");
      request.signal.throwIfAborted();
      setResolved(text);
      await navigator.clipboard.writeText(text);
      if (!request.signal.aborted) setState("copied");
    } catch {
      if (!request.signal.aborted) setState("failed");
    } finally {
      pending.current = null;
    }
  }
  return <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm [overflow-wrap:anywhere]">
    {value && <code className="min-w-0 select-all">{value}</code>}
    <IconButton icon={state === "copied" ? "check" : "copy"} label={t("interaction.copyAddress")}
      tone={state === "copied" ? "accent" : "neutral"} busy={state === "pending"} onClick={copy} />
    <span role="status" className="text-xs empty:hidden">
      {state === "copied" && t("interaction.copied")}
      {state === "failed" && t(value ? "common.copyFailed" : "common.retry")}
    </span>
  </div>;
}
