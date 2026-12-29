"use client";

import {
  memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  findNearbyCountries, formatCountryDisplay, getCountry, searchCountries, type Country, type GeoPoint,
} from "../_lib/countries.mts";
import { useI18n } from "../_lib/i18n-provider";
import { CountryWorldMap } from "./country-world-map";
import { PickerDialog } from "./picker-dialog";
import { ChoiceTabs } from "./ui/choice-tabs";
import { Badge, Button, Input } from "./ui/controls";
import { CountryFlag } from "./ui/country-flag";
import { Icon } from "./ui/icon";
import { IconButton } from "./ui/icon-button";
import "./country-region-picker.css";

type Props = {
  id?: string;
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
};

export function CountryRegionPicker({ id, value, onChange, disabled }: Props) {
  const { locale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const country = getCountry(value);
  const name = country ? formatCountryDisplay(country.code, locale) : t("countryPicker.title");
  return <>
    <button type="button" name="country" id={id} data-mc-field="" value={country?.code ?? ""}
      className="field focus-ring flex min-h-11 items-center gap-2 text-left" disabled={disabled}
      aria-label={`${t("login.country")} ${name} ${country?.code ?? ""}`} aria-haspopup="dialog"
      aria-expanded={open} onClick={() => setOpen(true)}>
      {country ? <CountryFlag code={country.code} size={20} /> : <Icon name="globe" />}
      <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
      {country && <span className="country-code">{country.code}</span>}
      <Icon name="down" size={16} className="shrink-0 text-[var(--muted)]" />
    </button>
    {open && createPortal(<CountryDialog initial={country} onClose={() => setOpen(false)}
      onConfirm={code => { onChange(code); setOpen(false); }} />, document.body)}
  </>;
}

function subscribeLayout(update: () => void) {
  const wide = window.matchMedia("(min-width: 64rem)");
  wide.addEventListener("change", update);
  return () => wide.removeEventListener("change", update);
}

function isDesktop() {
  return window.matchMedia("(min-width: 64rem)").matches;
}

type ListKind = "nearby" | "all" | "results";
type ListProps = {
  kind: ListKind;
  items: (Country & { distanceKm?: number })[];
  selected: string;
  onSelect: (country: Country) => void;
};

const CountryList = memo(function CountryList({ kind, items, selected, onSelect }: ListProps) {
  const { t, locale } = useI18n();
  const list = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState("");
  const distance = useMemo(() => new Intl.NumberFormat(locale, {
    style: "unit", unit: "kilometer", maximumFractionDigits: 0,
  }), [locale]);
  const active = Math.max(0, items.findIndex(country => country.code === selected));
  const cursor = focused ? items.findIndex(country => country.code === focused) : -1;

  useLayoutEffect(() => {
    const target = list.current;
    if (!target) return;
    if (kind === "all") target.children[active]?.scrollIntoView({ block: "nearest" });
    else target.scrollTop = 0;
  }, [kind, items, active]);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = {
      ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: items.length - 1,
      PageUp: index - 8, PageDown: index + 8,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const row = list.current?.children[Math.min(items.length - 1, Math.max(0, next))] as HTMLElement;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
  }

  if (!items.length) return <p role="status" className="px-4 py-8 text-center text-sm text-[var(--muted)]">
    {t("countryPicker.empty")}
  </p>;
  return <div ref={list} role="listbox" className="focus-scroll country-list" data-country-list={kind}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(""); }}
    aria-label={t(`countryPicker.${kind}`)}>
    {items.map(({ code, distanceKm }, i) => {
      const name = formatCountryDisplay(code, locale);
      const current = code === selected;
      return <button type="button" role="option" aria-selected={current} data-country={code} key={code}
        tabIndex={i === (cursor < 0 ? active : cursor) ? 0 : -1} onFocus={() => setFocused(code)}
        onKeyDown={event => navigate(event, i)} onClick={() => onSelect(items[i])}>
        <CountryFlag code={code} />
        <span className="country-name">{name}</span>
        {current && <Icon name="check" size={16} className="shrink-0" />}
        <span className="country-code">{code}</span>
        {distanceKm !== undefined && <span className="country-distance">{distance.format(distanceKm)}</span>}
      </button>;
    })}
  </div>;
});

