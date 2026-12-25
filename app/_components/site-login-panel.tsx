"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, useEffect, useRef, useState } from "react";
import { AuthResult, acceptOAuthSession, canAccessAdmin, clearAuth, hasUnconfirmedLogout, saveAuth } from "../_lib/auth";
import { ApiError, apiErrorMessage } from "../_lib/api-error.mts";
import { API_BASE_URL, apiRequest } from "../_lib/api";
import { runAuthenticationMutation } from "../_lib/authentication-mutation.mts";
import { oauthProviders, oauthProviderStartPath } from "../_lib/oauth-navigation.mts";
import { supportedLocales, useI18n } from "../_lib/i18n-provider";
import { normalizeInternalPath } from "../_lib/navigation";
import { usernameValidationKey } from "../_lib/username-validation";
import { MinecraftLanguagePicker } from "./minecraft-language-picker";
import { TimezonePicker } from "./timezone-picker";

export function SiteLoginPanel() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t, locale } = useI18n();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [loginMethod, setLoginMethod] = useState<"password" | "emailCode">("password");
  const [account, setAccount] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [country, setCountry] = useState(new Intl.Locale(locale).region ?? "");
  const [timezone, setTimezone] = useState("");
  const [contentChoice, setPreferredContentLanguage] = useState("");
  const [uiChoice, setPreferredUILanguage] = useState("");
  const preferredContentLanguage = contentChoice || locale;
  const preferredUILanguage = uiChoice || locale;
  const [registration, setRegistration] = useState<{ token: string; expires: number }>();
  const [providers, setProviders] = useState<string[]>([]);
  const [cooldown, setCooldown] = useState(0);
  const [submitDelay, setSubmitDelay] = useState(0);
  const codeRequest = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const [sent, setSent] = useState("");
  const focusFirst = useRef(false);
  const initializedRegistration = useRef(false);
  const [accountType, setAccountType] = useState("");
  const [ambiguous, setAmbiguous] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [message, setMessage] = useState("");
  const nextPath = normalizeInternalPath(searchParams.get("next"));

  useEffect(() => {
    if (searchParams.get("oauth") !== "success") return;
    let cancelled = false;
    void runAuthenticationMutation(API_BASE_URL, async ({ assertCurrent }) => {
        const user = await acceptOAuthSession(() => { assertCurrent(); return !cancelled; });
        if (!cancelled) router.replace(user ? destinationAfterLogin(nextPath, user) : "/login");
      })
      .catch(() => {
        if (!cancelled) router.replace("/login?oauthError=1");
      });
    return () => {
      cancelled = true;
    };
  }, [nextPath, router, searchParams]);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ providers: string[] }>("/api/v1/auth/oauth/providers", { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted && Array.isArray(result.providers)) setProviders(result.providers); })
      .catch(() => { /* Only configured providers can start sign-in. */ });
    return () => { controller.abort(); codeRequest.current?.abort(); };
  }, []);

  const waiting = cooldown > 0 || submitDelay > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      setCooldown(n => Math.max(0, n - 1));
      setSubmitDelay(n => Math.max(0, n - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);
  useEffect(() => {
    if (!registration) return;
    const timer = window.setTimeout(() => {
      setRegistration(undefined);
      setMessage(t("login.invalidCode"));
    }, Math.max(0, registration.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [registration, t]);

  function clearCode() {
    codeRequest.current?.abort();
    codeRequest.current = null;
    setSendingCode(false);
    setCooldown(0);
    setEmailCode("");
    setMessage("");
    setSent("");
    setRegistration(undefined);
  }

  function switchForm(next: typeof mode, method: typeof loginMethod = "password") {
    if (next === mode && method === loginMethod) return;
    clearCode();
    setPassword("");
    setShowPassword(false);
    setAmbiguous(false);
    setAccountType("");
    setMode(next);
    setLoginMethod(method);
    if (next === "register" && !initializedRegistration.current) {
      initializedRegistration.current = true;
      setCountry(new Intl.Locale(navigator.language || locale).region ?? new Intl.Locale(locale).region ?? "");
      setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    }
    focusFirst.current = true;
  }

  const visibleMessage = message || (mode === "login" && searchParams.get("oauthError") ? t("login.oauthParseFailed") : "");
  useEffect(() => {
    if (focusFirst.current) {
      focusFirst.current = false;
      form.current?.querySelector("input")?.focus();
    } else if (visibleMessage && !loading) form.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [mode, loginMethod, visibleMessage, loading]);

  function errorText(error: unknown) {
    if (error instanceof Error && error.name === "ConfigurationChanged") return t("login.refreshRequired");
    if (error instanceof ApiError) {
      const key = new Map([
        ["INVALID_CREDENTIALS", "login.invalidCredentials"], ["INVALID_EMAIL_CODE", "login.invalidCode"],
        ["ACCOUNT_DISABLED", "login.accountDisabled"], ["REGISTRATION_CONFLICT", "login.conflict"],
        ["INVALID_PASSWORD_LENGTH", "login.invalidPassword"], ["INVALID_LOGIN_INPUT", "apiErrors.HTTP_400"],
        ["AUTH_BUSY", "login.unavailable"], ["AUTH_UNAVAILABLE", "login.unavailable"],
      ]).get(error.code);
      if (key) return t(key);
    }
    return apiErrorMessage(error, t, t("login.unavailable"));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || submitDelay) return;
    codeRequest.current?.abort();
    setSendingCode(false);
    setMessage("");
    setSent("");
    if (mode === "register") {
      const bytes = new TextEncoder().encode(password).length;
      if (bytes < 8 || bytes > 1024) {
        setMessage(t("login.invalidPassword"));
        return;
      }
      const validation = usernameValidationKey(username);
      if (validation) {
        setMessage(t(validation));
        return;
      }
    }
    setLoading(true);
    try {
      const result = await runAuthenticationMutation(API_BASE_URL, async ({ fetch: fetcher, assertCurrent }) => {
        const result =
        mode === "login"
          ? loginMethod === "password"
            ? await apiRequest<AuthResult>("/api/v1/auth/login", {
                method: "POST",
                body: JSON.stringify({ account, password, accountType: accountType || undefined }),
              }, undefined, fetcher)
            : await apiRequest<AuthResult>("/api/v1/auth/email-login", {
                method: "POST",
                body: JSON.stringify({ email, code: emailCode }),
              }, undefined, fetcher)
          : await apiRequest<AuthResult>("/api/v1/auth/register", {
              method: "POST",
              body: JSON.stringify({
                username,
                email,
                ...(registration ? { registrationToken: registration.token } : { code: emailCode }),
                password,
                country,
                timezone,
                preferredContentLanguage,
                preferredUILanguage,
              }),
            }, undefined, fetcher);
        assertCurrent();
        saveAuth(result);
        return result;
      });
      router.replace(destinationAfterLogin(nextPath, result.user));
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.code === "REGISTRATION_REQUIRED" && loginMethod === "emailCode" && mode === "login") {
          const details = error.details as { registrationToken?: string; expiresInSeconds?: number } | undefined;
          if (details?.registrationToken?.length === 32 && details.expiresInSeconds) {
            switchForm("register");
            setRegistration({ token: details.registrationToken, expires: Date.now() + details.expiresInSeconds * 1000 });
            setSent(t("login.verifyRegistration"));
            return;
          }
        }
        if (error.code === "INVALID_CREDENTIALS") setAmbiguous(true);
        if (error.retryAfter) setSubmitDelay(error.retryAfter);
      }
      setMessage(errorText(error));
    } finally {
      setLoading(false);
    }
  }

  async function requestEmailCode() {
    setMessage("");
    if (!email.includes("@")) {
      setMessage(t("login.validEmailRequired"));
      return;
    }
    codeRequest.current?.abort();
    const controller = codeRequest.current = new AbortController();
    setSent("");
    setSendingCode(true);
    try {
      const result = await apiRequest<{ sent: boolean; expiresInSeconds: number; resendAfterSeconds: number }>("/api/v1/auth/email-code", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({ email, purpose: mode === "register" ? "register" : "login" }),
      });
      if (controller.signal.aborted) return;
      setCooldown(result.resendAfterSeconds);
      setSent(t("login.sentFor", { seconds: result.expiresInSeconds }));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError) setCooldown(error.retryAfter || (error.code === "EMAIL_DELIVERY_FAILED" ? 30 : 0));
      setMessage(errorText(error));
    } finally {
      if (!controller.signal.aborted) setSendingCode(false);
    }
  }

  const codeFields = <div className="grid min-w-0 gap-3">
    <Field label={t("login.email")} value={email} onChange={value => { clearCode(); setEmail(value); }} type="email" placeholder="name@example.com" required />
    {!registration && <div className="grid gap-2">
      <label className="text-sm font-semibold" htmlFor="auth-code">{t("login.code")}</label>
      <div className="flex flex-wrap gap-2">
        <input id="auth-code" name="code" spellCheck={false} className="field min-w-0 flex-1 basis-24" value={emailCode} autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required onChange={event => setEmailCode(event.target.value)} />
        <button className="button-secondary focus-ring" disabled={sendingCode || cooldown > 0} type="button" onClick={requestEmailCode}>
          {cooldown ? t("login.retryAfter", { seconds: cooldown }) : t(sendingCode ? "login.sendingCode" : "login.sendCode")}
        </button>
      </div>
    </div>}
    {sent && <p role="status" className="text-sm text-[var(--accent)]">{sent}</p>}
  </div>;

  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-8 text-[var(--foreground)]">
      <div className="mx-auto grid grid-cols-1 min-h-[calc(100vh-4rem)] w-full max-w-6xl items-center gap-6 lg:grid-cols-[1fr_420px]">
        <section className="space-y-5">
          <Link className="inline-flex items-center gap-3" href="/">
            <span className="grid h-11 w-11 place-items-center rounded-lg bg-[var(--accent)] font-bold text-[var(--on-accent)]">M</span>
            <span className="text-xl font-bold">{t("common.appName")}</span>
          </Link>
          <div className="max-w-2xl space-y-3">
            <h1 className="text-4xl font-bold leading-tight md:text-5xl">{t(mode === "login" ? "login.title" : "login.createAccount")}</h1>
            <p className="text-lg leading-8 text-[var(--muted)]">{t("login.subtitle")}</p>
          </div>
        </section>

        <section className="surface min-w-0 rounded-lg p-4 sm:p-6">
          <div className="mb-6">
            <div>
              <h2 className="text-2xl font-bold">{mode === "login" ? t("common.login") : t("common.register")}</h2>

            </div>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-2 rounded-lg bg-[var(--panel-subtle)] p-1">
            <button className={`rounded-md px-3 py-2 text-sm font-semibold ${mode === "login" ? "bg-[var(--panel)]" : "text-[var(--muted)]"}`} type="button" aria-pressed={mode === "login"} disabled={loading} onClick={() => switchForm("login")}>{t("common.login")}</button>
            <button className={`rounded-md px-3 py-2 text-sm font-semibold ${mode === "register" ? "bg-[var(--panel)]" : "text-[var(--muted)]"}`} type="button" aria-pressed={mode === "register"} disabled={loading} onClick={() => switchForm("register")}>{t("common.register")}</button>
          </div>

          <form ref={form} onSubmit={handleSubmit}>
            <fieldset className="min-w-0 space-y-4" disabled={loading}>
            {mode === "login" ? (
              <>
                <div className="grid grid-cols-2 gap-2 rounded-lg bg-[var(--panel-subtle)] p-1">
                  <button className={`rounded-md px-3 py-2 text-sm font-semibold ${loginMethod === "password" ? "bg-[var(--panel)]" : "text-[var(--muted)]"}`} type="button" aria-pressed={loginMethod === "password"} onClick={() => switchForm("login", "password")}>{t("login.passwordLogin")}</button>
                  <button className={`rounded-md px-3 py-2 text-sm font-semibold ${loginMethod === "emailCode" ? "bg-[var(--panel)]" : "text-[var(--muted)]"}`} type="button" aria-pressed={loginMethod === "emailCode"} onClick={() => switchForm("login", "emailCode")}>{t("login.emailCodeLogin")}</button>
                </div>
                {loginMethod === "password" ? (
                  <>
                    <Field label={t("login.account")} value={account} onChange={setAccount} placeholder={t("login.accountPlaceholder")} required />
                    {ambiguous && <select className="field" value={accountType} aria-label={t("login.account")} onChange={e => setAccountType(e.target.value)}>
                      <option value="">{t("login.accountPlaceholder")}</option>
                      <option value="username">{t("login.username")}</option><option value="email">{t("login.email")}</option><option value="publicId">ID</option>
                    </select>}
                  </>
                ) : codeFields}
              </>
            ) : (
              <>
                <Field label={t("login.username")} value={username} onChange={setUsername} required />
                {codeFields}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t("login.country")} value={country} onChange={setCountry} />
                  <label className="block text-sm font-semibold">
                    {t("login.timezone")}
                    <TimezonePicker className="mt-2" title={t("timezonePicker.registrationTitle")} value={timezone} onChange={setTimezone} />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-2 text-sm font-semibold">
                    <span>{t("login.primaryLanguage")}</span>
                    <MinecraftLanguagePicker
                      multiple={false}
                      title={t("contentLanguage.selectPrimary")}
                      values={preferredContentLanguage ? [preferredContentLanguage] : []}
                      onChange={(values) => setPreferredContentLanguage(values[0] ?? "")}
                    />
                  </label>
                  <LanguageSelect label={t("login.secondaryLanguage")} value={preferredUILanguage} onChange={setPreferredUILanguage} />
                </div>
              </>
            )}

            {mode === "register" || loginMethod === "password" ? (
              <label className="block text-sm font-semibold">
                {t("login.password")}
                <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                  <input name="password" spellCheck={false} className="field" type={showPassword ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === "register" ? "new-password" : "current-password"} required />
                  <button className="button-secondary focus-ring" type="button" onClick={() => setShowPassword((value) => !value)}>{showPassword ? t("login.hidePassword") : t("login.showPassword")}</button>
                </div>
                {mode === "register" && <PasswordStrength password={password} />}
              </label>
            ) : null}

            {visibleMessage ? <div role="alert" tabIndex={-1} className="rounded-lg border border-[var(--red)]/40 bg-[var(--red)]/10 px-3 py-2 text-sm text-[var(--red)]">{visibleMessage}</div> : null}

            <button className="button-primary focus-ring w-full" disabled={loading || submitDelay > 0} type="submit">
              {submitDelay ? t("login.retryAfter", { seconds: submitDelay }) : loading ? t("login.processing") : mode === "login" ? t("common.login") : t("login.createAccount")}
            </button>
            </fieldset>
          </form>

          {providers.length > 0 && <>
          <div className="my-5 flex items-center gap-3 text-xs font-semibold text-[var(--muted)]">
            <span className="h-px flex-1 bg-[var(--line)]" />{t("login.thirdParty")}<span className="h-px flex-1 bg-[var(--line)]" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            {oauthProviders.filter(item => providers.includes(item.key)).map((provider) => <a key={provider.key} className="button-secondary focus-ring text-center" href={oauthProviderStartPath(provider.key, nextPath)}
              onClick={event => {
                if (!hasUnconfirmedLogout()) return;
                event.preventDefault();
                const destination = event.currentTarget.href;
                void clearAuth().then(confirmed => { if (confirmed) window.location.assign(destination); });
              }}>{provider.label}</a>)}
          </div></>}
        </section>
      </div>
    </main>
  );
}

