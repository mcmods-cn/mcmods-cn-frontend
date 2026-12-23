import { catalogRegistryForKind, namespaceFromIdentifier, normalizeCatalogResourceKind } from "./catalog-resource-identifiers.ts";
import type { CatalogResourceRef } from "./editor-types";

export function unresolvedPublicID(kind: string, identifier: string, registry: string) {
  return `unresolved:${kind.toLowerCase()}:${registry.toLowerCase()}:${identifier.toLowerCase()}`;
}

export function needsResourceHydration(resource: CatalogResourceRef) {
  return resource.unresolved || (!resource.resolvedName && Object.values(resource.names).every((name) => !name.trim()));
}

export function resolveSelectedResources(current: Map<string, CatalogResourceRef>, candidates: readonly CatalogResourceRef[]) {
  const index = new Map<string, CatalogResourceRef | null>();
  const keys = (item: CatalogResourceRef) => {
    const id = (item.rawIdentifier || item.id).trim().toLowerCase();
    const kind = normalizeCatalogResourceKind(item.kind);
    return [`id:${item.publicId.toLowerCase()}`, id && JSON.stringify([kind, identityRegistry(item), id]),
      id && JSON.stringify([item.registry.toLowerCase(), id])];
  };
  for (const item of candidates) {
    const aliases = keys(item);
    if (item.requestedPublicId) aliases.push("id:" + item.requestedPublicId.toLowerCase());
    for (const key of aliases) {
      if (!key) continue;
      const previous = index.get(key);
      if (previous === undefined) index.set(key, item);
      else if (previous?.publicId !== item.publicId) index.set(key, null);
    }
  }
  const next = new Map<string, CatalogResourceRef>();
  let changed = false;
  for (const [key, item] of current) {
    const [id, canonical, generic] = keys(item);
    const match = needsResourceHydration(item) && (index.has(id) ? index.get(id)
      : index.get(!item.kind || item.kind === "resource" ? generic : canonical));
    if (!match) { next.set(key, item); continue; }
    const hydrated = { ...match };
    delete hydrated.requestedPublicId;
    if (!next.has(match.publicId)) next.set(match.publicId, hydrated);
    changed = true;
  }
  return changed ? next : current;
}

export function sameResourceIdentity(a: CatalogResourceRef, b: CatalogResourceRef) {
  return normalizeCatalogResourceKind(a.kind) === normalizeCatalogResourceKind(b.kind)
    && identityRegistry(a) === identityRegistry(b)
    && a.id.trim().toLowerCase() === b.id.trim().toLowerCase();
}

function identityRegistry(resource: CatalogResourceRef) {
  const kind = normalizeCatalogResourceKind(resource.kind);
  const registry = resource.registry.trim().toLowerCase();
  if (kind === "tag") return registry;
  const namespace = namespaceFromIdentifier(resource.id.trim()).toLowerCase();
  const family = catalogRegistryForKind(kind);
  // A restored editor draft can still have the canonical namespace in its
  // registry field. New resource presentations use the registry family.
  // Normalize only those two representations of a fully qualified resource.
  // Tags, unknown families and other explicit registries remain distinct.
  return namespace && family && (registry === family || registry === namespace) ? namespace : registry;
}