function CountryDialog({ initial, onClose, onConfirm }: {
  initial?: Country;
  onClose: () => void;
  onConfirm: (code: string) => void;
}) {
  const { locale, t } = useI18n();
  const title = useId();
  const wide = useSyncExternalStore(subscribeLayout, isDesktop);
  const [selected, setSelected] = useState(initial ?? getCountry("CN")!);
  const [point, setPoint] = useState<GeoPoint>(selected);
  const [tab, setTab] = useState<"nearby" | "all">("nearby");
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const all = useMemo(() => searchCountries("", locale), [locale]);
  const nearby = useMemo(() => findNearbyCountries(point.lat, point.lng), [point]);
  const matches = useMemo(() => query.trim() ? searchCountries(query, locale) : null, [query, locale]);
  const kind = matches ? "results" : wide ? "nearby" : tab;
  const items = matches ?? (kind === "all" ? all : nearby);
  const degrees = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  const coordinates = t("countryPicker.coordinates", {
    lat: degrees.format(Math.abs(point.lat)), lng: degrees.format(Math.abs(point.lng)),
    ns: point.lat < 0 ? t("countryPicker.south") : t("countryPicker.north"),
    ew: point.lng < 0 ? t("countryPicker.west") : t("countryPicker.east"),
  });
  const mark = useCallback((location: GeoPoint) => {
    setPoint(location);
    setTab("nearby");
    setQuery("");
  }, []);
  const select = useCallback((country: Country) => {
    setSelected(country);
    mark(country);
  }, [mark]);

  function searchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !["ArrowDown", "Enter"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Enter" && matches?.length) select(matches[0]);
    else results.current?.querySelector<HTMLButtonElement>('[role="option"]')?.focus();
  }

  const list = <CountryList kind={kind} items={items} selected={selected.code} onSelect={select} />;
  return <PickerDialog layout="form" className="country-picker rounded-2xl shadow-[var(--shadow-floating)]" aria-labelledby={title} onDismiss={onClose}>
    <header className="country-heading">
      <div>
        <h2 id={title}>{t("countryPicker.title")}</h2>
        {wide && <p>{t("countryPicker.hint")}</p>}
      </div>
      <IconButton label={t("common.close")} icon="close" size={20} onClick={onClose} />
    </header>
    <div className="country-panes">
      {wide && <section className="country-directory">
        <h3>{t("countryPicker.all")} <Badge>{all.length}</Badge></h3>
        <CountryList kind="all" items={all} selected={selected.code} onSelect={select} />
      </section>}
      <CountryWorldMap point={point} nearby={nearby} onPoint={mark} onSelect={select} />
      <div ref={results} className="country-results">
        <div className="country-search">
          <Icon name="search" size={18} />
          <Input ref={search} data-initial-focus={wide || undefined} type="search" name="country-search"
            autoComplete="off" spellCheck={false} aria-label={t("countryPicker.search")}
            placeholder={t("countryPicker.search")} value={query}
            onChange={event => setQuery(event.target.value)} onKeyDown={searchKey} />
          {query && <IconButton icon="close" label={t("countryPicker.clear")}
            onClick={() => { setQuery(""); search.current?.focus(); }} />}
        </div>
        <div className="country-reference" aria-live="polite">
          {matches ? <h3>{t("countryPicker.results")} <Badge>{matches.length}</Badge></h3> : <>
            {wide && <h3>{t("countryPicker.nearby")}</h3>}
            {(wide || tab === "nearby") && <span className="flex items-center gap-1.5">
              <Icon name="globe" size={16} />{coordinates}
            </span>}
          </>}
        </div>
        {wide || matches ? list : <ChoiceTabs<"nearby" | "all"> label={t("login.country")} variant="segmented"
          value={tab} onChange={setTab} options={[
            { value: "nearby", label: t("countryPicker.nearbyTab") },
            { value: "all", label: t("countryPicker.allTab") },
          ]}>{list}</ChoiceTabs>}
      </div>
    </div>
    <footer className="country-footer">
      <div aria-live="polite" data-country-preview={selected.code}>
        <span className="text-[var(--muted)]">{t("countryPicker.selected")}</span>
        <CountryFlag code={selected.code} />
        <strong className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{formatCountryDisplay(selected.code, locale)}</strong>
        <span className="country-code">{selected.code}</span>
      </div>
      <Button onClick={onClose}>{t("common.cancel")}</Button>
      <Button variant="primary" onClick={() => onConfirm(selected.code)}>{t("common.confirm")}</Button>
    </footer>
  </PickerDialog>;
}
