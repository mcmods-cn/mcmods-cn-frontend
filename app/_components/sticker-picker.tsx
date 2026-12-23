"use client";

/* eslint-disable @next/next/no-img-element */
import type { RefObject } from "react";
import { PickerDialog } from "./picker-dialog";
import { SectionStatus } from "./section-status";
import { useSectionData } from "./use-section-data";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { loadStickerCatalog, stickerToken } from "../_lib/sticker-api";

type StickerPickerProps = {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onInsert: (value: string, caret: number) => void;
  disabled?: boolean;
};

export function StickerPicker({ inputRef, value, onInsert, disabled = false }: StickerPickerProps) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState("");
  const [query, setQuery] = useState("");
  const catalog = useSectionData(useCallback(() => loadStickerCatalog(locale), [locale]), open && !disabled);
  const packs = catalog.data?.packs ?? [];
  const selectedPack = packs.find(pack => pack.code === chosen)?.code ?? packs[0]?.code ?? "";
  useEffect(() => {
    if (disabled) queueMicrotask(() => setOpen(false));
  }, [disabled]);

  function insert(packCode: string, stickerCode: string) {
    const input = inputRef.current;
    if (!open || disabled || input?.disabled || input?.readOnly || input?.closest("[inert],fieldset:disabled")) return;
    const start = input?.selectionStart ?? value.length;
    const end = input?.selectionEnd ?? start;
    const token = stickerToken(packCode, stickerCode);
    const next = `${value.slice(0, start)}${token}${value.slice(end)}`;
    onInsert(next, start + token.length);
    setOpen(false);
  }

  const normalizedQuery = query.toLocaleLowerCase(locale);
  const visible = packs
    .find((pack) => pack.code === selectedPack)
    ?.stickers.filter((sticker) => (
      sticker.name.toLocaleLowerCase(locale).includes(normalizedQuery)
      || sticker.code.includes(query.toLowerCase())
    )) ?? [];
  return (
    <div className="relative">
      <button
        aria-haspopup="dialog"
        aria-expanded={open && !disabled}
        className="button-secondary focus-ring px-3 py-2 text-sm"
        type="button"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        {t("stickers.insert")}
      </button>
      {open && !disabled ? (
        <PickerDialog aria-label={t("stickers.pickerTitle")} className="backdrop:bg-black/50" onDismiss={() => setOpen(false)}>
          <section className="max-h-[90dvh] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-[var(--line)] bg-[var(--panel)] p-3 shadow-xl">
          <header className="mb-3 flex items-center justify-between gap-2">
            <strong>{t("stickers.pickerTitle")}</strong>
            <button className="button-secondary focus-ring" type="button" onClick={() => setOpen(false)}>{t("common.close")}</button>
          </header>
          <SectionStatus {...catalog} retry={catalog.refresh} />
          {!catalog.loading && !catalog.error && catalog.data && <>
          <input className="field" aria-label={t("stickers.search")} value={query} placeholder={t("stickers.search")} onChange={(event) => setQuery(event.target.value)} />
          <div className="mt-3 grid max-h-64 min-h-24 grid-cols-5 gap-2 overflow-y-auto sm:grid-cols-7">
            {visible.map((sticker) => (
              <button
                className="focus-ring grid aspect-square place-items-center rounded-md border border-[var(--line)] p-1 hover:border-[var(--accent)]"
                key={sticker.code}
                title={sticker.name}
                type="button"
                onClick={() => insert(selectedPack, sticker.code)}
              >
                <img alt={sticker.name} className="max-h-12 max-w-full object-contain" loading="lazy" src={sticker.imageURL} />
              </button>
            ))}
          </div>
          {visible.length === 0 ? <p className="py-6 text-center text-sm text-[var(--muted)]">{t(query && packs.length ? "social.noMatch" : "stickers.empty")}</p> : null}
          <div className="mt-3 flex max-w-full gap-2 overflow-x-auto border-t border-[var(--line)] pt-3">
            {packs.map((pack) => (
              <button
                className={`focus-ring shrink-0 rounded-md px-3 py-2 text-sm font-bold ${selectedPack === pack.code ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--panel-subtle)]"}`}
                key={pack.code}
                type="button"
                onClick={() => setChosen(pack.code)}
              >
                {pack.name}
              </button>
            ))}
          </div>
          </>}
          </section>
        </PickerDialog>
      ) : null}
    </div>
  );
}
