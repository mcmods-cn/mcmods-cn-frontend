import Link from "next/link";
import { useI18n } from "../_lib/i18n-provider";

export function CatalogFrame({ active, title, description, children }: { active: "tags" | "recipes"; title: string; description: string; children: React.ReactNode }) {
  const { t } = useI18n();
  return <main className="min-h-screen bg-[var(--background)] px-4 py-7 text-[var(--foreground)]"><div className="mx-auto max-w-[1600px]"><header className="border-b border-[var(--line)] pb-5"><div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-sm font-bold text-[var(--accent)]">{t("globalCatalog.kicker")}</p><h1 className="mt-1 text-3xl font-black">{title}</h1><p className="mt-2 max-w-3xl text-[var(--muted)]">{description}</p></div><nav className="flex flex-wrap rounded-lg border border-[var(--line)] bg-[var(--panel)] p-1"><Link className={`rounded-md px-4 py-2 font-bold ${active === "tags" ? "bg-[var(--accent)] text-[var(--on-accent)]" : ""}`} href="/mods-tag">{t("globalCatalog.tags.short")}</Link><Link className={`rounded-md px-4 py-2 font-bold ${active === "recipes" ? "bg-[var(--accent)] text-[var(--on-accent)]" : ""}`} href="/recipe-types">{t("globalCatalog.recipeTypes.short")}</Link></nav></div></header>{children}</div></main>;
}

export function errorText(reason: unknown) { return reason instanceof Error ? reason.message : String(reason); }
export function ErrorBox({ text }: { text: string }) { return <p role="alert" className="mt-4 rounded-lg border border-[var(--red)] bg-[color-mix(in_srgb,var(--red)_7%,transparent)] p-3 font-bold text-[var(--red)]">{text}</p>; }
export function Loading() { const { t } = useI18n(); return <div role="status" className="grid min-h-72 place-items-center font-bold text-[var(--muted)]">{t("common.loading")}</div>; }
