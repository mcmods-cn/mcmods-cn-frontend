// The API counts Unicode code points after trimming, including for inactive tabs.
export function stickerNames(locales: readonly string[], names: Record<string, string>) {
  const translations: Record<string, string> = {};
  const errors = new Map<string, "missing" | "long">();
  for (const locale of locales) {
    const name = names[locale]?.trim() ?? "";
    if (!name) errors.set(locale, "missing");
    else if (Array.from(name).length > 80) errors.set(locale, "long");
    translations[locale] = name;
  }
  return { translations, errors, complete: locales.length - errors.size };
}

export type StickerDraft = {
  names: Record<string, string>;
  order: string;
  image?: File;
};

export function stickerSnapshot(locales: readonly string[], draft: StickerDraft) {
  const { translations, errors } = stickerNames(locales, draft.names);
  if (!locales.length || errors.size) return;
  const sortOrder = Number(draft.order);
  if (!draft.order.trim() || !Number.isInteger(sortOrder) || sortOrder < -2147483648 || sortOrder > 2147483647) return;
  return { sortOrder, translations };
}
