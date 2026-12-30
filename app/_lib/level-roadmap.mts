export type ComparisonOption = {
  kind: "me" | "role";
  code: string;
  name: string;
  translations?: Record<string, { name?: string; description?: string }>;
  level?: number;
  experienceThreshold?: number;
};

export type LevelOption = ComparisonOption & { kind: "role"; level: number; experienceThreshold: number };

export function isLevel(option: ComparisonOption): option is LevelOption {
  return option.kind === "role" && Number.isSafeInteger(option.level) && option.level! > 0 &&
    Number.isSafeInteger(option.experienceThreshold) && option.experienceThreshold! >= 0;
}

export function orderOptions(items: ComparisonOption[]) {
  const levels = items.filter(isLevel).sort((a, b) => a.level - b.level);
  const others = items.filter(option => !isLevel(option));
  return { levels, options: [...others, ...levels] };
}

export function roleName(option: ComparisonOption, locale: string, resolvedName?: string) {
  const name = option.translations?.[locale]?.name?.trim() || resolvedName?.trim() || option.name.trim() || option.code;
  // The seeded labels include their position. Custom tracks can supply a bare name.
  const prefix = `Lv.${option.level} · `;
  return isLevel(option) && name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

export function optionName(option: ComparisonOption, locale: string, resolvedName?: string) {
  const name = roleName(option, locale, resolvedName);
  return isLevel(option) ? `Lv.${option.level} · ${name}` : name;
}

export function optionValue(option: ComparisonOption) {
  return `${option.kind}:${option.code}`;
}
