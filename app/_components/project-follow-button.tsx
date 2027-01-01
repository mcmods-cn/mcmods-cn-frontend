"use client";

import { apiErrorMessage } from "../_lib/api-error.mts";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState, useRef } from "react";
import { followProject, loadProjectFollowStatus, unfollowProject } from "../_lib/project-follow-api";
import { ApiError } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { useAuthSnapshot } from "../_lib/auth";

export function ProjectFollowButton({ publicId }: { publicId: string }) {
  const { user, token, generation } = useAuthSnapshot();
  const scope = [generation, user?.id, token, publicId, user?.permissionVersion, user?.rbacVersion, user?.projectAclVersion];
  return <FollowSession key={JSON.stringify(scope)} publicId={publicId} />;
}
function FollowSession({ publicId }: { publicId: string }) {
  const path = usePathname();
  const tab = useSearchParams().get("tab");
  const next = path + (tab ? "?tab=" + encodeURIComponent(tab) : "");
  const active = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const [attempt, retry] = useState(0);
  const { t } = useI18n();
  const { ready, token } = useAuthSnapshot();
  const [followed, setFollowed] = useState<boolean | null>(null);
  const [targetUnavailable, setTargetUnavailable] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ready || !token || !publicId) return;
    const controller = new AbortController();
    active.current = controller;
    loadProjectFollowStatus(token, publicId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setFollowed(result.followed);
          setTargetUnavailable(result.target?.unavailable === true);
          setError("");
        }
      })
      .catch((reason) => {
        if (controller.signal.aborted) return;
        // A project editor or release manager may lack project.follow.view_own.
        if (reason instanceof ApiError && reason.status === 403) {
          setAccessDenied(true);
          return;
        }
        if (reason instanceof ApiError && reason.status === 404) {
          setFollowed(false);
          setTargetUnavailable(true);
          setError("");
          return;
        }
        setError("projectFollows.loadFailed");
        setFollowed(null);
      });
    return () => controller.abort();
  }, [publicId, ready, attempt, token]);

  if (!ready || accessDenied) return null;
  if (!token)
    return (
      <Link className="button-secondary focus-ring" href={"/login?next=" + encodeURIComponent(next)}>
        {t("projectFollows.follow")}
      </Link>
    );
  if (followed === null && error)
    return (
      <span role="alert">
        {t(error)}{" "}
        <button
          type="button"
          className="button-secondary focus-ring"
          onClick={() => {
            setError("");
            retry(attempt + 1);
          }}
        >
          {t("common.retry")}
        </button>
      </span>
    );
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        aria-pressed={followed === true}
        className="button-secondary focus-ring"
        disabled={busy || followed === null || (targetUnavailable && !followed)}
        type="button"
        onClick={async () => {
          if (writing.current) return;
          writing.current = true;
          active.current?.abort();
          setBusy(true);
          setError("");
          try {
            if (followed === true) {
              await unfollowProject(token, publicId);
              setFollowed(false);
            } else {
              const result = await followProject(token, publicId);
              setFollowed(result.followed);
              setTargetUnavailable(result.target?.unavailable === true);
            }
          } catch (reason) {
            setError(apiErrorMessage(reason, t, t("projectFollows.saveFailed")));
          } finally {
            writing.current = false;
            setBusy(false);
          }
        }}
      >
        {targetUnavailable && !followed
          ? t("projectFollows.unavailable")
          : busy || followed === null
            ? t("common.loading")
            : t(followed ? "projectFollows.followed" : "projectFollows.follow")}
      </button>
      {error ? (
        <span className="max-w-64 text-xs font-bold text-[var(--danger)]" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
