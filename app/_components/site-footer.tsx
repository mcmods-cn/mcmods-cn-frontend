"use client";

import Link from "next/link";
import { canAccessReviewQueue, useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { filingDefaults, validFilingURL } from "../_lib/site-filings.mts";
import { useSiteBrand } from "./site-brand-provider";
import { BrandLogo } from "./ui/brand-logo";
import { Icon } from "./ui/icon";

const columns = [
  ["footer.resources", [
    ["/mods", "nav.mods"], ["/modpacks", "nav.modpacks"], ["/plugins", "nav.plugins"],
    ["/servers", "nav.servers"], ["/authors", "footer.creators"],
  ]],
  ["footer.community", [
    ["/discussions", "footer.discussions"], ["/tutorials", "nav.tutorials"],
    ["/news", "nav.news"], ["/tools", "nav.tools"],
  ]],
  ["footer.about", [
    ["/site-affairs/about", "nav.aboutSite"], ["/site-affairs/changelogs", "nav.siteChangelogs"],
    ["/issues", "footer.feedback"], ["/reviews", "site.reviewQueue"],
  ]],
] as const;

export function SiteFooter() {
  const brand = useSiteBrand();
  const { user } = useAuthSnapshot();
  const { t } = useI18n();
  return <footer className="border-t border-[var(--line)] bg-[var(--panel)]">
    <div className="mx-auto max-w-7xl px-4 pt-10 pb-6 wrap-anywhere sm:px-6 lg:px-8 lg:pt-12">
      <div className="grid grid-cols-1 gap-8 pb-8 lg:grid-cols-[2fr_3fr] lg:gap-12">
        <div>
          <Link className="target-link gap-3 rounded-lg text-lg font-bold" href="/" translate="no">
            <BrandLogo src={brand.logoUrl} /><span>{brand.siteName}</span>
          </Link>
          <p className="mt-3 max-w-xs text-sm leading-6 text-balance text-[var(--muted)]">{t("footer.tagline")}</p>
        </div>
        <div className="grid grid-cols-2 gap-4 min-[368px]:[&:lang(zh)]:grid-cols-3 sm:grid-cols-3 sm:gap-6">
          {columns.map(([heading, links]) => <nav key={heading} aria-label={t(heading)}>
            <h2 className="mb-2 text-sm font-semibold">{t(heading)}</h2>
            <ul className="text-sm text-[var(--muted)]">
              {links.map(([href, key]) => href === "/reviews" && !canAccessReviewQueue(user) ? null :
                <li key={href}><Link className="target-link min-h-9 rounded-sm hover:text-[var(--accent)]" href={href}
                  prefetch={false}>{t(key)}</Link></li>)}
            </ul>
          </nav>)}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-[var(--line)] pt-5 text-xs leading-5 text-[var(--muted)]">
        <p className="flex flex-wrap gap-x-4 gap-y-1"><span translate="no">© 2026 {brand.siteName}</span><span>{t("footer.credit")}</span></p>
        <div className="flex flex-wrap items-center gap-x-5 text-[0.8125rem] font-medium">
          {(["terms", "privacy"] as const).map(kind => (
            <Link key={kind} className="target-link min-h-11 rounded-sm hover:text-[var(--accent)] md:min-h-9"
              href={`/site-affairs/${kind}`} prefetch={false}>{t(`footer.${kind}`)}</Link>
          ))}
        </div>
        {(brand.icpNumber || brand.publicSecurityNumber) && <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-1">
          <Filing number={brand.icpNumber} href={brand.icpUrl || filingDefaults.icpUrl} icon="globe" />
          <Filing number={brand.publicSecurityNumber} href={brand.publicSecurityUrl || filingDefaults.publicSecurityUrl} icon="shield" />
        </div>}
      </div>
    </div>
  </footer>;
}

function Filing({ number, href, icon }: { number: string; href: string; icon: "globe" | "shield" }) {
  if (!number) return null;
  const content = <><Icon name={icon} size={16} className="shrink-0" /><span translate="no">{number}</span></>;
  return validFilingURL(href)
    ? <a className="target-link gap-1.5 rounded-sm hover:text-[var(--accent)]" href={href} target="_blank" rel="noopener noreferrer">{content}</a>
    : <span className="inline-flex items-center gap-1.5">{content}</span>;
}
