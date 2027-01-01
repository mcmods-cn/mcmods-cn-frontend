import Image from "next/image";
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { apiRecord, apiStringRecord, apiText } from "../_lib/api-normalizers.ts";
import { contentPath, resourcePath } from "../_lib/navigation";
import { localizedCatalogResourceName } from "../_lib/content-language";
import { catalogDirectAssetURL } from "../_lib/global-catalog-api";
import { recipeSlotAmountLabel } from "../_lib/recipe-slot-amount.mts";
import { recipeSlotPresentation } from "../_lib/recipe-slot-geometry.mts";
import { recipeDisplaySource } from "../_lib/recipe-identity.mts";
import { useI18n } from "../_lib/i18n-provider";
import { useRotatingValue } from "./rotating-resource";
import { Icon } from "./ui/icon";
import { minecraftLocale, modExportAssetURL } from "../_lib/mod-export-api";
import { recipeCandidateChance } from "../_lib/recipe-slot-chance.mts";
import { FloatingTooltip } from "./floating-tooltip";

export { recipeSlotAmountLabel } from "../_lib/recipe-slot-amount.mts";
export { recipeSlotPresentation } from "../_lib/recipe-slot-geometry.mts";
import type { RecipeSlotPresentation } from "../_lib/recipe-slot-geometry.mts";

export function RecipeLayout({ background, width, height, baked, children }: {
  background: string; width: number; height: number; baked: boolean;
  children: (showVisual: boolean) => ReactNode;
}) {
  const [failed, setFailed] = useState("");
  const visible = background && background !== failed;
  return <div className="relative mx-auto" style={{ width, height }}>
    {visible && <Image unoptimized fill alt="" className="object-fill [image-rendering:pixelated]"
      sizes={`${width}px`} src={background} onError={() => setFailed(background)} />}
    {children(!visible || !baked)}
  </div>;
}

type Row = Record<string, unknown>;

function first(...values: unknown[]) {
  return values.map(apiText).find(value => value.trim()) || "";
}

