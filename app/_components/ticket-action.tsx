"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { API_BASE_URL, apiRequest } from "../_lib/api";
import { captureAuthenticatedSession, useAuthSnapshot } from "../_lib/auth";
import { downloadTicket, ticketOrigins } from "../_lib/download-ticket.mts";
import { useI18n } from "../_lib/i18n-provider";
import { pendingWrite } from "../_lib/write-intent.mts";

type Ticket = { url: string; expiresAt?: string; filename?: string };
type Link = { href: string; expires: number; current: () => boolean; filename?: string };

// The lifetime of the rendered row owns both the request and its short-lived link.
// A second user gesture opens the destination, even with strict popup blocking.
export function TicketAction({ path, token, children, disabled, source, fileName, stamped, evidence, primary, issued, objectKey }: {
  path: string; token: string; children: ReactNode; disabled?: boolean; source?: string; fileName?: string;
  objectKey?: string; stamped?: boolean; evidence?: boolean; primary?: boolean; issued?: () => void;
}) {
  const { t } = useI18n();
  const route = usePathname() + "?" + useSearchParams().toString();
  const { generation, user } = useAuthSnapshot();
  const start = useRef<() => void>(() => {});
  const onIssued = useRef(issued);
  useLayoutEffect(() => { onIssued.current = issued; }, [issued]);
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [link, setLink] = useState<Link>();
  useLayoutEffect(() => {
    const controller = new AbortController();
    const view = location.pathname + location.search;
    const session = captureAuthenticatedSession(token, user?.id);
    const signal = AbortSignal.any([controller.signal, session.signal]);
    const current = () => !signal.aborted && view === location.pathname + location.search && (!token || session.isCurrent());
    let timer: number | undefined;
    queueMicrotask(() => {
      if (!controller.signal.aborted) { setLink(undefined); setBusy(false); setFailed(false); }
    });
    async function prepare() {
      if (disabled || request.current || !current()) return;
      request.current = controller;
      setBusy(true); setFailed(false);
      try {
        const intent = stamped ? await pendingWrite(sessionStorage, user?.id || "guest", path, {}) : undefined;
        if (!current()) return;
        const result = await apiRequest<Ticket>(path, {
          method: "POST", signal, body: objectKey ? JSON.stringify({ objectKey }) : evidence ? "{}" : undefined,
          headers: intent ? { "Idempotency-Key": intent.key } : undefined,
        }, token);
        if (!current()) return;
        intent?.settle();
        const ticket = downloadTicket(result, API_BASE_URL, ticketOrigins(process.env.NEXT_PUBLIC_CSP_CONNECT_ORIGINS || "", source));
        if (!ticket) throw new Error("Invalid ticket");
        setLink({ ...ticket, current, filename: result.filename || fileName });
        timer = window.setTimeout(() => setLink(undefined), ticket.expires - Date.now());
        onIssued.current?.();
      } catch {
        if (current()) setFailed(true);
      } finally {
        if (request.current === controller) request.current = null;
        if (!signal.aborted) setBusy(false);
      }
    }
    start.current = prepare;
    return () => {
      controller.abort();
      clearTimeout(timer);
      request.current = null;
    };
  }, [disabled, evidence, fileName, generation, objectKey, path, route, source, stamped, token, user?.id]);
  const className = (primary ? "button-primary" : "button-secondary") + " focus-ring";
  if (link) return <a className={className} href={link.href} target="_blank" rel="noopener noreferrer" download={link.filename}
    onClick={event => {
      if (!link.current() || link.expires <= Date.now()) { event.preventDefault(); setLink(undefined); }
    }}>{children}<span aria-hidden="true"> ↗</span></a>;
  return <>
    <button className={className} type="button" disabled={disabled || busy} aria-busy={busy}
      onClick={() => start.current()}>{busy ? t("common.loading") : children}</button>
    {failed && <span role="alert" className="text-sm text-[var(--danger)]">{t("user.downloadFailed")} · {t("common.retry")}</span>}
  </>;
}
