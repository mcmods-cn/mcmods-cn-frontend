"use client";

import { PasswordInput } from "./ui/password-input";
import { OAuthProviderIcon } from "./ui/oauth-provider-icon";
import { Tooltip } from "./ui/tooltip";
import { OAuthCallback } from "./oauth-callback";
import { LoginPixelScene } from "./login-pixel-scene";
import type { FocusPoint } from "./login-scene/motion";
import styles from "./login-pixel-scene.module.css";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AuthResult, canAccessAdmin, clearAuth, hasUnconfirmedLogout, reconcileAuthentication, saveAuth } from "../_lib/auth";
import { ApiError, apiErrorMessage } from "../_lib/api-error.mts";
import { API_BASE_URL, apiRequest } from "../_lib/api";
import { runAuthenticationMutation } from "../_lib/authentication-mutation.mts";
import { oauthProviders, oauthProviderStartPath } from "../_lib/oauth-navigation.mts";
import { supportedLocales, useI18n } from "../_lib/i18n-provider";
import { normalizeInternalPath } from "../_lib/navigation";
import { retryAt, useDeadline } from "../_lib/use-deadline";
import { usernameValidationKey } from "../_lib/username-validation";
import { MinecraftLanguagePicker } from "./minecraft-language-picker";
import { useSiteBrand } from "./site-brand-provider";
import { TimezonePicker } from "./timezone-picker";
import { BrandLogo } from "./ui/brand-logo";
import { ChoiceTabs } from "./ui/choice-tabs";

type Registration = { token: string; expires: number };
type AuthMode = "login" | "register";
type LoginMethod = "password" | "emailCode";

const subscribeOnce = () => () => undefined;

// Only disclose a point relative to the artwork, even when a password
// input switches type. Both rectangles move together when the page scrolls.
function focusPoint(form: HTMLFormElement, control: Element): FocusPoint {
  // Picker controls can be portaled to document.body outside the stage.
  const stage = form.closest("main")!.getBoundingClientRect();
  const field = control.getBoundingClientRect();
  return { x: field.left - stage.left + field.width * .55, y: field.top - stage.top + field.height / 2 };
}

function useRegistrationDefaults(locale: string) {
  const hydrated = useSyncExternalStore(subscribeOnce, () => true, () => false);
  return useMemo(() => ({
    country: new Intl.Locale(hydrated ? navigator.language || locale : locale).region ?? new Intl.Locale(locale).region ?? "",
    timezone: hydrated ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" : "",
  }), [hydrated, locale]);
}

function switchForm(mode: AuthMode, method: LoginMethod = "password") {
  const url = new URL(window.location.href);
  url.searchParams.set("mode", mode);
  if (mode === "login") url.searchParams.set("method", method);
  else url.searchParams.delete("method");
  url.searchParams.delete("oauth");
  url.searchParams.delete("oauthError");
  window.history.pushState(null, "", url);
}

