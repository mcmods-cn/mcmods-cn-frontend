import Image from "next/image";
import { useState, type ReactNode } from "react";
import { Icon } from "./ui/icon";
import { minecraftLocale } from "../_lib/mod-export-api";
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
    {visible && <Image unoptimized fill alt="" className="object-contain [image-rendering:pixelated]"
      sizes={`${width}px`} src={background} onError={() => setFailed(background)} />}
    {children(!visible || !baked)}
  </div>;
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
}: {
  chance?: { candidate: Record<string, unknown>; slot: Record<string, unknown>; locale: string };
  fallback: string;
  amountLabel?: string;
  name: string;
  presentation: RecipeSlotPresentation;
  resourceId: string;
  showVisual: boolean;
  src: string;
}) {
  const { height, width } = presentation.visualStyle;
  const [failed, setFailed] = useState<string[]>([]);
  const visual = showVisual ? src && !failed.includes(src) ? presentation.tank
      ? <span aria-label={name} className="block h-full w-full [image-rendering:pixelated]" role="img" style={{
        backgroundImage: `url(${JSON.stringify(src)})`,
        backgroundPosition: "left bottom",
        backgroundRepeat: "repeat",
        backgroundSize: `${Math.max(1, width)}px ${Math.max(1, width)}px`,
      }} />
      : <Image unoptimized onError={() => setFailed(previous => [...previous, src])} alt={name} className="h-full w-full object-contain [image-rendering:pixelated]" height={Math.max(1, Math.round(height))} width={Math.max(1, Math.round(width))} src={src} />
      : <span className="grid h-full w-full place-items-center text-[10px] font-black">{fallback === "?" ? <Icon name="cube" size={16} /> : fallback}</span>
      : null;
  const positionedVisual = <span className="pointer-events-none absolute block" style={presentation.visualStyle}>{visual}{showVisual && amountLabel ? <span className="pointer-events-none absolute bottom-0 right-0 z-20 rounded bg-black/75 px-0.5 text-[10px] font-black leading-none text-white">{amountLabel}</span> : null}</span>;
  const probability = chance && recipeCandidateChance(chance.candidate, chance.slot, minecraftLocale(chance.locale), chance.locale);
  if (!resourceId && !probability) return positionedVisual;
  return (
    <FloatingTooltip content={<>
      <strong className="block max-w-48 whitespace-normal [overflow-wrap:anywhere] text-sm font-bold leading-4">{name || resourceId}</strong>
      <code className="block max-w-48 whitespace-normal [overflow-wrap:anywhere] text-xs leading-4 text-white/90">{resourceId}</code>
      {probability && <span className="block whitespace-normal text-xs [overflow-wrap:anywhere]">{probability.title}</span>}
    </>}>
      {positionedVisual}
      {probability && <span className={`absolute ${presentation.style.top < 20 ? "top-0" : "bottom-full mb-0.5"} left-1/2 z-30 -translate-x-1/2 whitespace-nowrap rounded bg-[#242424] px-1 py-0.5 text-xs font-black leading-none text-white shadow`} title={probability.title}>{probability.label}</span>}
    </FloatingTooltip>
  );
}
