"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { API_BASE_URL, ApiError, apiRequest } from "../_lib/api";
import { acceptOAuthSession, canAccessAdmin, captureAuthenticatedSession, hasUnconfirmedLogout, reconcileAuthentication, useAuthSnapshot } from "../_lib/auth";
import { runAuthenticationMutation } from "../_lib/authentication-mutation.mts";
import { useDeadline, retryAt } from "../_lib/use-deadline";
import { useI18n } from "../_lib/i18n-provider";
import { normalizeInternalPath } from "../_lib/navigation";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { findProvider, oauthProviderStartPath, type OAuthProvider } from "../_lib/oauth-navigation.mts";
import { OAuthTransition, providerHintKey } from "./oauth-transition";
import { Button } from "./ui/controls";
import { Icon } from "./ui/icon";
import { PasswordInput } from "./ui/password-input";

function loginError(reason: string | null) {
  switch (reason) {
    case "cancelled": return "oauth.cancelled";
    case "state": return "oauth.expired";
    case "conflict": return "oauth.conflict";
    case "disabled": return "login.accountDisabled";
    case "limit": return "apiErrors.HTTP_429";
    case "unavailable":
    case "provider": return "oauth.unavailable";
    default: return "login.oauthParseFailed";
  }
}

export function OAuthCallback() {
  const query = useSearchParams();
  const router = useRouter();
  const { t } = useI18n();
  const [hint, setHint] = useState<OAuthProvider>();
  const [failed, setFailed] = useState(false);
  const mode = query.getAll("oauth").length === 1 && !query.has("oauthError") ? query.get("oauth") : null;
  const next = query.getAll("next").length === 1 ? normalizeInternalPath(query.get("next")) : "";
  const provider = query.has("provider") ? findProvider(query.getAll("provider").length === 1 && query.get("provider")) : hint;
  const flow = query.getAll("flow").length === 1 && query.get("flow");

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(providerHintKey) || "null");
      sessionStorage.removeItem(providerHintKey);
      if (saved?.expires > Date.now()) queueMicrotask(() => setHint(findProvider(saved.provider)));
    } catch { /* The server response is authoritative, even without a display hint. */ }
  }, []);

  useLayoutEffect(() => {
    if (mode !== "success") return;
    const lifetime = new AbortController();
    let cancelled = false;
    void runAuthenticationMutation(API_BASE_URL, async ({ assertCurrent, signal }) => {
      const user = await acceptOAuthSession(() => { assertCurrent(); return !cancelled; }, signal);
      if (cancelled) return;
      if (!user) router.replace("/login");
      else router.replace(next && (next !== "/admin" || canAccessAdmin(user)) ? next : "/user");
    }, lifetime.signal).catch(() => { if (!cancelled) setFailed(true); });
    return () => { lifetime.abort(); cancelled = true; };
  }, [next, router, mode]);

  if (mode === "success" && !failed) return <OAuthTransition provider={provider} title={t("oauth.verifying")} description={t("oauth.wait")} />;
  if (mode === "choose" && query.has("provider") && provider && flow && /^[a-zA-Z0-9_-]{32}$/.test(flow)) {
    return <AccountChoice provider={provider} flow={flow} />;
  }
  const back = next ? "/login?next=" + encodeURIComponent(next) : "/login";
  const reason = query.get("oauthError");
  return <OAuthTransition state="error" provider={provider} title={t("oauth.failed")}
    description={t(failed ? "oauth.unavailable" : loginError(reason))} back={back}>
    {provider && reason !== "limit" && reason !== "disabled" &&
      <a className="button-secondary mt-5 w-full" href={oauthProviderStartPath(provider.key, next)}>{t("common.retry")}</a>}
  </OAuthTransition>;
}

function AccountChoice({ provider, flow }: { provider: OAuthProvider; flow: string }) {
  const { ready, token, user, generation, error, logoutStatus } = useAuthSnapshot();
  const { t } = useI18n();
  if (error || logoutStatus) return <OAuthTransition provider={provider} state="error" title={t("oauth.failed")} description={t("oauth.unavailable")} />;
  if (!ready) return <OAuthTransition provider={provider} title={t("oauth.verifying")} description={t("oauth.wait")} />;
  return <ChoiceForm key={generation} provider={provider} flow={flow} token={token} user={user} />;
}

type ChoiceReply = { linked: boolean; provider: string; next: string };

