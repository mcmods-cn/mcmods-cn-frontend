type Fields = Record<string, unknown>;
export type Difference = {
  id: string;
  label: string;
  local: unknown;
  published: unknown;
  preferPublished: boolean;
  conflict: boolean;
};
const record = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);
const equal = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
function languages(value: unknown) {
  if (!Array.isArray(value) || !value.every((item) => record(item) && typeof item.locale === "string")) return;
  const entries = Object.fromEntries(value.map((item) => [item.locale, item]));
  return Object.keys(entries).length === value.length ? entries : undefined;
}

// Locale arrays use stable language identity. Ordered lists and file pairs are indivisible.
export function compareDraft<T extends object>(local: T, published: T, original?: T) {
  const differences: Difference[] = [];
  type Resolve = (usePublished: Set<string>) => unknown;
  function walk(a: unknown, b: unknown, base: unknown, path: string[]): Resolve {
    if (equal(a, b)) return () => a;
    const key = path.at(-1);
    if (key === "localizations" || key === "versions") {
      const left = languages(a),
        right = languages(b);
      if (left && right) {
        const resolve = walk(left, right, languages(base), path);
        return (choice) => Object.values(resolve(choice) as Fields);
      }
    }
    if (record(a) && record(b) && key !== "icons" && key !== "iconPair") {
      const entries = [...new Set([...Object.keys(a), ...Object.keys(b)])].map(
        (name) =>
          [
            name,
            walk(
              Object.hasOwn(a, name) ? a[name] : undefined,
              Object.hasOwn(b, name) ? b[name] : undefined,
              record(base) && Object.hasOwn(base, name) ? base[name] : undefined,
              [...path, name],
            ),
          ] as const,
      );
      return (choice) =>
        Object.fromEntries(entries.map(([name, fn]) => [name, fn(choice)]).filter(([, v]) => v !== undefined));
    }
    const id = JSON.stringify(path);
    differences.push({
      id,
      label: path.join(" › "),
      local: a,
      published: b,
      preferPublished: !!original && equal(a, base),
      conflict: !original || (!equal(a, base) && !equal(b, base)),
    });
    return (choice) => (choice.has(id) ? b : a);
  }
  const resolve = walk(local, published, original, []);
  return { differences, merge: (choice: Set<string>) => resolve(choice) as T };
}
export function mergeImported<T extends object>(current: T, empty: T, imported: T) {
  const { differences, merge } = compareDraft(current, { ...empty, ...imported }, empty);
  return merge(new Set(differences.filter((d) => d.preferPublished).map((d) => d.id)));
}
