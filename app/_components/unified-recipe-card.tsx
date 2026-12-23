"use client";

import { useState } from "react";
import Link from "next/link";

import { mergeRecipeMaterials, type RecipeMaterial } from "../_lib/recipe-slot-amount.mts";
import { useI18n } from "../_lib/i18n-provider";

export function UnifiedRecipeCard({
  badge,
  materials,
  visual,
  note,
  recipeId,
  recipeType,
  recipeTypeHref,
  source,
  sourceHref,
  applicableVersions,
  technicalInfo,
  editAction,
}: {
  badge?: string;
  materials: RecipeMaterial[];
  visual: React.ReactNode;
  note?: string;
  recipeId: string;
  recipeType?: string;
  recipeTypeHref?: string;
  source?: string;
  sourceHref?: string;
  applicableVersions?: string[];
  technicalInfo: Record<string, string>;
  editAction?: React.ReactNode;
}) {
  const { t } = useI18n();
  const mergedMaterials = mergeRecipeMaterials(materials);
  return <article className="@container overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)]">
    <header className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
      <div className="min-w-0">{badge ? <span className="inline-block rounded bg-[var(--panel-subtle)] px-2 py-0.5 text-xs font-bold">{badge}</span> : null}</div>
      {editAction}
    </header>
    <details className="min-w-0 border-b border-[var(--line)] px-4 text-sm [overflow-wrap:anywhere]">
      <summary className="focus-ring cursor-pointer py-3 font-bold">{t("globalCatalog.technicalInfo")}</summary>
      <dl className="mb-3">{[[t("globalCatalog.recipeIdLabel"), recipeId], ...Object.entries(technicalInfo)].map(([key, value], index) => (
        <div key={index} className="grid gap-1 py-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
          <dt className="font-bold">{key}</dt><dd className="min-w-0"><code>{value || "-"}</code>{value && <CopyIdentifier key={value} value={value} />}</dd>
        </div>
      ))}</dl>
    </details>
    <div className="grid @min-[820px]:grid-cols-[minmax(170px,0.8fr)_minmax(400px,1.7fr)_minmax(150px,0.7fr)]">
      <aside className="min-w-0 border-b border-[var(--line)] p-4 @min-[820px]:border-b-0 @min-[820px]:border-r"><strong className="text-sm">{t("globalCatalog.materials")}</strong>{mergedMaterials.length ? <ul className="mt-3 grid max-h-56 gap-2 overflow-y-auto pr-1">{mergedMaterials.map((material, index) => <li className="min-w-0 text-sm" key={`${material.mergeKey || material.id}:${material.amount}:${index}`} title={material.id}><div className="flex items-start justify-between gap-2">
        {material.href ? <Link className="min-w-0 font-bold text-[var(--accent)] hover:underline [overflow-wrap:anywhere]" href={material.href}>{material.name}</Link> : <span className="min-w-0 font-bold [overflow-wrap:anywhere]">{material.name}</span>}
        {material.amount && <span className="shrink-0 font-bold">× {material.amount}</span>}
      </div><code className="block truncate text-[10px] text-[var(--muted)]">{material.id}</code></li>)}</ul> : <span className="mt-3 block text-sm text-[var(--muted)]">-</span>}</aside>
      <div className="min-w-0 overflow-auto bg-[#c6c6c6] p-4">{visual}</div>
      <aside className="min-w-0 border-t border-[var(--line)] p-4 @min-[820px]:border-l @min-[820px]:border-t-0"><strong className="text-sm">{t("globalCatalog.recipeNote")}</strong><p className="mt-2 max-h-56 overflow-y-auto [overflow-wrap:anywhere] whitespace-pre-wrap text-sm text-[var(--muted)]">{note || t("globalCatalog.noNote")}</p></aside>
    </div>
    <footer className="flex min-w-0 [overflow-wrap:anywhere] [&>span]:min-w-0 flex-wrap items-center gap-x-5 gap-y-2 border-t border-[var(--line)] px-4 py-3 text-xs">
      {recipeType ? <span><strong className="mr-2 text-[var(--muted)]">{t("globalCatalog.recipeTypeLabel")}</strong>{recipeTypeHref ? <Link className="font-mono font-bold text-[var(--accent)] hover:underline" href={recipeTypeHref}>{recipeType}</Link> : <code>{recipeType}</code>}<CopyIdentifier key={recipeType} value={recipeType} /></span> : null}
      {source ? <span><strong className="mr-2 text-[var(--muted)]">{t("globalCatalog.sourceLabel")}</strong>{sourceHref ? <Link className="font-mono font-bold text-[var(--accent)] hover:underline" href={sourceHref}>{source}</Link> : <code>{source}</code>}<CopyIdentifier key={source} value={source} /></span> : null}
      {applicableVersions?.length ? <span><strong className="mr-2 text-[var(--muted)]">{t("catalogEditor.applicableVersions")}</strong><span className="font-mono font-bold">{applicableVersions.join(" / ")}</span></span> : null}
    </footer>
  </article>;
}

export { recipeIngredientMergeKey } from "../_lib/recipe-identity.mts";

function CopyIdentifier({ value }: { value: string }) {
  const { t } = useI18n();
  const [result, setResult] = useState("");
  return <button type="button" className="focus-ring min-h-9 px-2 underline" onClick={async () => {
    try { await navigator.clipboard.writeText(value); setResult("interaction.copied"); }
    catch { setResult("interaction.copyManually"); }
  }}>{t(result || "interaction.copyId")}</button>;
}
