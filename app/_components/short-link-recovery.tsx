"use client";

import Link from "next/link";
import { notFound, usePathname, useRouter, useServerInsertedHTML } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { classifyShortLinkFailure, resolveSafeShortLinkTarget, type ShortLinkState } from "../_lib/short-link-state.mts";
import { MissingPage, isNonPageRequest } from "./missing-page";

// Next replaces the initial document with an empty error shell when a
// matched segment throws notFound. Supply the no-script content before
// raising it, only for a confirmed miss. The regular boundary handles JS.
export function MissingShortLink() {
  const { t, locale } = useI18n();
  const path = usePathname();
  const sent = useRef(false);
  useServerInsertedHTML(() => {
    // The streamed document may flush the registry more than once.
    if (sent.current || isNonPageRequest(path)) return null;
    sent.current = true;
    return <noscript>
      <main lang={locale}>
        <h1>404 · {t("common.pageMissing")}</h1>
        <p>{t("missingScene.description")}</p>
        <Link href="/" data-nf-home>{t("missingScene.home")}</Link>
      </main>
    </noscript>;
  });
  return <ShortLinkMiss />;
}

function ShortLinkMiss() {
  return notFound();
}

export function ShortLinkRecovery({ publicId }: { publicId: string }) {
  const router = useRouter();
  const { t } = useI18n();
  const [state, setState] = useState<ShortLinkState>("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const result = await apiRequest<{ target?: unknown }>(`/api/v1/public-links/${publicId}`, { signal: controller.signal });
        const target = resolveSafeShortLinkTarget(result.target, window.location.origin);
        if (!target) throw new Error("Public link response has an invalid target");
        if (!controller.signal.aborted) router.replace(target);
      } catch (error) {
        if (controller.signal.aborted) return;
        setState(classifyShortLinkFailure(error instanceof ApiError ? error.status : undefined));
      }
    })();
    return () => controller.abort();
  }, [attempt, publicId, router]);

  if (state === "not_found") return <MissingPage title={t("blueprints.shortLinkNotFound")} />;
  const visibleState = state;
  return <main className="grid min-h-[65vh] place-items-center px-4 text-center">
    {visibleState === "loading" ? <p className="text-[var(--muted)]">{t("common.loading")}</p> : <div>
      <h1 className="text-2xl font-black">{t("blueprints.shortLinkLoadFailed")}</h1>
      <div className="mt-6 flex justify-center gap-2">
        {visibleState === "error" ? <button className="button-primary focus-ring" type="button" onClick={() => { setState("loading"); setAttempt((current) => current + 1); }}>{t("blueprints.retry")}</button> : null}
        <Link className="button-secondary focus-ring inline-flex" href="/">{t("common.home")}</Link>
      </div>
    </div>}
  </main>;
}
