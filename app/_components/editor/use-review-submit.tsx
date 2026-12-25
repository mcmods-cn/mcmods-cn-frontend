"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../../_lib/api";
import { loadAntiAbuseFormToken, type AntiAbuseFormToken } from "../../_lib/anti-abuse-api";
import { useI18n } from "../../_lib/i18n-provider";
import { submissionKey } from "../../_lib/mod-editor-rules.mts";
import { requestReference, submitWithToken } from "../../_lib/project-submission.mts";
import { IconButton } from "../ui/icon-button";

function usable(value?: AntiAbuseFormToken) {
  return Boolean(value?.token && value.fieldName && Date.parse(value.expiresAt) > Date.now() + 5000);
}

// One editor instance per authenticated identity, route and draft (useProjectEditorKey).
// The one-time credential never participates in the business snapshot or draft.
export function useReviewSubmit(token: string, object: string) {
  const { t } = useI18n();
  const intent = useRef<{ body: string; key: string } | undefined>(undefined);
  const credential = useRef<AntiAbuseFormToken | undefined>(undefined);
  const pending = useRef<Promise<AntiAbuseFormToken> | undefined>(undefined);
  const lifecycle = useRef<AbortController | undefined>(undefined);
  const trap = useRef<HTMLInputElement>(null);
  const [metadata, setMetadata] = useState<AntiAbuseFormToken>();
  const [failure, setFailure] = useState<ApiError>();
  const [seconds, setSeconds] = useState(0);
  const resumeAt = useRef(0);
  const [refreshing, setRefreshing] = useState(false);

  const backoff = useCallback((error: ApiError) => {
    const delay = Math.max(error.retryAfter, error.code === "FORM_TOKEN_UNAVAILABLE" ? 1 : 0);
    if (!delay) return;
    resumeAt.current = Math.max(resumeAt.current, Date.now() + delay * 1000);
    setSeconds(Math.ceil((resumeAt.current - Date.now()) / 1000));
  }, []);

  const refresh = useCallback(() => {
    if (pending.current) return pending.current;
    const session = lifecycle.current;
    if (!session || !token || !object || resumeAt.current > Date.now()) {
      return Promise.reject(new ApiError("", 503, "FORM_TOKEN_UNAVAILABLE"));
    }
    setRefreshing(true);
    const signal = AbortSignal.any([session.signal, AbortSignal.timeout(8000)]);
    pending.current = loadAntiAbuseFormToken("review.submit", object, token, signal).then(next => {
      signal.throwIfAborted();
      if (!usable(next)) throw new ApiError("", 503, "FORM_TOKEN_UNAVAILABLE");
      credential.current = next;
      setMetadata(next);
      setFailure(undefined);
      return next;
    }).catch(error => {
      if (session.signal.aborted) throw error;
      const reason = error instanceof ApiError && error.status === 429 ? error :
        new ApiError("", 503, "FORM_TOKEN_UNAVAILABLE", error instanceof ApiError ? error.retryAfter : 0,
          error instanceof ApiError ? error.details : undefined);
      setFailure(reason);
      backoff(reason);
      throw reason;
    }).finally(() => {
      if (session.signal.aborted) return;
      pending.current = undefined;
      setRefreshing(false);
    });
    return pending.current;
  }, [backoff, object, token]);

  const prepare = useCallback(() => {
    if (!credential.current && !pending.current && resumeAt.current <= Date.now()) void refresh().catch(() => {});
  }, [refresh]);

  useEffect(() => {
    const owner = new AbortController();
    lifecycle.current = owner;
    const timer = token && object ? window.setTimeout(prepare, 0) : undefined;
    return () => {
      clearTimeout(timer);
      owner.abort();
      lifecycle.current = pending.current = credential.current = undefined;
    };
  }, [prepare, token, object]);

  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => {
      const remaining = Math.max(0, Math.ceil((resumeAt.current - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining && !failure) prepare();
    }, 1000);
    return () => clearTimeout(timer);
  }, [seconds, failure, prepare]);

  useEffect(() => {
    if (!metadata || failure || seconds) return;
    const delay = Date.parse(metadata.expiresAt) - Date.now() - 5000;
    if (delay > 2147483647) return;
    const renew = () => {
      if (document.hidden || metadata !== credential.current || usable(metadata)) return;
      credential.current = undefined;
      prepare();
    };
    const timer = window.setTimeout(renew, Math.max(0, delay + 1));
    document.addEventListener("visibilitychange", renew);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", renew);
    };
  }, [metadata, failure, seconds, prepare]);

  async function post<T>(body: string, signal: AbortSignal, proof?: string) {
    if (resumeAt.current > Date.now()) throw new ApiError("", 429, "rate_limited", seconds);
    const { key } = intent.current = submissionKey(intent.current, body);
    const honeypot = trap.current?.value;
    try {
      return await submitWithToken(async () => {
        signal.throwIfAborted();
        const next = usable(credential.current) ? credential.current! : await refresh();
        signal.throwIfAborted();
        credential.current = undefined;
        return next.token;
      }, formToken => apiRequest<T>(object, {
        method: "POST", signal, body, headers: {
          "Idempotency-Key": key,
          "X-Anti-Abuse-Form": formToken,
          ...(honeypot ? { "X-Anti-Abuse-Trap": honeypot } : {}),
          ...(proof ? { "X-Anti-Abuse-Challenge": proof } : {}),
        },
      }, token));
    } catch (error) {
      if (!signal.aborted) {
        if (error instanceof ApiError) backoff(error);
        prepare();
      }
      throw error;
    }
  }

  const waiting = seconds > 0;
  const controls = <>
    {metadata && <input ref={trap} type="text" className="hidden" aria-hidden="true" autoComplete="off"
      name={metadata.fieldName} tabIndex={-1} />}
    {(failure || waiting) && <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--warning)]" role="status">
      {failure && <span>{t("editorFlow.tokenUnavailable")}{requestReference(failure, t)}</span>}
      {waiting ? t("editorFlow.waitSeconds", { seconds }) : <IconButton label={t("common.retry")} icon="refresh"
        busy={refreshing} onClick={prepare} />}
    </div>}
  </>;
  return { post, controls, waiting };
}
