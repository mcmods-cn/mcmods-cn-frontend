"use client";

import type { OAuthProvider } from "../_lib/oauth-navigation.mts";
import { OAuthTransition, providerHintKey } from "./oauth-transition";
import { Button } from "./ui/controls";
import { useEffect, useState } from "react";
import { API_BASE_URL } from "../_lib/api";
import { runAuthenticationMutation } from "../_lib/authentication-mutation.mts";
import { useI18n } from "../_lib/i18n-provider";

export function OAuthProviderStart({ target, provider }: { target: string; provider?: OAuthProvider }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!target || !provider) return;
    let cancelled = false;
    void runAuthenticationMutation(API_BASE_URL, async ({ assertCurrent }) => {
      if (cancelled) return;
      assertCurrent();
      // A real anchor reaches this page in the same tab or a new tab. Waiting
      // here preserves modifier-click behavior and the validated return path.
      try {
        sessionStorage.setItem(providerHintKey, JSON.stringify({ provider: provider.key, expires: Date.now() + 600_000 }));
      } catch { /* Login does not require storage for the display hint. */ }
      window.location.replace(target);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [attempt, target, provider]);
  if (!target || !provider || failed) return <OAuthTransition provider={provider} state="error"
    title={t("oauth.failed")} description={t(failed ? "oauth.unavailable" : "login.oauthParseFailed")}>
    {target && provider && <Button className="mt-5 w-full" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>{t("common.retry")}</Button>}
  </OAuthTransition>;
  return <OAuthTransition provider={provider} title={t("oauth.redirect", { provider: t(`oauth.providers.${provider.key}`) })} description={t("oauth.consent")} />;
}
