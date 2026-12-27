"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { API_BASE_URL, ApiError, apiRequest } from "../_lib/api";
import { captureAuthenticatedSession } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { bindNotice, readIdentities, type BindNotice, type OAuthIdentities, type OAuthIdentity } from "../_lib/oauth-identities.mts";
import { findProvider, oauthBindURL, type OAuthProvider } from "../_lib/oauth-navigation.mts";
import { withVerifiedSession } from "../_lib/verified-session-write";
import { OAuthTransition } from "./oauth-transition";
import { Badge, Button } from "./ui/controls";
import { Dialog } from "./ui/dialog";
import { Icon } from "./ui/icon";
import { OAuthProviderIcon } from "./ui/oauth-provider-icon";
import { useSectionData } from "./use-section-data";

const endpoint = "/api/v1/users/me/oauth-identities";

function errorKey(error: unknown) {
  if (error instanceof Error && error.name === "AbortError") return "oauthBind.session";
  if (error instanceof ApiError) {
    switch (error.code) {
      case "CANNOT_UNBIND_LAST_LOGIN_METHOD": return "oauthBind.last";
      case "OAUTH_PROVIDER_UNKNOWN":
      case "OAUTH_NOT_BOUND": return "oauthBind.stale";
      case "OAUTH_SESSION":
      case "HTTP_401": return "oauthBind.session";
      case "account_banned":
      case "HTTP_403": return "apiErrors.HTTP_403";
    }
  }
  return "oauthBind.unavailable";
}

