"use client";

import Link from "next/link";
import { useI18n } from "../_lib/i18n-provider";
import { useSiteMarkdownConfig } from "../_lib/site-markdown-config";
import { IconFont } from "./iconfont";

const tools = [
  { key: "plantuml", href: "/tools/plantuml", symbol: "◇" },
  {
    key: "logs",
    href: "/tools/logs",
    symbol: "≡",
  },
  {
    key: "playground",
    href: "/tools/playground",
    symbol: "¶",
  },
  {
    key: "permissions",
    href: "/permissions/compare",
    symbol: "⌘",
  },
];

export function ToolsIndex() {
  const { t } = useI18n();
  const { plantUML } = useSiteMarkdownConfig();

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <section className="mx-auto max-w-7xl px-4 py-8">
        <div className="mb-6">
          <p className="text-sm font-semibold text-[var(--accent)]">{t("tools.index.kicker")}</p>
          <h1>{t("tools.index.title")}</h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("tools.index.description")}</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {tools.map((tool) => (
            <Link
              key={tool.key}
              className="surface focus-ring group flex min-h-44 flex-col justify-between rounded-lg p-5 interactive-card hover:border-[var(--accent)]"
              href={tool.href}
            >
              <span aria-hidden="true" className="grid size-12 place-items-center overflow-hidden rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
                <IconFont className="text-2xl" name={tool.key} fallback={tool.symbol} />
              </span>
              <span>
                <span className="block text-xl font-bold group-hover:text-[var(--accent)]">
                  {t(`tools.cards.${tool.key}.title`)}
                </span>
                <span className="mt-2 block text-sm leading-6 text-[var(--muted)]">
                  {tool.key === "plantuml" && !plantUML ? t("interaction.proxy") : t(`tools.cards.${tool.key}.description`)}
                </span>
              </span>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
