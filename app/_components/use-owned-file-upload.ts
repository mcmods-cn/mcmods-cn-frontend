import { useLayoutEffect, useRef } from "react";
import { captureAuthenticatedSession } from "../_lib/auth";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { uploadUserFileToOSS, type OSSDirectUploadTicket } from "../_lib/oss-upload";

// Bind selected files to the form's session, including the interval before a
// storage event from another tab is delivered. The lock covers signing only.
export function useOwnedFileUpload(token: string, subjectId?: string) {
  const scope = useRef<{ session: ReturnType<typeof captureAuthenticatedSession>; controller: AbortController } | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    scope.current = { session: captureAuthenticatedSession(token, subjectId), controller };
    return () => { controller.abort(); scope.current = null; };
  }, [token, subjectId]);

  function current() {
    const owner = scope.current;
    if (!owner?.session.isCurrent() || owner.controller.signal.aborted) throw new DOMException("The signed-in account changed.", "AbortError");
    return owner;
  }
  async function upload(file: File, source: string, onProgress?: Parameters<typeof uploadUserFileToOSS>[3]) {
    const { session, controller: { signal } } = current();
    async function sign(presign: () => Promise<OSSDirectUploadTicket>) {
      return withVerifiedSession(token, session, async verify => {
        const ticket = await presign();
        await verify();
        return ticket;
      }, signal);
    }
    return uploadUserFileToOSS(file, token, source, onProgress, signal, sign);
  }
  return { upload, session: () => scope.current?.session, signal: () => current().controller.signal };
}
