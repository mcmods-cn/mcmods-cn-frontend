"use client";

import { IconButton } from "./ui/icon-button";
import Image from "next/image";
import { useState } from "react";
import { API_BASE_URL } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import type { ModCatalogEntry } from "../_lib/mod-catalog-data";
import { PickerDialog } from "./picker-dialog";

type Gallery = NonNullable<ModCatalogEntry["galleryImages"]>;
type Photo = Gallery[number];
const publicGalleryPath = /^\/api\/v1\/(?:mods|modpacks|content-projects\/(?:plugin|map|resource_pack|shader_pack|datapack|addon))\/[\w.-]+\/gallery\/[a-z0-9]+$/i;

function source(image: Photo) {
  const value = image.url || "";
  return value.startsWith("/") ? API_BASE_URL + value : /^https?:\/\//i.test(value) ? value : "";
}

function GalleryPhoto({ image, label, onOpen, published }: { image: Photo; label: string; onOpen?: () => void; published: boolean }) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const src = source(image);
  const thumbnail = !!onOpen;
  const failed = state === "error" || !src;
  const media = <div className={`relative grid w-full place-items-center bg-[var(--panel-subtle)] ${thumbnail ? "aspect-video" : "h-[min(70dvh,960px)]"}`}>
    {failed ? <div className="p-3 text-center text-sm text-[var(--foreground)]">
      <p role="status">{t("interaction.galleryError")}</p>
      {src && <button className="button-secondary focus-ring mt-2" type="button" onClick={() => { setState("loading"); setAttempt(count => count + 1); }}>{t("common.retry")}</button>}
    </div> : <>
      {state === "loading" && <span role="status" className="text-sm text-[var(--foreground)]">{t("common.loading")}</span>}
      <Image key={attempt} fill unoptimized={!published || !publicGalleryPath.test(image.url ?? "")}
        loading={thumbnail ? "lazy" : "eager"} alt={thumbnail ? "" : label}
        sizes={thumbnail ? "(max-width: 639px) 94vw, (max-width: 1023px) 46vw, (max-width: 1279px) 33vw, 340px" : "(max-width: 1600px) 94vw, 1536px"}
        className={thumbnail ? "object-cover" : "object-contain"} src={src} onLoad={() => setState("ready")} onError={() => setState("error")} />
      {onOpen && state === "ready" && <button className="focus-ring absolute inset-0 rounded-lg" type="button" aria-label={label} onClick={onOpen} />}
    </>}
  </div>;
  return <figure className="gallery-frame min-w-0 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)]">
    {media}
    <figcaption className="break-all p-3 text-sm font-bold text-[var(--foreground)]">{label}</figcaption>
  </figure>;
}

export function ProjectGallery({ images, emptyText, published = false }: { images: Gallery; emptyText: string; published?: boolean }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<number | null>(null);
  const current = selected === null ? undefined : images[selected];
  const label = (image: Photo, index: number) => image.name || t("interaction.galleryImage", { index: index + 1 });
  const move = (delta: number) => setSelected(index => index === null ? null : (index + images.length + delta) % images.length);
  if (!images.length) return <p className="p-6 text-center">{emptyText}</p>;
  return <>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {images.map((image, index) => <GalleryPhoto key={image.publicId || index} image={image} label={label(image, index)} published={published} onOpen={() => setSelected(index)} />)}
    </div>
    {current && <PickerDialog aria-label={label(current, selected!)} className="bg-black/85 p-3" onDismiss={() => setSelected(null)}>
      <div className="max-h-[96dvh] w-full max-w-[1536px] overflow-auto" onKeyDown={event => {
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault();
          move(event.key === "ArrowRight" ? 1 : -1);
        }
      }}>
        <div className="mb-2 flex flex-wrap justify-center gap-2">
          <IconButton className="bg-[var(--panel)]" icon="close" label={t("common.close")} onClick={() => setSelected(null)} />
          {images.length > 1 && <>
            <IconButton className="bg-[var(--panel)]" icon="left" label={t("common.previous")} onClick={() => move(-1)} />
            <IconButton className="bg-[var(--panel)]" icon="right" label={t("common.next")} onClick={() => move(1)} />
          </>}
          {source(current) && <a className="button-secondary focus-ring" href={source(current)} target="_blank" rel="noopener noreferrer">{t("interaction.galleryOriginal")}</a>}
        </div>
        <GalleryPhoto key={selected} image={current} label={label(current, selected!)} published={published} />
      </div>
    </PickerDialog>}
  </>;
}
