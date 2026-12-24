const fallbackTimezones = [
  "UTC",
  "Africa/Cairo",
  "Africa/Johannesburg",
  "America/Anchorage",
  "America/Argentina/Buenos_Aires",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Mexico_City",
  "America/New_York",
  "America/Sao_Paulo",
  "America/Toronto",
  "America/Vancouver",
  "Asia/Dubai",
  "Asia/Hong_Kong",
  "Asia/Jakarta",
  "Asia/Kolkata",
  "Asia/Seoul",
  "Asia/Shanghai",
  "Asia/Singapore",
  "Asia/Taipei",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Europe/Berlin",
  "Europe/London",
  "Europe/Madrid",
  "Europe/Moscow",
  "Europe/Paris",
  "Pacific/Auckland",
  "Pacific/Honolulu",
] as const;

type IntlWithSupportedValues = typeof Intl & {
  supportedValuesOf?: (key: "timeZone") => string[];
};

export function supportedTimezones(additional: readonly string[] = []) {
  const supportedValuesOf = (Intl as IntlWithSupportedValues).supportedValuesOf;
  let discovered: readonly string[] = fallbackTimezones;
  if (supportedValuesOf) {
    try {
      discovered = supportedValuesOf.call(Intl, "timeZone");
    } catch {
      discovered = fallbackTimezones;
    }
  }
  return [...new Set(["UTC", "Asia/Shanghai", ...discovered, ...additional].filter(Boolean))].sort();
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function timezoneFormatter(timeZone: string, locale: string, timeZoneName: "longGeneric" | "longOffset") {
  const key = JSON.stringify([locale, timeZone, timeZoneName]);
  const hit = formatters.get(key);
  if (hit) return hit;
  const formatter = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName });
  if (formatters.size >= 2048) formatters.delete(formatters.keys().next().value!);
  formatters.set(key, formatter);
  return formatter;
}

function timezoneOffsetLabel(timezone: string, locale: string, date = new Date()) {
  try {
    const part = timezoneFormatter(timezone, locale, "longOffset").formatToParts(date).find((item) => item.type === "timeZoneName")?.value;
    return (part || "UTC").replace(/^GMT/, "UTC");
  } catch {
    return "UTC";
  }
}

function timezoneDisplayName(timezone: string, locale: string, date = new Date()) {
  try {
    const part = timezoneFormatter(timezone, locale, "longGeneric").formatToParts(date).find((item) => item.type === "timeZoneName")?.value;
    if (part && part !== timezone) return part;
  } catch {
    // Invalid persisted values are still rendered as plain text until corrected.
  }
  return humanizeTimezone(timezone);
}

export function timezoneLabel(timezone: string, locale: string, date = new Date()) {
  const name = timezoneDisplayName(timezone, locale, date);
  return `${name} (${timezoneOffsetLabel(timezone, locale, date)})`;
}

export function timezoneOption(timezone: string, locale: string, date: Date) {
  const name = timezoneDisplayName(timezone, locale, date);
  const offset = timezoneOffsetLabel(timezone, locale, date);
  return {
    timezone,
    name,
    offset,
    searchText: `${timezone} ${humanizeTimezone(timezone)} ${name} ${offset}`.toLocaleLowerCase(),
  };
}

function humanizeTimezone(timezone: string) {
  return timezone.replaceAll("_", " ").replaceAll("/", " / ");
}