function ChoiceForm({ provider, flow, token, user }: {
  provider: OAuthProvider; flow: string; token: string; user: ReturnType<typeof useAuthSnapshot>["user"];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const delay = useDeadline(deadline);
  const query = useSearchParams();
  const destination = query.getAll("next").length === 1 ? normalizeInternalPath(query.get("next")) : "";
  const invalid = error === "login.invalidCredentials";
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);
  useEffect(() => {
    if (invalid && !busy) document.getElementById("oauth-password")?.focus();
  }, [invalid, busy]);

  async function finish(event: FormEvent) {
    event.preventDefault();
    if (busy || delay || pending.current || hasUnconfirmedLogout()) return;
    const controller = pending.current = new AbortController();
    setBusy(true);
    setVisible(false);
    setError("");
    try {
      const base = `/api/v1/auth/oauth/${provider.key}`;
      const finishChoice = (result: ChoiceReply) => {
        if (!result.linked || result.provider !== provider.key) throw new Error();
        return normalizeInternalPath(result.next);
      };
      if (user) {
        const session = captureAuthenticatedSession(token, user.id);
        const result = await withVerifiedSession(token, session, (_, signal) => apiRequest<ChoiceReply>(base + "/link", {
          method: "POST", body: JSON.stringify({ flow, password }), redirect: "error", signal,
        }, token), controller.signal);
        controller.signal.throwIfAborted();
        const next = finishChoice(result);
        router.replace(next && (next !== "/admin" || canAccessAdmin(user)) ? next : "/user");
      } else {
        // Only create issues a new session. Serialize its cookie write and
        // confirmation in the same queue as ordinary password sign-ins.
        await runAuthenticationMutation(API_BASE_URL, async ({ fetch: send, assertCurrent, signal }) => {
          assertCurrent();
          if (hasUnconfirmedLogout()) throw new Error();
          let created = false;
          try {
            const result = await apiRequest<ChoiceReply>(base + "/create", {
              method: "POST", body: JSON.stringify({ flow }),
            }, undefined, send);
            created = true;
            const next = finishChoice(result);
            assertCurrent();
            const actor = await acceptOAuthSession(() => { assertCurrent(); return true; }, signal);
            assertCurrent();
            if (!actor) throw new Error();
            router.replace(next && (next !== "/admin" || canAccessAdmin(actor)) ? next : "/user");
          } catch (error) {
            // A cancelled response may have committed a cookie. Keep reconciliation
            // inside the same queue, without redirecting from a departed view.
            const rejected = error instanceof ApiError && error.status >= 400 && error.status < 500;
            if ((created || !rejected) && !(error instanceof ApiError && error.code === "API_RESPONSE_EMPTY" && created)) {
              await reconcileAuthentication();
            }
            throw error;
          }
        }, controller.signal);
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      pending.current = null;
      const code = cause instanceof ApiError ? cause.code : "";
      setDeadline(retryAt(cause));
      setError(cause instanceof ApiError && cause.status === 429 ? "apiErrors.HTTP_429" : code === "INVALID_CREDENTIALS" ? "login.invalidCredentials" :
        code === "OAUTH_STATE" ? "oauth.expired" : code === "OAUTH_CONFLICT" ? "oauth.conflict" : "oauth.unavailable");
      setBusy(false);
    }
  }

  if (busy) return <OAuthTransition provider={provider} title={user ? t("oauth.linking", { provider: t(`oauth.providers.${provider.key}`) }) : t("oauth.verifying")}
    description={t("oauth.wait")} />;
  const retry = (error === "oauth.expired" || error === "oauth.conflict") && !delay;
  if (retry) return <OAuthTransition provider={provider} state="error" title={t("oauth.failed")} description={t(error)}>
    <a className="button-secondary mt-5 w-full" href={oauthProviderStartPath(provider.key, destination)}>{t("common.retry")}</a>
  </OAuthTransition>;

  const resume = "/login?oauth=choose&provider=" + provider.key + "&flow=" + flow + (destination ? "&next=" + encodeURIComponent(destination) : "");
  const values = { provider: t(`oauth.providers.${provider.key}`) };
  const submitLabel = delay ? t("login.retryAfter", { seconds: delay }) : t(user ? "oauth.link" : "oauth.create");
  return <OAuthTransition provider={provider} state="choice" title={t("oauth.choice", values)}
    description={user ? t("oauth.verifyPassword", { user: user.username }) : t("oauth.chooseAccount", values)}>
    <form className="mt-5 grid gap-3 text-left" onSubmit={finish}>
      {user && <div className="grid gap-2">
        <label className="text-sm font-medium" htmlFor="oauth-password">{t("login.password")}</label>
        <PasswordInput aria-invalid={invalid} aria-describedby={invalid ? "oauth-error" : undefined} id="oauth-password" name="password" autoComplete="current-password" required
          visible={visible} onToggle={() => setVisible(!visible)} value={password} onChange={event => setPassword(event.target.value)} />
      </div>}
      {error && <p id="oauth-error" role="alert" className="text-sm text-[var(--danger)]">{t(error)}</p>}
      {user ? <Button type="submit" variant="primary" disabled={!!delay}>{submitLabel}</Button> : <>
        <Button type="submit" variant="primary" className="py-3 text-left [&_.ui-button-label]:w-full"
          disabled={!!delay} aria-label={submitLabel} aria-describedby="oauth-create-hint">
          <ChoiceLabel action="create" title={submitLabel} hint={t("oauth.createHint", values)} />
        </Button>
        <Link className="button-secondary py-3" href={"/login?next=" + encodeURIComponent(resume)}
          aria-label={t("oauth.existing")} aria-describedby="oauth-existing-hint">
          <ChoiceLabel action="existing" title={t("oauth.existing")} hint={t("oauth.existingHint")} />
        </Link>
      </>}
    </form>
  </OAuthTransition>;
}

function ChoiceLabel({ action, title, hint }: { action: "create" | "existing"; title: string; hint: string }) {
  const create = action === "create";
  return <span className="flex w-full min-w-0 items-center gap-3">
    <Icon name={create ? "userPlus" : "link"} size={20} className={create ? "shrink-0" : "shrink-0 text-[var(--accent)]"} />
    <span className="grid min-w-0 flex-1 gap-1">
      <span>{title}</span>
      <span id={`oauth-${action}-hint`} className={`text-[length:var(--type-meta)] leading-5 font-normal ${create ? "" : "text-[var(--muted)]"}`}>{hint}</span>
    </span>
    <Icon name="right" size={16} className="shrink-0" />
  </span>;
}
