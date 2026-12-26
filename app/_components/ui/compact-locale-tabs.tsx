"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useI18n, type Locale } from "../../_lib/i18n-provider";
import { Select } from "./controls";
import { IconButton } from "./icon-button";
import { useSlidingIndicator } from "./use-sliding-indicator";

export type LocaleTab = {
  code: Locale;
  label: string;
  complete: boolean;
  error?: string;
  disabled?: boolean;
  hint?: string;
  descriptionId?: string;
};

type Props = {
  locales: readonly LocaleTab[];
  value: Locale;
  onChange: (locale: Locale) => void;
  defaultLocale: Locale;
  panelId: string;
  label?: string;
  disabled?: boolean;
  onCopyDefault?: (destination: Locale) => void;
  children?: ReactNode;
};

function revealTab(tab: HTMLButtonElement) {
  const list = tab.parentElement!;
  const left = tab.offsetLeft - 4;
  const right = tab.offsetLeft + tab.offsetWidth + 4 - list.clientWidth;
  list.scrollLeft = Math.max(right, Math.min(left, list.scrollLeft));
}

// The host owns the entire draft, including unmounted languages. This control
// never infers completeness from DOM values or overwrites the default locale.
export function CompactLocaleTabs({ locales, value, onChange, defaultLocale, panelId, label, disabled,
  onCopyDefault, children }: Props) {
  const { t } = useI18n();
  const refs = useRef(new Map<Locale, HTMLButtonElement>());
  const track = useRef<HTMLDivElement>(null);
  useSlidingIndicator(track, value, locales.length);
  useLayoutEffect(() => {
    const tab = refs.current.get(value);
    if (tab) revealTab(tab);
  }, [value]);
  const active = locales.find(item => item.code === value);
  const primary = locales.find(item => item.code === defaultLocale);
  const available = locales.filter(item => !item.disabled);
  const tabId = (code: Locale) => `${panelId}-tab-${code}`;
  const status = (item: LocaleTab) => [
    item.label, item.code === defaultLocale && t("site.defaultLocale"),
    item.error || t(item.complete ? "site.complete" : "site.incomplete"), item.hint,
  ].filter(Boolean).join(" · ");
  const select = (code: Locale) => {
    if (code !== value) onChange(code);
    refs.current.get(code)?.focus({ preventScroll: true });
  };
  const move = (event: React.KeyboardEvent, code: Locale) => {
    const index = available.findIndex(item => item.code === code);
    const last = available.length - 1;
    const destination = {
      Home: 0, End: last, ArrowLeft: index === 0 ? last : index - 1, ArrowRight: index === last ? 0 : index + 1,
    }[event.key];
    if (destination === undefined) return;
    event.preventDefault();
    const item = available[destination];
    if (item) select(item.code);
  };

  return <>
    <div className="locale-switcher" data-admin-filter="">
      <div ref={track} className="locale-tabs" role="tablist" aria-label={label || t("common.language")}>
        {locales.map(item => {
          const selected = value === item.code;
          return <button key={item.code} id={tabId(item.code)} type="button" role="tab"
            ref={node => { if (node) refs.current.set(item.code, node); else refs.current.delete(item.code); }}
            aria-selected={selected} aria-controls={panelId} aria-describedby={item.descriptionId} aria-label={status(item)}
            disabled={disabled || item.disabled} tabIndex={(active?.disabled ? available[0] === item : selected) ? 0 : -1}
            onKeyDown={event => move(event, item.code)} onClick={() => select(item.code)}
            onFocus={event => revealTab(event.currentTarget)}>
            <span aria-hidden="true" className="locale-dot" data-complete={item.complete} data-error={!!item.error}>{item.error ? "!" : ""}</span>
            <span lang={item.code}>{item.label}</span>
          </button>;
        })}
      </div>
      {locales.length > 3 && <Select density="compact" className="locale-jump" value={value}
        aria-label={t("site.allLanguages")} disabled={disabled}
        onChange={event => select(event.target.value as Locale)}>
        {locales.map(item => <option key={item.code} value={item.code} disabled={item.disabled}>{status(item)}</option>)}
      </Select>}
      {onCopyDefault && primary && value !== defaultLocale && <IconButton icon="copy"
        label={t("site.copyDefault", { language: primary.label })}
        disabled={disabled || active?.disabled || !primary.complete || !!primary.error}
        onClick={() => onCopyDefault(value)} />}
    </div>
    {children !== undefined && <div id={panelId} role="tabpanel" aria-labelledby={tabId(value)} tabIndex={0} className="locale-panel">
      {children}
    </div>}
  </>;
}
