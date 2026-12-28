export function ProgressBar({ label, value, max = 100 }: { label: string; value?: number; max?: number }) {
  const measured = value !== undefined && Number.isFinite(value) && max > 0 ? Math.max(0, Math.min(max, value)) : undefined;
  return <div className="h-full" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={measured}>
    <div className={measured === undefined ? "ui-progress animate-pulse" : "ui-progress"}
      style={measured === undefined ? undefined : { transform: `scaleX(${measured / max})` }} />
  </div>;
}
