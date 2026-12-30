import { useSearchParams } from "next/navigation";
import { useI18n } from "../_lib/i18n-provider";
import { updateLocation } from "../_lib/page-location.mts";
import { optionValue, type LevelOption } from "../_lib/level-roadmap.mts";
import { Icon } from "./ui/icon";

const rangeSize = 10;

export function LevelRoadmap({ levels, value, onSelect }: {
  levels: LevelOption[];
  value: string;
  onSelect: (value: string) => void;
}) {
  const { t, locale } = useI18n();
  const params = useSearchParams();
  const requested = Number(params.get("levels"));
  const count = Math.ceil(levels.length / rangeSize);
  const selectedIndex = levels.findIndex(level => optionValue(level) === value);
  const range = Number.isInteger(requested) && requested > 0 && requested <= count
    ? requested - 1 : Math.floor(Math.max(0, selectedIndex) / rangeSize);
  const start = range * rangeSize;
  const end = Math.min(start + rangeSize, levels.length);
  function rangeTitle(index: number) {
    const first = levels[index * rangeSize].level;
    const last = levels[Math.min((index + 1) * rangeSize, levels.length) - 1].level;
    return first === last ? `Lv.${first}` : `Lv.${first}–${last}`;
  }

  return <section aria-labelledby="level-roadmap" className="surface mb-4 min-w-0 p-4 sm:p-5">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-lg" id="level-roadmap">{t("permissions.compare.roadmap")}</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("permissions.compare.chooseLevel")}</p>
      </div>
      {count > 1 && count <= 5 && <div className="flex flex-wrap gap-1 rounded-lg bg-[var(--panel-subtle)] p-1 tabular-nums"
        role="group" aria-label={t("permissions.compare.levelRange")}>
        {Array.from({ length: count }, (_, i) => (
          <button key={i} type="button" aria-pressed={range === i}
            onClick={() => updateLocation({ levels: String(i + 1) })}
            className="min-h-9 rounded-md px-3 text-sm font-semibold text-[var(--muted)] hover:text-[var(--foreground)] aria-pressed:bg-[var(--panel)] aria-pressed:text-[var(--accent)] aria-pressed:underline aria-pressed:underline-offset-4">
            {rangeTitle(i)}
          </button>
        ))}
      </div>}
      {count > 5 && <select className="field w-auto" aria-label={t("permissions.compare.levelRange")}
        value={range} onChange={event => updateLocation({ levels: String(Number(event.target.value) + 1) })}>
        {Array.from({ length: count }, (_, i) => <option key={i} value={i}>{rangeTitle(i)}</option>)}
      </select>}
    </div>
    <ol start={start + 1} className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 lg:gap-3">
      {levels.slice(start, end).map(option => {
        const selected = optionValue(option) === value;
        return <li key={option.code} className="min-w-0">
          <button type="button" aria-pressed={selected} onClick={() => onSelect(optionValue(option))}
            className="h-full w-full rounded-lg border border-[var(--line)] p-3 text-left text-sm wrap-anywhere tabular-nums hover:border-[var(--control-line)] aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent-soft)]">
            <span className="flex items-center justify-between gap-1 text-[var(--accent)]">
              <span className="font-mono text-xs font-bold">Lv.{option.level}</span>
              {selected && <Icon name="check" size={16} />}
            </span>
            <span className="mt-1 block font-semibold">{option.translations?.[locale]?.name?.trim() || option.name || option.code}</span>
            <span className="mt-1 block text-xs text-[var(--muted)]">{option.experienceThreshold.toLocaleString(locale)} XP</span>
          </button>
        </li>;
      })}
    </ol>
  </section>;
}
