"use client";

import Image from "next/image";
import { Icon } from "./ui/icon";
import { useMemo, useState } from "react";
import { useRotatingValue } from "./rotating-resource";

export function SectionResourceIcon({ compact, sources }: { compact: boolean; sources: string[] }) {
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const availableSources = useMemo(() => sources.filter((source) => !failedSources.includes(source)), [failedSources, sources]);
  const { value: src, ref } = useRotatingValue(availableSources, 1000);
  const className = compact ? "h-8 w-8 text-[10px]" : "h-14 w-14 text-sm";
  if (!src) {
    return <span className={`${className} grid shrink-0 place-items-center rounded bg-[var(--panel-subtle)] font-black text-[var(--muted)]`} aria-hidden="true"><Icon name="cube" /></span>;
  }
  const size = compact ? 32 : 56;
  return <Image ref={ref}
    unoptimized
    alt=""
    className={`${className} shrink-0 object-contain [image-rendering:pixelated]`}
    height={size}
    onError={() => setFailedSources((current) => current.includes(src) ? current : [...current, src])}
    src={src}
    width={size}
  />;
}

type NumericIconProps = { kind: "health" | "armor"; size: 16 | 18 } & (
  | { display: "preview"; value: string | number }
  | { display: "published"; value: number }
);

export function NumericResourceIcons({ kind, value: input, size }: NumericIconProps) {
  if (typeof input === "string" && !input.trim()) return null;
  const value = Number(input);
  if (!Number.isFinite(value)) return null;
  if (!Number.isInteger(value) || value <= 0) return <span>{value}</span>;
  const fullCount = Math.floor(value / 2);
  const hasHalf = value % 2 === 1;
  const source = (variant: "full" | "half") => `/mc-icons/icon-${kind}-${variant}.svg`;
  if (fullCount > 10) return <span className="inline-flex items-center gap-1" title={String(value)}><Image unoptimized alt="" height={size} src={source("full")} width={size} /><span>× {value / 2}</span></span>;
  return <span className="inline-flex flex-wrap gap-0.5" title={String(value)}>{Array.from({ length: fullCount }, (_, index) => <Image unoptimized alt="" height={size} key={index} src={source("full")} width={size} />)}{hasHalf ? <Image unoptimized alt="" height={size} src={source("half")} width={size} /> : null}<span className="sr-only">{value}</span></span>;
}