function Field({ label, value, onChange, placeholder, type = "text", required = false }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string; required?: boolean }) {
  const name = type === "email" ? "email" : required ? "username" : "country";
  return (
    <label className="block text-sm font-semibold">
      {label}
      <input className="field mt-2" name={name} autoComplete={name} spellCheck={false} autoCapitalize="none" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} type={type} required={required} />
    </label>
  );
}

function LanguageSelect({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="block text-sm font-semibold">
      {label}
      <select className="field mt-2" name="locale" autoComplete="language" value={value} onChange={(event) => onChange(event.target.value)}>
        {supportedLocales.map((language) => <option key={language.code} value={language.code}>{language.label}</option>)}
      </select>
    </label>
  );
}

function PasswordStrength({ password }: { password: string }) {
  const { t } = useI18n();
  if (!password) return null;
  const score = Number(password.length >= 8) + Number(/[A-Z]/.test(password)) + Number(/[a-z]/.test(password)) + Number(/\d/.test(password)) + Number(/[^A-Za-z0-9]/.test(password));
  const label = score >= 4 ? t("login.strengthStrong") : score >= 3 ? t("login.strengthMedium") : t("login.strengthWeak");
  const color = score >= 4 ? "text-[var(--accent)]" : score >= 3 ? "text-[var(--warning)]" : "text-[var(--red)]";
  return <span className={`mt-2 block text-xs font-semibold ${color}`}>{t("login.passwordStrength", { level: label })}</span>;
}

function destinationAfterLogin(nextPath: string, user: AuthResult["user"]) {
  if (nextPath === "/admin" && !canAccessAdmin(user)) return "/user";
  return nextPath || "/user";
}