export function ConnectedAccounts({ token, owner }: { token: string; owner: string }) {
  const { t, locale } = useI18n();
  const [notice, setNotice] = useState<BindNotice>();
  const [removing, setRemoving] = useState<OAuthIdentity>();
  const [binding, setBinding] = useState<OAuthProvider>();
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const { data, loading, error, refresh, commit } = useSectionData(useCallback(async (signal: AbortSignal) => {
    const session = captureAuthenticatedSession(token, owner);
    if (!session.isCurrent()) throw new Error();
    const result = await apiRequest<OAuthIdentities>(endpoint, { signal: AbortSignal.any([signal, session.signal]) }, token);
    if (!session.isCurrent()) throw new Error();
    return readIdentities(result);
  }, [token, owner]));

  useEffect(() => {
    const url = new URL(window.location.href);
    const result = bindNotice(url.searchParams);
    if (result) {
      url.searchParams.delete("oauth_bound");
      url.searchParams.delete("oauth_bind_error");
      window.history.replaceState(null, "", url);
      queueMicrotask(() => setNotice(result));
    }
    function restored(event: PageTransitionEvent) {
      if (event.persisted) {
        pending.current = null;
        setBinding(undefined);
        void refresh();
      }
    }
    window.addEventListener("pageshow", restored);
    return () => {
      pending.current?.abort();
      window.removeEventListener("pageshow", restored);
    };
  }, [refresh]);

  function cancelBind() {
    pending.current?.abort();
    pending.current = null;
    setBinding(undefined);
  }

  async function bind(provider: OAuthProvider) {
    if (pending.current || busy) return;
    const controller = pending.current = new AbortController();
    const session = captureAuthenticatedSession(token, owner);
    setBinding(provider);
    try {
      await withVerifiedSession(token, session, async () => {
        controller.signal.throwIfAborted();
        window.location.assign(oauthBindURL(API_BASE_URL, provider.key));
      }, controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) {
        cancelBind();
        setNotice({ key: errorKey(cause) });
      }
    }
  }

  async function unbind() {
    if (!removing?.canUnbind || busy) return;
    const session = captureAuthenticatedSession(token, owner);
    if (!session.isCurrent()) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await withVerifiedSession(token, session, () =>
        apiRequest<OAuthIdentities>(endpoint + "/" + removing.provider, {
          method: "DELETE", signal: session.signal,
        }, token));
      if (!session.isCurrent()) return;
      commit(readIdentities(result));
      setNotice({ key: "oauthBind.removed", provider: removing.provider, success: true });
    } catch (cause) {
      if (!session.isCurrent()) return;
      setNotice({ key: errorKey(cause) });
      void refresh();
    } finally {
      setRemoving(undefined);
      setBusy(false);
    }
  }

  const rows = data?.providers.filter(row => row.enabled || row.bound) ?? [];
  // The return URL alone is never evidence of an actual binding.
  const confirmed = notice?.key !== "oauthBind.success" || rows.some(row => row.provider === notice.provider && row.bound);
  const success = notice?.success && confirmed;
  return <section className="my-4 min-w-0 rounded-xl border border-[var(--line)] p-4" aria-labelledby="connected-title">
    <h3 className="font-semibold" id="connected-title">{t("oauthBind.title")}</h3>
    {notice && (!notice.success || (!loading && !error)) && <div role={success ? "status" : "alert"}
      className={`mt-3 flex items-start gap-2 rounded-lg p-3 text-sm ${success ? "bg-[var(--success-soft)] text-[var(--success)]" : "bg-[var(--danger-soft)] text-[var(--danger)]"}`}>
      <Icon className="mt-0.5 shrink-0" name={success ? "check" : "shield"} />
      <span>{t(confirmed ? notice.key : "oauthBind.stale", { provider: notice.provider ? t(`oauth.providers.${notice.provider}`) : "" })}</span>
    </div>}
    {loading ? <p className="mt-3 text-sm text-[var(--muted)]" role="status">{t("common.loading")}</p> :
      error ? <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm" role="alert">
        {t(errorKey(error))}<Button onClick={() => void refresh()}>{t("common.retry")}</Button>
      </div> : <>
        {!rows.some(row => row.enabled) && <p className="mt-2 text-sm text-[var(--muted)]">{t("oauthBind.empty")}</p>}
        {!!rows.length && <ul className="mt-2 divide-y divide-[var(--line)]">
          {rows.map(row => {
            const provider = findProvider(row.provider)!;
            const name = t(`oauth.providers.${row.provider}`);
            const locked = row.bound && !row.canUnbind;
            return <li key={row.provider} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-4 last:pb-0">
              <OAuthProviderIcon provider={row.provider} size={24} />
              <div className="min-w-0 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm font-semibold" translate="no">{name}</strong>
                  <Badge tone={row.bound ? "accent" : undefined}>{t(row.bound ? "oauthBind.bound" : "oauthBind.unbound")}</Badge>
                  {!row.enabled && <Badge>{t("common.disabled")}</Badge>}
                </div>
                {row.bound && <p className="mt-1 flex flex-wrap gap-x-2 text-xs leading-5 text-[var(--muted)]">
                  <bdi>{row.externalDisplayName}</bdi>
                  {row.boundAt && <time dateTime={row.boundAt}>{new Date(row.boundAt).toLocaleDateString(locale)}</time>}
                </p>}
              </div>
              {row.bound ? <Button className="text-[var(--danger)]" disabled={busy || locked}
                aria-label={t("oauthBind.unbindLabel", { provider: name })} aria-describedby={locked ? "locked-" + row.provider : undefined}
                onClick={() => setRemoving(row)}>{t("oauthBind.unbind")}</Button> :
                <Button disabled={busy} aria-label={t("oauthBind.bindLabel", { provider: name })}
                  onClick={() => void bind(provider)}>{t("oauthBind.bind")}</Button>}
              {locked && <p className="col-span-full text-sm leading-5 text-[var(--muted)]" id={"locked-" + row.provider}>{t("oauthBind.last")}</p>}
            </li>;
          })}
        </ul>}
      </>}
    {removing && <Dialog aria-labelledby="confirm-disconnect" className="max-w-md p-6" onDismiss={() => { if (!busy) setRemoving(undefined); }}>
      <h2 className="text-lg font-semibold wrap-anywhere" id="confirm-disconnect">{t("oauthBind.confirm", { provider: t(`oauth.providers.${removing.provider}`) })}</h2>
      <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("oauthBind.consequence")}</p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button disabled={busy} onClick={() => setRemoving(undefined)}>{t("common.cancel")}</Button>
        <Button className="text-[var(--danger)]" busy={busy} onClick={unbind}>{t("oauthBind.unbind")}</Button>
      </div>
    </Dialog>}
    {binding && <Dialog aria-label={t("oauthBind.title")} className="max-w-md p-0" onDismiss={cancelBind}>
      <OAuthTransition provider={binding} title={t("oauth.linking", { provider: t(`oauth.providers.${binding.key}`) })} description={t("oauth.consent")}
        onReturn={cancelBind} />
    </Dialog>}
  </section>;
}
