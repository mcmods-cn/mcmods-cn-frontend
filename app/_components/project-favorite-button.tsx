"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import type { SimpleProjectType } from "../_lib/simple-project-api";
import { FavoritePickerModal } from "./favorite-picker-modal";
import { useFavoriteStatus } from "./favorite-status";
import { Icon } from "./ui/icon";
import { Tooltip } from "./ui/tooltip";

type Props = { type: "mod" | "modpack" | SimpleProjectType; publicId: string; title: string; count?: number; onCountChange?: (count: number) => void };

export function ProjectFavoriteButton(props: Props) {
  const { user, ready, generation } = useAuthSnapshot();
  if (!ready) return null;
  return <ProjectFavoriteSession key={JSON.stringify([generation, user?.id, props.type, props.publicId])} {...props} />;
}

function ProjectFavoriteSession({ type, publicId, title, count, onCountChange }: Props) {
  const { t, locale } = useI18n();
  const { token } = useAuthSnapshot();
  const path = usePathname();
  const query = useSearchParams().toString();
  const favorites = useFavoriteStatus(type, [publicId]);
  const selected = favorites.value(publicId);
  const [open, setOpen] = useState(false);
  const label = t(selected ? "mods.card.favorited" : "mods.card.favorite");
  const content = <>
    <Icon name={selected ? "bookmarkCheck" : "bookmark"} />{label}
    {typeof count === "number" && <span className="tabular-nums">{count.toLocaleString(locale)}</span>}
  </>;
  if (!token && !favorites.unsupported) return <Link className="button-secondary focus-ring"
    href={"/login?next=" + encodeURIComponent(path + (query ? "?" + query : ""))}>{content}</Link>;
  const hint = favorites.unsupported ? t("favorites.unsupportedProject") : title;
  return <>
    <Tooltip label={label} description={hint}>{trigger =>
      <button {...trigger} type="button" aria-haspopup="dialog" aria-pressed={selected}
        aria-disabled={favorites.unsupported} aria-label={favorites.unsupported ? label + " · " + hint : label}
        className="button-secondary focus-ring aria-pressed:border-[var(--accent)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent)]"
        onClick={() => { if (!favorites.unsupported) setOpen(true); }}>
        {content}
      </button>}
    </Tooltip>
    {favorites.notice}
    {open && token && !favorites.unsupported && <FavoritePickerModal entityType={type} entityPublicId={publicId} title={title}
      token={token} onClose={() => setOpen(false)} onSaved={next => {
        if (typeof count === "number" && selected !== undefined && selected !== next)
          onCountChange?.(Math.max(0, count + (next ? 1 : -1)));
        favorites.commit(publicId, next);
        setOpen(false);
      }} />}
  </>;
}
