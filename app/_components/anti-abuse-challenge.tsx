"use client";

import { FormEvent, useEffect, useId, useRef, useState } from "react";
import type { AntiAbuseChallenge } from "../_lib/anti-abuse-api";
import { useI18n } from "../_lib/i18n-provider";
import { keepFocusInDialog, usePickerDialog } from "./picker-dialog-focus";

type Turnstile = {
  render: (element: HTMLElement, options: {
    action: string;
    sitekey: string;
    callback: (token: string) => void;
    "error-callback": () => void;
    "expired-callback": () => void;
  }) => string;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let turnstileScript: Promise<Turnstile> | undefined;

function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!turnstileScript) {
    turnstileScript = new Promise<Turnstile>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      const timeout = window.setTimeout(() => fail(), 10_000);
      const fail = () => { clearTimeout(timeout); script.remove(); reject(new Error("Turnstile did not load")); };
      script.addEventListener("error", fail, { once: true });
      script.addEventListener("load", () => {
        clearTimeout(timeout);
        script.removeEventListener("error", fail);
        if (window.turnstile) resolve(window.turnstile);
        else fail();
      }, { once: true });
      document.head.appendChild(script);
    }).catch((error: unknown) => {
      turnstileScript = undefined;
      throw error;
    });
  }
  return turnstileScript;
}

export function AntiAbuseChallengeDialog({ challenge, busy, onCancel, onSubmit }: {
  challenge: AntiAbuseChallenge;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (proof: string) => void;
}) {
  const { t } = useI18n();
  const [answer, setAnswer] = useState("");
  const [widgetToken, setWidgetToken] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [widgetError, setWidgetError] = useState(false);
  const widget = useRef<HTMLDivElement>(null);
  const dialog = usePickerDialog(true);
  const titleId = useId();

  useEffect(() => {
    const { provider, siteKey } = challenge;
    if (provider !== "turnstile" || !siteKey) return;
    let cancelled = false;
    let removeWidget: (() => void) | undefined;
    const showError = () => {
      if (cancelled) return;
      setWidgetToken("");
      setWidgetError(true);
    };
    void loadTurnstile().then((turnstile) => {
      if (cancelled || !widget.current) return;
      const id = turnstile.render(widget.current, {
        action: challenge.action || "write",
        sitekey: siteKey,
        callback: (token) => {
          if (!cancelled) { setWidgetError(false); setWidgetToken(token); }
        },
        "error-callback": showError,
        "expired-callback": () => { if (!cancelled) setWidgetToken(""); },
      });
      removeWidget = () => turnstile.remove(id);
    }).catch(showError);
    return () => {
      cancelled = true;
      removeWidget?.();
    };
  }, [challenge, attempt]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const proof = challenge.provider === "turnstile" ? widgetToken : answer.trim();
    if (!busy && proof) onSubmit(`${challenge.id}:${proof}`);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-busy={busy}
      className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5 text-[var(--foreground)] shadow-2xl backdrop:bg-black/55"
      onCancel={(event) => { event.preventDefault(); if (!busy) onCancel(); }}
      onKeyDown={challenge.provider === "proof" ? keepFocusInDialog : undefined}
    >
      <form onSubmit={submit}>
        <h2 className="text-lg font-black" id={titleId}>{t("antiAbuse.challengeTitle")}</h2>
        <p className="mt-2 text-sm text-[var(--muted)]">{t("antiAbuse.challengeDescription")}</p>
        {challenge.provider === "proof" ? (
          <label className="mt-4 block text-sm font-bold">
            <span>{challenge.prompt || t("antiAbuse.prompt")}</span>
            <input autoFocus className="field mt-2" inputMode="numeric" value={answer} onChange={(event) => setAnswer(event.target.value)} />
          </label>
        ) : <div className="mt-4" ref={widget} />}
        {widgetError || (challenge.provider === "turnstile" && !challenge.siteKey) ? <p className="mt-3 text-sm font-bold text-[var(--danger)]" role="alert">{t("antiAbuse.verificationUnavailable")} {challenge.siteKey && <button type="button" className="button-secondary focus-ring" disabled={busy} onClick={() => { setWidgetToken(""); setWidgetError(false); setAttempt(value => value + 1); }}>{t("common.retry")}</button>}</p> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button className="button-secondary focus-ring" disabled={busy} type="button" onClick={onCancel}>{t("common.cancel")}</button>
          <button className="button-primary focus-ring disabled:cursor-not-allowed disabled:opacity-50" disabled={busy || (challenge.provider === "proof" ? !answer.trim() : !widgetToken)} type="submit">
            {busy ? t("antiAbuse.verifying") : t("antiAbuse.continue")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
