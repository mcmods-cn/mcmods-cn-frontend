"use client";

import Link from "next/link";
import { useI18n } from "../_lib/i18n-provider";
import { navItems } from "../_components/header-navigation";
import { Icon } from "../_components/ui/icon";

const documents = navItems.find(item => item.href === "/site-affairs")!.children!.slice(1);

export default function SiteAffairsHub() {
  const { t } = useI18n();
  return <main className="mx-auto w-full max-w-4xl px-4 py-8">
    <h1>{t("nav.siteAffairs")}</h1>
    <nav aria-label={t("nav.siteAffairs")} className="mt-6 grid gap-4 sm:grid-cols-2">
      {documents.map(item => <Link key={item.href} href={item.href} prefetch={false}
        className="surface interactive-card flex items-center justify-between gap-4 p-5 font-semibold hover:text-[var(--accent)]">
        {t(item.labelKey)}<Icon name="arrowRight" />
      </Link>)}
    </nav>
  </main>;
}