// The list, hit area and tooltip share a kind-specific resource identity.
export function recipeIngredient(slot: Row, candidate: Row, locale: string, t: ReturnType<typeof useI18n>["t"]) {
  const item = recipeDisplaySource(slot, candidate);
  const id = first(candidate.id, candidate.rawResourceId, candidate.rawIdentifier, candidate.item, candidate.resource_location, candidate.unique_id);
  const tag = first(slot.tag, candidate.tag).replace(/^#/, "");
  const tagId = first(slot.tagPublicId, slot.tagEntityId);
  const raw = id || (tag && "#" + tag) || "?";
  const names = apiStringRecord(item.names);
  const exact = names[locale] || names[minecraftLocale(locale)];
  const baseName = [exact, item.displayName, item.display_name, item.resolvedName, item.name,
    localizedCatalogResourceName({ id: "", names }, locale)].map(apiText).find(value => value.trim() && value !== raw) || raw;
  const name = item === candidate ? baseName : t("globalCatalog.flowingFluid", { name: baseName });
  const site = first(item.modSiteId, item.sourceModSiteId, item.mod_site_id);
  const version = first(item.versionPublicId, item.sourceVersionPublicId, item.version_public_id);
  const resource = first(item.resourcePublicId, item.publicId, item.resource_public_id);
  const path = resourcePath(item.detailUrl || item.detail_url) || (site && version && resource
    ? resourcePath(`/mods/${encodeURIComponent(site)}/resources/${encodeURIComponent(resource)}?version=${encodeURIComponent(version)}`)
    : "");
  const tank = recipeSlotPresentation(slot, item, 1).tank;
  const legacy = !tank && !path ? contentPath(item.detailUrl) : "";
  const target = item.unresolved === true ? "" : path || (/^\/mods\/[^/?#]+$/.test(legacy) ? legacy : "");
  const tagPath = tag && tagId ? `/mods-tag?publicId=${encodeURIComponent(tagId)}` : "";
  const href = (tank ? target || tagPath : tagPath || target) || undefined;
  return { id: raw, name, href, tag, tooltip: tag && id ? `${id} · #${tag}` : raw, source: item };
}

export function RecipeSlot({ choice, slot, scale, locale, showVisual, revisionId }: {
  choice?: number; slot: Row; scale: number; locale: string; showVisual: boolean; revisionId?: string;
}) {
  const { t } = useI18n();
  const alternatives = Array.isArray(slot.alternatives) && slot.alternatives.length ? slot.alternatives : [slot];
  const { value, ref } = useRotatingValue(choice === undefined ? alternatives : [alternatives[choice]]);
  const item = apiRecord(value);
  if (!Object.keys(item).length || slot.coordinates_available === false || slot.ingredient_present === false) return null;
  const { name, href, tag, tooltip, source } = recipeIngredient(slot, item, locale, t);
  const presentation = recipeSlotPresentation(slot, item, scale);
  const revision = first(source.sourceRevisionId, source.source_revision_id, source.revisionId, revisionId);
  const direct = first(source.iconUrl, source.icon_url);
  const paths = [first(source.iconPath, source.icon_path), first(source.previewPath, source.preview_path), first(source.texturePath, source.texture_path)];
  const sources = [direct && catalogDirectAssetURL(direct), ...paths.map(path =>
    path.startsWith("/api/") ? catalogDirectAssetURL(path) : path && revision ? modExportAssetURL(revision, path) : ""
  )].filter(Boolean);
  const content = <RecipeResourceVisual chance={{ candidate: item, slot, locale }}
    amountLabel={recipeSlotAmountLabel(item)} fallback={tag ? "#" : "?"} name={name}
    presentation={presentation} resourceId={tooltip} showVisual={showVisual} src={sources[0]} alternatives={sources} />;
  const label = `${name} (${tooltip})`;
  const slotClass = "group focus-ring absolute z-10 hover:z-40 focus-visible:z-40";
  if (href && slot.clickable !== false) return <Link prefetch={false} ref={ref} aria-label={label}
    className={slotClass} href={href} style={presentation.style}
    target={!presentation.tank && !tag ? "_blank" : undefined} rel="noopener noreferrer">{content}</Link>;
  return <span ref={ref} aria-label={label} className={slotClass} style={presentation.style} tabIndex={0}>{content}</span>;
}

export function RecipeResourceVisual({
  chance,
  fallback,
  amountLabel,
  name,
  presentation,
  resourceId,
  showVisual,
  src,
  alternatives = [],
}: {
  chance?: { candidate: Record<string, unknown>; slot: Record<string, unknown>; locale: string };
  fallback: string;
  amountLabel?: string;
  name: string;
  presentation: RecipeSlotPresentation;
  resourceId: string;
  showVisual: boolean;
  src: string;
  alternatives?: string[];
}) {
  const { height, width } = presentation.visualStyle;
  const [failed, setFailed] = useState<string[]>([]);
  const image = [src, ...alternatives].find(url => url && !failed.includes(url));
  const tank = presentation.tank;
  const [strip, setStrip] = useState("");
  useEffect(() => {
    if (!tank || !image || !showVisual) return;
    const probe = new window.Image();
    probe.onerror = () => setFailed(previous => [...previous, image]);
    probe.onload = () => {
      if (probe.naturalHeight > probe.naturalWidth && probe.naturalHeight % probe.naturalWidth === 0)
        setStrip(image);
    };
    probe.src = image;
    return () => { probe.onload = probe.onerror = null; };
  }, [image, showVisual, tank]);
  const tile = Math.max(1, Math.min(width, height, 32));
  const visual = !showVisual ? null : image ? tank
    ? <span aria-label={name} className="block size-full overflow-hidden [image-rendering:pixelated]" role="img"
        style={{ backgroundImage: `url(${JSON.stringify(image)})`, backgroundPosition: "left bottom",
          backgroundRepeat: "repeat", backgroundSize: `${tile}px ${tile}px` }}>
        {strip === image && Array.from({ length: Math.min(256, Math.ceil(height / tile)) }, (_, index) =>
          <span key={index} className="block w-full" style={{ height: tile, backgroundImage: "inherit",
            backgroundSize: `${tile}px auto`, backgroundRepeat: "repeat-x" }} />)}
      </span>
    : <Image unoptimized onError={() => setFailed(previous => [...previous, image])} alt={name}
        className="size-full object-contain [image-rendering:pixelated]" height={Math.max(1, Math.round(height))}
        width={Math.max(1, Math.round(width))} src={image} />
    : <span className="grid size-full place-items-center overflow-hidden text-[10px] font-bold text-[#242424]">
        {tank ? <Icon name="droplets" className="max-w-full" size={16} /> : fallback === "?" ? <Icon name="cube" size={16} /> : fallback}
      </span>;
  const positionedVisual = <span className="pointer-events-none absolute block" style={presentation.visualStyle}>
    {visual}
    {showVisual && amountLabel && <span className="pointer-events-none absolute bottom-0 right-0 z-20 whitespace-nowrap rounded bg-black/75 px-0.5 text-[10px] font-bold leading-none text-white">
      {amountLabel}
    </span>}
  </span>;
  const probability = chance && recipeCandidateChance(chance.candidate, chance.slot, minecraftLocale(chance.locale), chance.locale);
  if (!resourceId && !probability) return positionedVisual;
  return (
    <FloatingTooltip directTouch={tank} content={<>
      <strong className="block max-w-48 whitespace-normal [overflow-wrap:anywhere] text-sm font-bold leading-4">{name || resourceId}</strong>
      <code className="block max-w-48 whitespace-normal [overflow-wrap:anywhere] text-xs leading-4 text-white/90">{resourceId}</code>
      {tank && amountLabel && <span className="block text-xs tabular-nums">× {amountLabel}</span>}
      {probability && <span className="block whitespace-normal text-xs [overflow-wrap:anywhere]">{probability.title}</span>}
    </>}>
      {positionedVisual}
      {probability && <span className={`absolute ${presentation.style.top < 20 ? "top-0" : "bottom-full mb-0.5"} left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded bg-[#242424] px-1 py-0.5 text-xs font-black leading-none text-white shadow`} title={probability.title}>{probability.label}</span>}
    </FloatingTooltip>
  );
}
