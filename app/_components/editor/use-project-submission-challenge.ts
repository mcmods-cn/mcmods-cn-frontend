import { useState } from "react";
import { challengeFromDetails, type AntiAbuseChallenge } from "../../_lib/anti-abuse-api";
import { ApiError } from "../../_lib/api";

export type ProjectSubmission<Snapshot> = {
  snapshot: Snapshot;
  baseRevisionId: string | undefined;
  changeReason: string;
};

export function useProjectSubmissionChallenge<Snapshot>() {
  const [challenge, setChallenge] = useState<{ value: AntiAbuseChallenge; attempt: ProjectSubmission<Snapshot> }>();

  function rememberChallenge(error: unknown, attempt: ProjectSubmission<Snapshot>) {
    const value = error instanceof ApiError && error.code === "challenge_required" ? challengeFromDetails(error.details) : undefined;
    setChallenge(value ? { value, attempt } : undefined);
    return Boolean(value);
  }

  function dismissChallenge() {
    setChallenge(undefined);
  }

  return { challenge, rememberChallenge, dismissChallenge };
}
