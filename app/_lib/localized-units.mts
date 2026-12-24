function unit(locale: string, amount: number, unit: string) {
  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "long" }).format(amount);
}

export function retentionLabel(locale: string, days: number) {
  return days >= 365 && days % 365 === 0 ? unit(locale, days / 365, "year") : unit(locale, days, "day");
}

export function selectedFileKey(locale: string, count: number) {
  switch (new Intl.PluralRules(locale).select(count)) {
    case "one": return "logShare.tool.oneFile";
    case "few": return "logShare.tool.fewFiles";
    case "many": return "logShare.tool.manyFiles";
    default: return "logShare.tool.selectedFiles";
  }
}

export function durationLabel(locale: string, seconds: number) {
  const parts: string[] = [];
  for (const [name, size] of [["day", 86400], ["hour", 3600], ["minute", 60], ["second", 1]] as const) {
    const amount = Math.floor(seconds / size);
    if (amount) parts.push(unit(locale, amount, name));
    seconds %= size;
  }
  return new Intl.ListFormat(locale, { type: "unit" }).format(parts);
}

export function calendarDate(value: string, locale: string) {
  const date = new Date(value.slice(0, 10) + "T00:00:00Z");
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(locale, { timeZone: "UTC" });
}
