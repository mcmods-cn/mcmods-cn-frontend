"use client";

import { IconLink } from "./ui/icon-button";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";

type ReviewLockStatus = {
  locked: boolean;
  requestId?: string;
  submittedAt?: string;
  subscribed: boolean;
  canSubscribe: boolean;
};

type ReviewTargetType =
  | "mod"
  | "modpack"
  | "plugin"
  | "map"
  | "resource_pack"
  | "shader_pack"
  | "datapack"
  | "addon"
  | "creator"
  | "community_post"
  | "blueprint"
  | "skin"
  | "project_changelog";

function useReviewLock(entityType: ReviewTargetType, publicId: string, enabled = true) {
  const { ready, token, generation, user } = useAuthSnapshot();
  const [attempt, setAttempt] = useState(0);
  const scope = JSON.stringify([entityType, publicId, token, generation, user?.id, enabled, ready, attempt]);
  const [owner, setOwner] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const retry = () => setAttempt((value) => value + 1);
  const [status, setStatus] = useState<ReviewLockStatus>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!enabled || !ready || !token || !publicId) return;
    const controller = new AbortController();
    active.current = controller;
    apiRequest<ReviewLockStatus>(
      `/api/v1/review-locks/${entityType}/${encodeURIComponent(publicId)}`,
      { signal: controller.signal },
      token,
    )
      .then((value) => {
        if (!controller.signal.aborted) {
          setOwner(scope);
          setStatus(value);
          setError("");
          setBusy(false);
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setOwner(scope);
          setStatus(undefined);
          setError(String(error));
          setBusy(false);
        }
      });
    return () => {
      controller.abort();
      active.current?.abort();
    };
  }, [enabled, entityType, publicId, ready, token, scope]);

  const sending = useRef<string>("");
  async function subscribe() {
    if (
      !token ||
      owner !== scope ||
      !status?.locked ||
      !status.canSubscribe ||
      status.subscribed ||
      sending.current === scope
    )
      return;
    const controller = new AbortController();
    sending.current = scope;
    active.current = controller;
    setBusy(true);
    setError("");
    try {
      await apiRequest(
        `/api/v1/review-locks/${entityType}/${encodeURIComponent(publicId)}/subscribe`,
        { method: "POST", signal: controller.signal },
        token,
      );
      if (!controller.signal.aborted) setStatus({ ...status, subscribed: true, canSubscribe: false });
    } catch (reason) {
      if (!controller.signal.aborted) setError(String(reason));
    } finally {
      if (sending.current === scope) sending.current = "";
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return { status: owner === scope ? status : undefined, error: owner === scope ? error : "", busy, subscribe, retry };
}

export function ReviewAwareEditAction({
  canEdit,
  editHref,
  entityType,
  publicId,
}: {
  canEdit: boolean;
  editHref: string;
  entityType: ReviewTargetType;
  publicId: string;
}) {
  const { t } = useI18n();
  const { status, error, subscribe, busy, retry } = useReviewLock(entityType, publicId, canEdit);
  if (!canEdit) return null;
  if (error && !status)
    return (
      <button className="focus-ring button-secondary" type="button" onClick={retry}>
        {t("common.retry")}
      </button>
    );
  if (!status)
    return (
      <span className="text-sm text-[var(--muted)]" aria-busy="true">
        {t("common.loading")}
      </span>
    );
  if (!status.locked)
    return (
      <IconLink icon="edit" label={t("common.edit")} href={editHref} />
    );
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span className="rounded-lg border border-[var(--warning)] bg-[var(--warning-soft)] px-3 py-2 text-sm font-bold">
        {t("reviewLock.editBlocked")}
      </span>
      {status.canSubscribe || status.subscribed ? (
        <button
          className="button-secondary focus-ring"
          disabled={busy || status.subscribed}
          type="button"
          onClick={() => void subscribe()}
        >
          {t(status.subscribed ? "reviewLock.subscribed" : "reviewLock.notifyMe")}
        </button>
      ) : null}
      {error ? <span className="text-xs font-bold text-[var(--red)]">{error}</span> : null}
    </div>
  );
}

export function ReviewLockGate({
  children,
  entityType,
  publicId,
  returnHref,
}: {
  children: React.ReactNode;
  entityType: ReviewTargetType;
  publicId: string;
  returnHref: string;
}) {
  const { t } = useI18n();
  const { status, error, subscribe, busy, retry } = useReviewLock(entityType, publicId);
  if (error && !status)
    return (
      <main className="grid min-h-[60vh] place-items-center px-4 text-center">
        <section className="w-full max-w-xl rounded-lg border border-[var(--red)] bg-[var(--panel)] p-6">
          <p className="font-bold text-[var(--red)]" role="alert">
            {error}
          </p>
          <button type="button" className="button-secondary focus-ring" onClick={retry}>
            {t("common.retry")}
          </button>
          <Link className="button-secondary focus-ring mt-5 inline-flex" href={returnHref}>
            {t("common.back")}
          </Link>
        </section>
      </main>
    );
  if (!status)
    return (
      <main className="grid min-h-[60vh] place-items-center">
        <p className="font-black">{t("common.loading")}</p>
      </main>
    );
  if (!status.locked) return children;
  return (
    <main className="grid min-h-[60vh] place-items-center px-4 text-center">
      <section className="w-full max-w-xl rounded-lg border border-[var(--warning)] bg-[var(--panel)] p-6">
        <h1 className="text-2xl font-black">{t("reviewLock.title")}</h1>
        <p className="mt-3 leading-7 text-[var(--muted)]">{t("reviewLock.description")}</p>
        {error ? <p className="mt-3 text-sm font-bold text-[var(--red)]">{error}</p> : null}
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <Link className="button-secondary focus-ring" href={returnHref}>
            {t("common.back")}
          </Link>
          {status.canSubscribe || status.subscribed ? (
            <button
              className="button-primary focus-ring"
              disabled={busy || status.subscribed}
              type="button"
              onClick={() => void subscribe()}
            >
              {t(status.subscribed ? "reviewLock.subscribed" : "reviewLock.notifyMe")}
            </button>
          ) : null}
        </div>
      </section>
    </main>
  );
}
