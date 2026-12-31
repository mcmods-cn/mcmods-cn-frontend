"use client";

import { IconButton } from "./ui/icon-button";
import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";

import { mergeRecipeMaterials, type RecipeMaterial } from "../_lib/recipe-slot-amount.mts";
import { useI18n } from "../_lib/i18n-provider";

export function UnifiedRecipeCard({
  badge,
  materials,
  visual,
  canvas,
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
  canvas?: { width: number; height: number };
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
      <aside className="min-w-0 border-b border-[var(--line)] p-4 @min-[820px]:border-b-0 @min-[820px]:border-r"><strong className="text-sm">{t("globalCatalog.materials")}</strong>{mergedMaterials.length ? <ul className="focus-scroll mt-3 grid max-h-56 gap-2 overflow-y-auto">{mergedMaterials.map((material, index) => <li className="min-w-0 text-sm" key={`${material.mergeKey || material.id}:${material.amount}:${index}`} title={material.id}>{material.alternatives ? <>
        <strong>{material.tag ? t("interaction.tagChoice", { tag: material.tag }) : t("interaction.alternatives")}</strong>
        <ul className="grid gap-2 border-l-2 border-[var(--accent)] pl-2">{material.alternatives.map((option, i) => <li key={i}><MaterialRow material={option} /></li>)}</ul>
      </> : <MaterialRow material={material} />}</li>)}</ul> : <span className="mt-3 block text-sm text-[var(--muted)]">-</span>}</aside>
      <div className="min-w-0 bg-[#c6c6c6] p-4">{canvas ? <RecipeCanvas {...canvas}>{visual}</RecipeCanvas> : visual}</div>
      <aside className="min-w-0 border-t border-[var(--line)] p-4 @min-[820px]:border-l @min-[820px]:border-t-0"><strong className="text-sm">{t("globalCatalog.recipeNote")}</strong><p className="mt-2 max-h-56 overflow-y-auto [overflow-wrap:anywhere] whitespace-pre-wrap text-sm text-[var(--muted)]">{note || t("globalCatalog.noNote")}</p></aside>
    </div>
    <footer className="flex min-w-0 [overflow-wrap:anywhere] [&>span]:min-w-0 flex-wrap items-center gap-x-5 gap-y-2 border-t border-[var(--line)] px-4 py-3 text-xs">
      {recipeType ? <span><strong className="mr-2 text-[var(--muted)]">{t("globalCatalog.recipeTypeLabel")}</strong>{recipeTypeHref ? <Link prefetch={false} className="font-mono font-bold text-[var(--accent)] hover:underline" href={recipeTypeHref}>{recipeType}</Link> : <code>{recipeType}</code>}<CopyIdentifier key={recipeType} value={recipeType} /></span> : null}
      {source ? <span><strong className="mr-2 text-[var(--muted)]">{t("globalCatalog.sourceLabel")}</strong>{sourceHref ? <Link prefetch={false} className="font-mono font-bold text-[var(--accent)] hover:underline" href={sourceHref}>{source}</Link> : <code>{source}</code>}<CopyIdentifier key={source} value={source} /></span> : null}
      {applicableVersions?.length ? <span><strong className="mr-2 text-[var(--muted)]">{t("catalogEditor.applicableVersions")}</strong><span className="font-mono font-bold">{applicableVersions.join(" / ")}</span></span> : null}
    </footer>
  </article>;
}

export { recipeIngredientMergeKey } from "../_lib/recipe-identity.mts";

function MaterialRow({ material }: { material: RecipeMaterial }) {
  return <div className="min-w-0 [overflow-wrap:anywhere]">
    <div className="flex flex-wrap justify-between gap-2">
      {material.href ? <Link prefetch={false} className="focus-ring min-w-0 font-bold text-[var(--accent)] hover:underline" href={material.href}>{material.name}</Link> : <strong>{material.name}</strong>}
      {material.amount && <span className="font-bold">× {material.amount}</span>}
    </div>
    <code className="block text-xs text-[var(--muted)]">{material.id}</code>
  </div>;
}

function RecipeCanvas({ width, height, children }: { width: number; height: number; children: React.ReactNode }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(width);
  const [zoom, setZoom] = useState(false);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  const scale = zoom ? 1 : Math.min(1, available / Math.max(1, width));
  return <>
    <div ref={host} className="overflow-auto" data-recipe-canvas="">
      <div className="mx-auto overflow-clip" style={{ width: width * scale, height: height * scale }}>
        <div className="origin-top-left" style={{ width, height, transform: `scale(${scale})` }}>{children}</div>
      </div>
    </div>
    {available < width && <IconButton className="mt-2 bg-[var(--panel)]" icon={zoom ? "zoomOut" : "zoomIn"}
      label={t(zoom ? "interaction.fitRecipe" : "interaction.zoomRecipe")} pressed={zoom} onClick={() => setZoom(value => !value)} />}
  </>;
}

function CopyIdentifier({ value }: { value: string }) {
  const { t } = useI18n();
  const [result, setResult] = useState("");
  return <><IconButton icon="copy" label={t("interaction.copyId")} tooltip={`${t("interaction.copyId")} · ${value}`} onClick={async () => {
    try { await navigator.clipboard.writeText(value); setResult("interaction.copied"); }
    catch { setResult("interaction.copyManually"); }
  }} />{result && <span role="status">{t(result)}</span>}</>;
}
