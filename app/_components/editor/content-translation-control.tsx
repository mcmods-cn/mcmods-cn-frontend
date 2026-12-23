"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../../_lib/api";
import { hasPermission, useAuthSnapshot } from "../../_lib/auth";
import { contentLanguages } from "../../_lib/content-language-api";
import { loadContentTranslationTask, loadResolvedContent, requestContentTranslation } from "../../_lib/editor-api";
import type { LocalizedContentFields, LocalizationVersion, ResolvedContentDocument } from "../../_lib/editor-types";
import { useI18n } from "../../_lib/i18n-provider";
import { LocalizationStatusBadge } from "./localization-status-badge";

export function ContentTranslationControl(props: Parameters<typeof ContentTranslationSession>[0]) {
  const { locale } = useI18n();
  const { token, user } = useAuthSnapshot();
  return (
    <ContentTranslationSession
      key={`${user?.id || "guest"}:${token || "guest"}:${locale}:${props.publicId}`}
      {...props}
    />
  );
}

function ContentTranslationSession({
  publicId,
  compact = false,
  onResolved,
}: {
  publicId: string;
  compact?: boolean;
  onResolved?: (version: LocalizationVersion<LocalizedContentFields> | undefined) => void;
}) {
  const { locale, t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const [languageSettings, setLanguageSettings] = useState<{
    token: string;
    primaryLocale: string;
    secondaryLocale: string;
  }>();
  const [document, setDocument] = useState<ResolvedContentDocument<LocalizedContentFields>>();
  const [pendingTaskId, setPendingTaskId] = useState<string>();
  const [requesting, setRequesting] = useState(false);
  const [pollAttempt, setPollAttempt] = useState(0);
  const [pollDelay, setPollDelay] = useState(1800);
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const pollDeadline = useRef<number | undefined>(undefined);
  const requestInFlight = useRef(false);
  const [error, setError] = useState("");
  const primaryLocale = token && languageSettings?.token === token ? languageSettings.primaryLocale : locale;
  const secondaryLocale = token && languageSettings?.token === token ? languageSettings.secondaryLocale : "";

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void contentLanguages(token, locale).then((settings) => {
      if (!cancelled) setLanguageSettings({ token, ...settings });
    });
    return () => {
      cancelled = true;
    };
  }, [locale, token]);

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const next = await loadResolvedContent(publicId, primaryLocale, secondaryLocale, token, signal);
      if (signal?.aborted) return next;
      setDocument(next);
      setPendingTaskId(translationInProgress(next.translation.status) ? next.translation.taskId : undefined);
      setError("");
      return next;
    },
    [primaryLocale, publicId, secondaryLocale, token],
  );

  useEffect(() => {
    if (!ready || (token && languageSettings?.token !== token)) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      refresh(controller.signal).catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(errorText(reason));
      });
    });
    return () => controller.abort();
  }, [languageSettings?.token, ready, refresh, token]);

  useEffect(() => {
    if (document) onResolved?.(document.localization);
  }, [document, onResolved]);

  const activeStatus = document?.translation.status;
  // pendingTaskId is only retained for an explicitly in-progress task. A
  // completed translation can still be waiting for review and must not be
  // treated as runnable work or polled forever.
  const shouldPoll = translationInProgress(activeStatus) || Boolean(pendingTaskId);
  useEffect(() => {
    if (!shouldPoll || pollTimedOut) return;
    pollDeadline.current ??= Date.now() + 90_000;
    const controller = new AbortController();
    const timeout = window.setTimeout(
      () => {
        controller.abort();
        setPollTimedOut(true);
        setError(t("contentTranslation.pollTimedOut"));
      },
      Math.max(0, pollDeadline.current - Date.now()),
    );
    const timer = window.setTimeout(async () => {
      if (Date.now() >= (pollDeadline.current ?? 0)) {
        setPollTimedOut(true);
        setError(t("contentTranslation.pollTimedOut"));
        return;
      }
      try {
        if (pendingTaskId && token) {
          const task = await loadContentTranslationTask(pendingTaskId, token, controller.signal);
          if (controller.signal.aborted) return;
          if (task.status === "failed") {
            setPendingTaskId(undefined);
            setDocument(
              (current) =>
                current && { ...current, translation: { ...current.translation, status: "failed", canRequest: false } },
            );
            setError(task.error || t("contentTranslation.failed"));
            return;
          }
          if (translationInProgress(task.status)) {
            setPollDelay(1800);
            setError("");
            setPollAttempt((current) => current + 1);
            return;
          }
          if (task.status !== "completed" && task.status !== "ready") {
            setPendingTaskId(undefined);
            setPollTimedOut(true);
            setError(task.error || t("contentTranslation.failed"));
            return;
          }
        }
        const next = await refresh(controller.signal);
        if (controller.signal.aborted) return;
        if (translationInProgress(next.translation.status)) {
          setPollAttempt((current) => current + 1);
        }
      } catch (reason) {
        if (controller.signal.aborted) return;
        if (
          reason instanceof ApiError &&
          reason.status >= 400 &&
          reason.status < 500 &&
          ![408, 429].includes(reason.status)
        ) {
          setPollTimedOut(true);
          setError(errorText(reason));
          return;
        }
        setError(t("editorFlow.pollRetry") + " " + errorText(reason));
        setPollDelay(
          Math.max(Math.min(15000, pollDelay * 2), reason instanceof ApiError ? reason.retryAfter * 1000 : 0),
        );
        setPollAttempt((current) => current + 1);
      }
    }, pollDelay);
    return () => {
      window.clearTimeout(timeout);
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [pollDelay, pendingTaskId, pollAttempt, pollTimedOut, refresh, shouldPoll, t, token]);

  async function refreshStatus() {
    if (requesting || requestInFlight.current) return;
    requestInFlight.current = true;
    setRequesting(true);
    try {
      await refresh();
      pollDeadline.current = Date.now() + 90_000;
      setPollDelay(1800);
      setPollTimedOut(false);
      setPollAttempt((current) => current + 1);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      requestInFlight.current = false;
      setRequesting(false);
    }
  }

  async function translate() {
    if (
      !document ||
      !token ||
      !user ||
      pendingTaskId ||
      document.translation.status !== "request_required" ||
      !document.translation.canRequest ||
      requesting ||
      requestInFlight.current ||
      !hasPermission(user, "content.translate")
    )
      return;
    requestInFlight.current = true;
    setRequesting(true);
    setError("");
    try {
      const result = await requestContentTranslation(
        `/api/v1/content/${encodeURIComponent(publicId)}/translations`,
        {
          objectType: document.entityType,
          objectPublicId: publicId,
          sourceLocale: document.resolvedLocale,
          targetLocale: document.requestedLocale,
        },
        token,
      );
      pollDeadline.current = Date.now() + 90_000;
      setPollDelay(1800);
      setPollTimedOut(false);
      if (result.taskId && result.status && translationInProgress(result.status)) {
        const status = result.status;
        setPendingTaskId(result.taskId);
        setDocument(
          (current) =>
            current && {
              ...current,
              translation: {
                ...current.translation,
                taskId: result.taskId,
                status,
                canRequest: false,
                countsTowardDailyTokenQuota:
                  result.countsTowardDailyTokenQuota ?? current.translation.countsTowardDailyTokenQuota,
              },
            },
        );
      } else {
        await refresh();
      }
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      requestInFlight.current = false;
      setRequesting(false);
    }
  }

  const requestedEditable = useMemo(
    () =>
      document?.editableLocales.some(
        (candidate) => candidate.toLowerCase() === document.requestedLocale.toLowerCase(),
      ) ?? true,
    [document],
  );
  const canRequestTranslation = hasPermission(user, "content.translate");
  if (!document && !error)
    return compact ? null : <p className="text-xs text-[var(--muted)]">{t("contentTranslation.loading")}</p>;

  const fallback = Boolean(
    document?.resolvedLocale && document.requestedLocale.toLowerCase() !== document.resolvedLocale.toLowerCase(),
  );
  const automatic = document?.translation.automatic && translationInProgress(activeStatus);
  const requestRequired = !pendingTaskId && activeStatus === "request_required" && document?.translation.canRequest;
  const show = Boolean(
    error ||
      fallback ||
      automatic ||
      requestRequired ||
      pendingTaskId ||
      document?.localization?.provenance === "ai" ||
      document?.localization?.provenance === "human_corrected",
  );
  if (!show) return null;

  return (
    <aside
      className={`${compact ? "px-3 py-2" : "p-3"} mt-3 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] text-sm`}
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center gap-2">
        {document?.localization ? (
          <LocalizationStatusBadge
            version={document.localization}
            labels={{
              ai: t("contentTranslation.aiBadge"),
              humanCorrected: t("contentTranslation.humanCorrectedBadge"),
            }}
          />
        ) : null}
        {fallback ? (
          <span className="text-xs font-bold text-[var(--muted)]">
            {t("contentTranslation.showingFallback", { locale: document?.resolvedLocale ?? "" })}
          </span>
        ) : null}
        {automatic || pendingTaskId ? (
          <span className="text-xs font-bold text-[var(--accent)]">
            {t(
              document?.translation.countsTowardDailyTokenQuota
                ? "contentTranslation.paidInProgress"
                : "contentTranslation.freeInProgress",
            )}
          </span>
        ) : null}
      </div>
      {requestRequired ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 text-xs text-[var(--muted)]">
            {t("contentTranslation.paidExplanation", { locale: document?.requestedLocale ?? primaryLocale })}
          </p>
          <button
            className="button-secondary focus-ring shrink-0 px-3 py-1.5 text-xs"
            disabled={!ready || !user || !canRequestTranslation || requesting}
            type="button"
            onClick={() => void translate()}
          >
            {requesting
              ? t("contentTranslation.requesting")
              : !user
                ? t("contentTranslation.loginToTranslate")
                : canRequestTranslation
                  ? t("contentTranslation.translate")
                  : t("contentTranslation.noPermission")}
          </button>
        </div>
      ) : null}
      {!requestedEditable && document ? (
        <p className="mt-2 text-[11px] text-[var(--muted)]">
          {t("contentTranslation.readOnly", { locale: document.requestedLocale })}
        </p>
      ) : null}
      {error ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-xs font-bold text-[var(--red)]" role="alert">
            {error}
          </p>
          <button
            className="button-secondary focus-ring px-3 py-1.5 text-xs"
            type="button"
            disabled={requesting}
            onClick={() => void refreshStatus()}
          >
            {t("contentTranslation.refreshStatus")}
          </button>
        </div>
      ) : null}
    </aside>
  );
}

function errorText(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}

function translationInProgress(status: string | undefined) {
  return status === "queued" || status === "running" || status === "retrying";
}
