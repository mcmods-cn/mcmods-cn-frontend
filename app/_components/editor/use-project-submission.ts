import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuthSnapshot } from "../../_lib/auth";
import { ApiError, apiRequest } from "../../_lib/api";
import { useI18n } from "../../_lib/i18n-provider";
import type { DraftCompletion } from "../../_lib/use-auto-draft";
import { useEditorWrite } from "./use-editor-write";
import { useProjectSubmissionChallenge, type ProjectSubmission } from "./use-project-submission-challenge";

type CompleteDraft = (completion: DraftCompletion) => Promise<void>;

export function useProjectEditorKey(type: string, siteId: string | undefined, importMethod: string, importURL: string) {
  const { generation, user, token } = useAuthSnapshot();
  const draft = useSearchParams().get("draft");
  return JSON.stringify([type, siteId, importMethod, importURL, draft, user?.id, token, generation]);
}

export function useFinishProjectDraft(completeDraft: CompleteDraft) {
  const router = useRouter();
  const { t } = useI18n();
  return async (signal: AbortSignal, completion: DraftCompletion, destination = completion.targetUrl) => {
    if (signal.aborted) return false;
    try {
      await completeDraft(completion);
    } catch (error) {
      if (signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return false;
      window.alert(t("drafts.completionFailed"));
    }
    if (signal.aborted) return false;
    router.push(destination);
    return true;
  };
}

type ProjectReceipt = { siteId: string; changeRequestId?: string };

export function useProjectSubmission<Snapshot extends { siteId: string }>(options: {
  siteId?: string;
  token: string;
  endpoint: string;
  pagePath: string;
  keyPrefix: string;
  editFallback: (snapshot: Snapshot) => string;
  title: (snapshot: Snapshot) => string;
  completeDraft: CompleteDraft;
  blocked: boolean;
  failure: string;
  onMessage: (message: string) => void;
}) {
  const { t } = useI18n();
  const write = useEditorWrite();
  const { challenge, dismissChallenge, rememberChallenge } = useProjectSubmissionChallenge<Snapshot>();
  const [submitting, setSubmitting] = useState(false);
  const finish = useFinishProjectDraft(options.completeDraft);

  async function persistSubmission(attempt: ProjectSubmission<Snapshot>, proof?: string) {
    if (options.blocked || !options.token) return;
    const request = write.beginWrite();
    if (!request) return;
    const { signal } = request;
    const headers = proof ? { "X-Anti-Abuse-Challenge": proof } : undefined;
    let navigating = false;
    setSubmitting(true);
    options.onMessage("");
    try {
      let record = attempt.snapshot;
      let receipt: ProjectReceipt;
      if (options.siteId) {
        receipt = await apiRequest<ProjectReceipt>(options.endpoint + "/" + encodeURIComponent(options.siteId),
          { method: "PUT", signal, headers, body: JSON.stringify(attempt) }, options.token);
      } else {
        const created = await apiRequest<Snapshot & ProjectReceipt>(options.endpoint,
          { method: "POST", signal, headers, body: JSON.stringify(record) }, options.token);
        record = created;
        receipt = created;
      }
      if (signal.aborted) return;
      const target = receipt.siteId || options.editFallback(record);
      navigating = await finish(signal, {
        projectKey: options.keyPrefix + ":" + target,
        projectTitle: options.title(record),
        targetUrl: options.pagePath + "/" + encodeURIComponent(target),
        changeRequestId: receipt.changeRequestId,
      });
      if (!signal.aborted) dismissChallenge();
    } catch (error) {
      if (signal.aborted) return;
      if (rememberChallenge(error, attempt)) options.onMessage(t("antiAbuse.challengeRequired"));
      else options.onMessage(error instanceof ApiError ? error.message : options.failure);
    } finally {
      // Keep the accepted write locked while the route transition is pending.
      if (!navigating && write.finishWrite(request)) setSubmitting(false);
    }
  }
  return { challenge, dismissChallenge, submitting, persistSubmission };
}
