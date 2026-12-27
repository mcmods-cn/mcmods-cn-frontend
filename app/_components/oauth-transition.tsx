"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useI18n } from "../_lib/i18n-provider";
import type { OAuthProvider } from "../_lib/oauth-navigation.mts";
import { useSiteBrand } from "./site-brand-provider";
import { BrandLogo } from "./ui/brand-logo";
import { Icon } from "./ui/icon";
import { OAuthProviderIcon } from "./ui/oauth-provider-icon";

// Navigation callbacks don't always carry a provider. Remember only a short-lived
// decoration in this tab, never a credential, flow identifier or redirect target.
export const providerHintKey = "mcmods-oauth-provider";

export function OAuthTransition({ provider, title, description, state = "pending", back = "/login", children, onReturn }: {
  provider?: OAuthProvider;
  title: string;
  description: string;
  state?: "pending" | "error" | "choice";
  back?: string;
  children?: ReactNode;
  onReturn?: () => void;
}) {
  const { t } = useI18n();
  const brand = useSiteBrand();
  const backClass = "target-link mt-5 min-h-9 gap-1 rounded-sm text-sm font-medium text-[var(--muted)] hover:text-[var(--foreground)]";
  const Heading = onReturn ? "h2" : "h1";
  const content = <>
    <div className="mb-6 flex items-center justify-center" aria-hidden="true">
      <div className="grid size-14 place-items-center rounded-2xl border border-[var(--line)]"><BrandLogo src={brand.logoUrl} size={40} /></div>
      <div className="flex w-20 items-center gap-2 text-[var(--accent)]">
        <span className="h-px flex-1 bg-[var(--line)]" />
        {state === "pending" ? <Icon className="ui-spinner" name="loader" size={18} /> :
          state === "choice" ? <Icon name="link" /> : <Icon name="close" className="text-[var(--danger)]" />}
        <span className="h-px flex-1 bg-[var(--line)]" />
      </div>
      <div className="grid size-14 place-items-center rounded-2xl border border-[var(--line)]">
        {provider ? <OAuthProviderIcon provider={provider.key} size={30} /> : <Icon name="shield" size={20} />}
      </div>
    </div>
    <div role={state === "error" ? "alert" : "status"}>
      <Heading className="text-xl font-semibold text-balance">{title}</Heading>
      <p className="mt-2 text-sm leading-6 text-balance text-[var(--muted)]">{description}</p>
    </div>
    {children}
    {onReturn
      ? <button type="button" className={backClass} onClick={onReturn}><Icon name="left" />{t("oauth.backSettings")}</button>
      : <Link replace className={backClass} href={back}><Icon name="left" />{t("oauth.back")}</Link>}
  </>;
  if (onReturn) return <div className="p-8 text-center wrap-anywhere">{content}</div>;
  return <main className="grid min-h-[calc(100dvh-var(--site-header-height,4rem))] grid-cols-1 place-items-center px-4 py-8">
    <section className="w-full max-w-md rounded-2xl border border-[var(--line)] bg-[var(--panel)] p-6 text-center wrap-anywhere shadow-sm sm:p-8">
      {content}
    </section>
  </main>;
}
