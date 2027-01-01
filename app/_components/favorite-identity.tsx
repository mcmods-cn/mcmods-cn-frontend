import Image from "next/image";
import { useState } from "react";
import { apiImageURL } from "../_lib/api-image-url.mts";
import type { FavoriteCollectionItem } from "../_lib/favorite-api";
import { CatalogResourceIconValue } from "./catalog-resource-icon";
import { Icon } from "./ui/icon";

export function favoriteName({ metadata, entityPublicId }: FavoriteCollectionItem) {
  return metadata.primaryName || metadata.title || metadata.secondaryName || metadata.slug || entityPublicId;
}

export function FavoriteIdentity({ item }: { item: FavoriteCollectionItem }) {
  const { metadata, entityPublicId, entityType } = item;
  const name = favoriteName(item);
  const secondary = [metadata.secondaryName, metadata.slug, entityPublicId].find(text => text && text !== name);
  const icon = metadata.iconUrl?.trim() || "";
  const [failed, setFailed] = useState("");
  const project = entityType === "mod" || entityType === "modpack";
  const siteId = metadata.slug || metadata.publicId || entityPublicId;
  const proxy = project && icon ? apiImageURL(`/api/v1/${entityType}s/${encodeURIComponent(siteId)}/icon`) : "";
  const source = apiImageURL(icon) || proxy;
  return <>
    {icon.startsWith("catalog:") ? <CatalogResourceIconValue className="size-11" fallbackName={name} value={icon} />
      : source && source !== failed ? <Image unoptimized alt="" className="size-11 shrink-0 rounded-lg object-contain"
        height={44} width={44} src={source} onError={() => setFailed(source)} />
      : <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-[var(--panel-subtle)] text-[var(--muted)]">
        <Icon name={entityType === "modpack" ? "boxes" : entityType === "blueprint" ? "cube" : "package"} size={20} />
      </span>}
    <span className="min-w-0">
      <strong className="block truncate text-sm">{name}</strong>
      {secondary && <span className="block truncate text-xs text-[var(--muted)]" title={secondary}>{secondary}</span>}
    </span>
  </>;
}
