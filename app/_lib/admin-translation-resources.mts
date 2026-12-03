import { loadLocaleDictionary, type Messages } from "./locale-dictionaries.mts";
import { uiLocaleCodes } from "./ui-locale.mts";

function flattenKeys(messages: Messages, prefix = ""): string[] {
  return Object.entries(messages).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [path] : flattenKeys(value, path);
  });
}

let keys: Promise<string[]> | undefined;
export function loadTranslationKeys() {
  return keys ??= loadLocaleDictionary("en-US").then(dictionary => flattenKeys(dictionary.default)).catch(error => {
    keys = undefined;
    throw error;
  });
}

// Attribute templates seed editable defaults for every language in a single draft.
function loadAttributeDefaults() {
  return Promise.all(uiLocaleCodes.map(async locale => [locale, (await loadLocaleDictionary(locale)).default] as const)).then(entries => new Map(entries));
}

let defaults: ReturnType<typeof loadAttributeDefaults> | undefined;
export function loadAttributeDictionaries() {
  return defaults ??= loadAttributeDefaults().catch(error => {
    defaults = undefined;
    throw error;
  });
}