export function SiteLoginPanel() {
  const query = useSearchParams();
  if (query.has("oauth") || query.has("oauthError")) return <OAuthCallback key={query.toString()} />;
  return <LoginForm />;
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t, locale } = useI18n();
  const brand = useSiteBrand();
  const mode = searchParams.get("mode") === "register" ? "register" : "login";
  const loginMethod = mode === "login" && searchParams.get("method") === "emailCode" ? "emailCode" : "password";
  const nextPath = searchParams.getAll("next").length === 1 ? normalizeInternalPath(searchParams.get("next")) : "";
  const view = (mode === "register" ? mode : loginMethod) + ":" + nextPath;
  const [previousView, setPreviousView] = useState(view);
  const [account, setAccount] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [focus, setFocus] = useState<FocusPoint | null>(null);
  const defaults = useRegistrationDefaults(locale);
  const [country = defaults.country, setCountry] = useState<string>();
  const [timezone = defaults.timezone, setTimezone] = useState<string>();
  const [contentChoice, setPreferredContentLanguage] = useState("");
  const [uiChoice, setPreferredUILanguage] = useState("");
  const preferredContentLanguage = contentChoice || locale;
  const preferredUILanguage = uiChoice || locale;
  const [registration, setRegistration] = useState<Registration>();
  const [providers, setProviders] = useState<string[]>();
  const [providerFailure, setProviderFailure] = useState<{ retryAt: number }>();
  const [providerAttempt, setProviderAttempt] = useState(0);
  const providerDelay = useDeadline(providerFailure?.retryAt);
  const [resends, setResends] = useState<Record<string, number>>({});
  const codeKey = mode + ":" + email.trim().toLowerCase();
  const cooldown = useDeadline(Math.max(resends[codeKey] ?? 0, resends.all ?? 0));
  const [submitAt, setSubmitAt] = useState(0);
  const submitDelay = useDeadline(submitAt);
  const submission = useRef<AbortController | null>(null);
  const [invalid, setInvalid] = useState<{ field: string; key: string }>();
  const describe = (field: string) => invalid?.field === field ? { "aria-invalid": true, "aria-describedby": "auth-validation" } as const : {};
  const codeRequest = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const [sent, setSent] = useState("");
  const [accountType, setAccountType] = useState("");
  const [ambiguous, setAmbiguous] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [message, setMessage] = useState("");

  useLayoutEffect(() => {
    const element = form.current!;
    const observer = new ResizeObserver(() => {
      const control = document.activeElement;
      if (control?.matches("input, select, button") && element.contains(control)) setFocus(focusPoint(element, control));
    });
    observer.observe(element);
    observer.observe(element.closest("main")!);
    return () => observer.disconnect();
  }, [view]);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<{ providers: string[] }>("/api/v1/auth/oauth/providers", { signal: controller.signal })
      .then(result => {
        if (!Array.isArray(result.providers)) throw new Error();
        if (!controller.signal.aborted) setProviders(result.providers);
      })
      .catch(error => { if (!controller.signal.aborted) setProviderFailure({ retryAt: retryAt(error) }); });
    return () => controller.abort();
  }, [providerAttempt]);

  useEffect(() => {
    if (!registration) return;
    const timer = window.setTimeout(() => {
      setRegistration(undefined);
      setMessage(t("login.invalidCode"));
    }, Math.max(0, registration.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [registration, t]);

  useLayoutEffect(() => () => {
    codeRequest.current?.abort();
    codeRequest.current = null;
    submission.current?.abort();
    submission.current = null;
  }, [view]);

  function resetCodeFields() {
    setSendingCode(false);
    setInvalid(undefined);
    setEmailCode("");
    setMessage("");
    setSent("");
  }

  function changeEmail(value: string) {
    codeRequest.current?.abort();
    resetCodeFields();
    setRegistration(undefined);
    setEmail(value);
  }

  // Clear secrets before rendering another form, including on Back/Forward.
  // The one-time registration token is created only by verified email login.
  if (previousView !== view) {
    setPreviousView(view);
    setLoading(false);
    resetCodeFields();
    setPassword("");
    setShowPassword(false);
    setFocus(null);
    setAmbiguous(false);
    setAccountType("");
    if (mode !== "register") setRegistration(undefined);
  }
  useEffect(() => {
    if (mode === "register" && registration) form.current?.querySelector("input")?.focus();
  }, [mode, registration]);

  const visibleProviders = oauthProviders.filter(item => providers?.includes(item.key));
  useEffect(() => {
    if (invalid && !loading) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    else if (message && !loading) form.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [invalid, message, loading]);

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
    if (submission.current || loading || submitDelay) return;
    setInvalid(undefined);
    codeRequest.current?.abort();
    setSendingCode(false);
    setMessage("");
    setSent("");
    if (mode === "register") {
      const validation = usernameValidationKey(username);
      if (validation) return setInvalid({ field: "username", key: validation });
      const bytes = new TextEncoder().encode(password).length;
      if (bytes < 8 || bytes > 1024) return setInvalid({ field: "password", key: "login.invalidPassword" });
    }
    const controller = submission.current = new AbortController();
    const location = window.location.href;
    const current = () => submission.current === controller && !controller.signal.aborted && location === window.location.href;
    setLoading(true);
    try {
      const result = await runAuthenticationMutation(API_BASE_URL, async ({ fetch: fetcher, assertCurrent }) => {
        assertCurrent();
        if (!current()) throw new DOMException("Form changed", "AbortError");
        try {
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
          if (!current()) throw new DOMException("Form changed", "AbortError");
          saveAuth(result);
          return result;
        } catch (error) {
          if (!(error instanceof ApiError) || error.status < 400 || error.status >= 500) await reconcileAuthentication();
          throw error;
        }
      }, controller.signal);
      if (current()) router.replace(destinationAfterLogin(nextPath, result.user));
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiError) {
        if (error.code === "REGISTRATION_REQUIRED" && loginMethod === "emailCode" && mode === "login") {
          const details = error.details as { registrationToken?: string; expiresInSeconds?: number } | undefined;
          if (details?.registrationToken?.length === 32 && details.expiresInSeconds) {
            setRegistration({ token: details.registrationToken, expires: Date.now() + details.expiresInSeconds * 1000 });
            switchForm("register");
            return;
          }
        }
        if (error.code === "INVALID_CREDENTIALS") setAmbiguous(true);
        if (error.retryAfter) setSubmitAt(retryAt(error));
        if (error.code === "INVALID_EMAIL_CODE") return setInvalid({ field: "code", key: "login.invalidCode" });
        if (error.code === "INVALID_PASSWORD_LENGTH") return setInvalid({ field: "password", key: "login.invalidPassword" });
      }
      setMessage(errorText(error));
    } finally {
      if (submission.current === controller) {
        submission.current = null;
        setLoading(false);
      }
    }
  }

  async function requestEmailCode() {
    setMessage("");
    if (sendingCode || cooldown) return;
    setInvalid(undefined);
    if (!email || !form.current?.querySelector<HTMLInputElement>('input[name="email"]')?.validity.valid) {
      setInvalid({ field: "email", key: "login.validEmailRequired" });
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
      const deadline = Date.now() + result.resendAfterSeconds * 1000;
      setResends(previous => ({ ...previous, [codeKey]: deadline }));
      setSent(t("login.sentFor", { seconds: result.expiresInSeconds }));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError) {
        const deadline = retryAt(error) || (error.code === "EMAIL_DELIVERY_FAILED" ? Date.now() + 30_000 : 0);
        setResends(previous => ({ ...previous, [error.status === 429 ? "all" : codeKey]: deadline }));
      }
      setMessage(errorText(error));
    } finally {
      if (!controller.signal.aborted) setSendingCode(false);
    }
  }

  const fieldGap = mode === "login" ? "gap-4 lg:gap-6" : "gap-4";
  const codeFields = <div className={`grid min-w-0 ${fieldGap}`}>
    <Field validation={describe("email")} label={t("login.email")} value={email} onChange={changeEmail} type="email" placeholder="name@example.com" required />
    {!registration && <div className="grid gap-2">
      <label className="text-sm font-semibold" htmlFor="auth-code">{t("login.code")}</label>
      <div className="flex flex-wrap gap-2">
        <input {...describe("code")} id="auth-code" name="code" spellCheck={false} className="field min-w-0 flex-1 basis-24" value={emailCode} autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required onChange={event => setEmailCode(event.target.value)} />
        <button className="button-secondary focus-ring" disabled={sendingCode || cooldown > 0} type="button" onClick={requestEmailCode}>
          {cooldown ? t("login.retryAfter", { seconds: cooldown }) : t(sendingCode ? "login.sendingCode" : "login.sendCode")}
        </button>
      </div>
    </div>}
    {(sent || registration) && <p role="status" className="text-sm text-[var(--accent)]">
      {registration ? t("login.verifyRegistration") : sent}
    </p>}
  </div>;

  const passwordField = (
    <div className="grid gap-2">
      <label className="text-sm font-semibold" htmlFor="auth-password">{t("login.password")}</label>
      <PasswordInput {...describe("password")} id="auth-password" name="password" required
        visible={showPassword} onToggle={() => setShowPassword(value => !value)}
        value={password} onChange={event => setPassword(event.target.value)}
        autoComplete={mode === "register" ? "new-password" : "current-password"} />
      {mode === "register" && <PasswordStrength password={password} />}
    </div>
  );

  const registrationFields = (
    <div className="grid gap-4">
      <Field validation={describe("username")} label={t("login.username")} value={username} onChange={setUsername} required />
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
      {passwordField}
    </div>
  );

  return (
    <main className={styles.stage}>
      <LoginPixelScene focus={focus} passwordVisible={showPassword} />
      <div className={styles.intro}>
        <div data-login-hero className={styles.hero}>
          <Link className={`${styles.brand} max-w-full items-center gap-3 rounded-lg`} href="/">
            <BrandLogo src={brand.logoUrl} size={44} />
            <span className="truncate font-bold" translate="no">{brand.siteName}</span>
          </Link>
          <h1>{t(mode === "login" ? "login.title" : "login.createAccount")}</h1>
          <p>{t("login.subtitle")}</p>
        </div>
      </div>

      <section data-login-card className={`${styles.card} surface min-w-0 p-4 sm:p-6 lg:p-8`}>
        <ChoiceTabs<AuthMode> label={t("login.modeLabel")} variant="segmented" value={mode}
          disabled={loading} onChange={switchForm} options={[
            { value: "login", label: t("common.login"), icon: "login" },
            { value: "register", label: t("common.register"), icon: "userPlus" },
          ]}>
          <form ref={form} onInput={() => setInvalid(undefined)}
            onInvalid={event => {
              const input = event.target as HTMLInputElement;
              if (input !== event.currentTarget.querySelector("input:invalid")) return;
              const field = input.name;
              const key = field === "email" ? "login.validEmailRequired" : field === "code" ? "login.invalidCode" : "social.required";
              setInvalid({ field, key });
            }} className={mode === "login" ? "mt-3 lg:mt-4" : "mt-5"} onSubmit={handleSubmit}
            onFocus={event => {
              if (event.target.matches("input, select, button")) setFocus(focusPoint(event.currentTarget, event.target));
            }}
            onBlur={() => setFocus(null)}>
            <fieldset className={`min-w-0 space-y-4 ${mode === "login" ? "lg:space-y-6" : ""}`} disabled={loading}>
              {mode === "register" ? registrationFields : (
                <ChoiceTabs<LoginMethod> label={t("login.methodLabel")} variant="underline" value={loginMethod}
                  disabled={loading} onChange={method => switchForm("login", method)} options={[
                    { value: "password", label: t("login.passwordLogin") },
                    { value: "emailCode", label: t("login.emailCodeLogin") },
                  ]}>
                  <div className={`mt-4 grid lg:mt-5 ${fieldGap}`}>
                    {loginMethod === "emailCode" ? codeFields : <>
                      <Field validation={describe("username")} label={t("login.account")} value={account} onChange={setAccount} placeholder={t("login.accountPlaceholder")} required />
                      {ambiguous && <select className="field" value={accountType} aria-label={t("login.account")} onChange={e => setAccountType(e.target.value)}>
                        <option value="">{t("login.accountPlaceholder")}</option>
                        <option value="username">{t("login.username")}</option><option value="email">{t("login.email")}</option><option value="publicId">ID</option>
                      </select>}
                      {passwordField}
                    </>}
                  </div>
                </ChoiceTabs>
              )}
              {invalid && <p role="alert" id="auth-validation" className="text-sm text-[var(--danger)]">{t(invalid.key)}</p>}
              {message && <div role="alert" tabIndex={-1} className="rounded-lg bg-[var(--red-soft)] px-3 py-2 text-sm text-[var(--red)]">
                {message}
              </div>}
              <button className="button-primary w-full" disabled={loading || submitDelay > 0} type="submit">
                {submitDelay ? t("login.retryAfter", { seconds: submitDelay }) : loading ? t("login.processing") : mode === "login" ? t("common.login") : t("login.createAccount")}
              </button>
            </fieldset>
          </form>
        </ChoiceTabs>

        {!providers && <div className="mt-5 flex min-h-16 flex-wrap items-center justify-center gap-2 text-sm" role={providerFailure ? "alert" : "status"}>
          {providerFailure ? <><span>{t("oauth.unavailable")}</span>
            <button type="button" className="button-secondary" disabled={!!providerDelay} onClick={() => { setProviderFailure(undefined); setProviderAttempt(n => n + 1); }}>
              {providerDelay ? t("login.retryAfter", { seconds: providerDelay }) : t("common.retry")}
            </button></> : t("common.loading")}
        </div>}
        {visibleProviders.length > 0 && <>
          <div className="my-5 flex items-center gap-3 text-xs font-semibold text-[var(--muted)] lg:my-6">
            <span className="h-px flex-1 bg-[var(--line)]" />{t("login.thirdParty")}<span className="h-px flex-1 bg-[var(--line)]" />
          </div>
          <div className="flex flex-wrap justify-center gap-3 lg:gap-4">
            {visibleProviders.map(provider => <Tooltip key={provider.key} label={t(`oauth.providers.${provider.key}`)}>{trigger =>
              <a {...trigger} aria-label={t("oauth.signIn", { provider: t(`oauth.providers.${provider.key}`) })}
                className="oauth-trigger inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--line)] bg-[var(--panel)] hover:border-[var(--control-line)] hover:bg-[var(--panel-subtle)]"
                href={oauthProviderStartPath(provider.key, nextPath)} onClick={event => {
                  if (!hasUnconfirmedLogout()) return;
                  event.preventDefault();
                  const destination = event.currentTarget.href;
                  void clearAuth().then(confirmed => { if (confirmed) window.location.assign(destination); });
                }}>
                <OAuthProviderIcon provider={provider.key} />
              </a>}
            </Tooltip>)}
          </div>
        </>}
      </section>
    </main>
  );
}

function Field({ validation, label, value, onChange, placeholder, type = "text", required = false }: { validation?: React.AriaAttributes; label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string; required?: boolean }) {
  const name = type === "email" ? "email" : required ? "username" : "country";
  return (
    <label className="block text-sm font-semibold">
      {label}
      <input {...validation} className="field mt-2" name={name} autoComplete={name} spellCheck={false} autoCapitalize="none" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} type={type} required={required} />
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
