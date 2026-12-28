import Link from "next/link";
import { useI18n } from "../_lib/i18n-provider";

export function CatalogFrame({ active, title, description, children }: { active: "tags" | "recipes"; title: string; description: string; children: React.ReactNode }) {
  const { t } = useI18n();
  const link = "focus-ring inline-flex min-h-11 items-center rounded-md px-4 py-2 font-bold";
  return <main className="min-h-screen bg-[var(--background)] px-4 py-7 text-[var(--foreground)]">
    <div className="mx-auto max-w-7xl">
      <header className="border-b border-[var(--line)] pb-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-bold text-[var(--accent)]">{t("globalCatalog.kicker")}</p>
            <h1 className="mt-1 break-words">{title}</h1>
            <p className="mt-2 max-w-3xl text-[var(--muted)]">{description}</p>
          </div>
          <nav aria-label={t("globalCatalog.kicker")} className="flex flex-wrap rounded-lg border border-[var(--line)] bg-[var(--panel)] p-1">
            {(["tags", "recipes"] as const).map(kind =>
              <Link key={kind} className={link + (active === kind ? " bg-[var(--accent)] text-[var(--on-accent)]" : "")}
                aria-current={active === kind ? "page" : undefined} href={kind === "tags" ? "/mods-tag" : "/recipe-types"}>
                {t(kind === "tags" ? "globalCatalog.tags.short" : "globalCatalog.recipeTypes.short")}
              </Link>)}
          </nav>
        </div>
      </header>
      {children}
    </div>
  </main>;
}

export function ErrorBox({ text }: { text: string }) { return <p role="alert" className="mt-4 rounded-lg border border-[var(--red)] bg-[color-mix(in_srgb,var(--red)_7%,transparent)] p-3 font-bold text-[var(--red)]">{text}</p>; }
export function Loading() { const { t } = useI18n(); return <div role="status" className="grid min-h-72 place-items-center font-bold text-[var(--muted)]">{t("common.loading")}</div>; }
