import type { ModContentEntryType } from "./mod-content-api";

type Definition = Record<string, unknown>;

// Field codes are document keys. Import paths are aliases, never patch paths.
// Preserve extension data (e.g. loot pools) outside the template's fields.
export function projectDefinition(data: Definition, entry: ModContentEntryType | undefined, mode: "display" | "write") {
  let result = data;
  for (const group of entry?.groups ?? []) {
    for (const field of group.fields) {
      if (field.enabled !== false && (mode === "display" || field.editable !== false)) continue;
      if (!Object.hasOwn(data, field.code)) continue;
      if (result === data) result = { ...data };
      delete result[field.code];
    }
  }
  return result;
}

export function visibleEntryGroups(entry: ModContentEntryType) {
  return entry.groups.map(group => ({ ...group, fields: group.fields.filter(field => field.enabled !== false) }))
    .filter(group => group.fields.length > 0);
}

export function setDefinitionValue(source: Definition, path: readonly string[], value: unknown): Definition {
  const [key, ...rest] = path;
  if (!key) return source;
  const child = Object.hasOwn(source, key) ? source[key] : undefined;
  const next = rest.length ? setDefinitionValue(isRecord(child) ? child : {}, rest, value) : value;
  if (child === next) return source;
  if (next === undefined) {
    const result = { ...source };
    delete result[key];
    return result;
  }
  return { ...source, [key]: next };
}

export function mergeDefinitions(base: Definition, patch: Definition) {
  if (!Object.keys(patch).length) return base;
  const result = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete result[key];
      continue;
    }
    const current = Object.hasOwn(base, key) ? base[key] : undefined;
    Object.defineProperty(result, key, {
      value: isRecord(value) ? mergeDefinitions(isRecord(current) ? current : {}, value) : value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return result;
}

// Only the changed top-level subtree needs a fresh patch. Unchanged descendants retain identity.
export function updateDefinitionPatch(
  base: Definition,
  patch: Definition,
  before: Definition,
  after: Definition,
  changedKey?: string,
) {
  const result = { ...patch };
  for (const key of changedKey ? [changedKey] : new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (Object.is(own(before, key), own(after, key))) continue;
    const change = definitionDifference(own(base, key), own(after, key));
    if (change === unchangedDefinition) delete result[key];
    else
      Object.defineProperty(result, key, {
        value: change === undefined ? null : change,
        enumerable: true,
        writable: true,
        configurable: true,
      });
  }
  return result;
}

function own(record: Definition, key: string) {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

export type DefinitionState = { base: Definition; patch: Definition; effective: Definition };
export function initialDefinition(base: Definition, effective = base): DefinitionState {
  const patch = definitionOverrides(base, effective);
  return { base, patch, effective: mergeDefinitions(base, patch) };
}

export function changeDefinition(state: DefinitionState, next: Definition, key?: string): DefinitionState {
  const { base, effective } = state;
  if (effective === next) return state;
  const patch = updateDefinitionPatch(base, state.patch, effective, next, key);
  if (!key) return { base, patch, effective: mergeDefinitions(base, patch) };
  // Only parse a changed JSON branch. Unrelated overrides keep reference identity.
  const value = own(patch, key);
  const original = own(base, key);
  const result =
    value === undefined
      ? original
      : value === null
        ? undefined
        : isRecord(value)
          ? mergeDefinitions(isRecord(original) ? original : {}, value)
          : value;
  const normalized = Object.is(own(next, key), result) ? next : setDefinitionValue(next, [key], result);
  return { base, patch, effective: normalized };
}

export function definitionOverrides(base: Record<string, unknown>, effective: Record<string, unknown>) {
  const difference = definitionDifference(base, effective);
  return isRecord(difference) ? difference : {};
}

const unchangedDefinition = Symbol("unchanged-definition");

function definitionDifference(base: unknown, effective: unknown): unknown | typeof unchangedDefinition {
  if (base === effective) return unchangedDefinition;
  if (isRecord(base) && isRecord(effective)) {
    const result: Record<string, unknown> = Object.create(null);
    for (const key of new Set([...Object.keys(base), ...Object.keys(effective)])) {
      if (!Object.hasOwn(effective, key)) {
        result[key] = null;
        continue;
      }
      const difference = definitionDifference(own(base, key), effective[key]);
      if (difference !== unchangedDefinition) result[key] = difference;
    }
    return Object.keys(result).length ? result : unchangedDefinition;
  }
  return definitionsEqual(base, effective) ? unchangedDefinition : effective;
}

function definitionsEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => definitionsEqual(value, right[index]));
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every((key) => Object.hasOwn(right, key) && definitionsEqual(left[key], right[key]))
    );
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
