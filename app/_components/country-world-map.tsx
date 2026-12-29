import { memo, useId, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  countries, formatCountryDisplay, projectEquirectangular, unprojectPoint, type Country, type GeoPoint,
} from "../_lib/countries.mts";
import { useI18n } from "../_lib/i18n-provider";
import { worldHeight, worldLand, worldWidth } from "../_lib/world-map-data";
import { Icon } from "./ui/icon";
import { IconButton } from "./ui/icon-button";
import { CountryFlag } from "./ui/country-flag";

function project(point: GeoPoint) {
  return projectEquirectangular(point.lat, point.lng, worldWidth, worldHeight);
}

const pins = countries.map(country => ({ country, ...project(country) }));
const grid = [
  ...Array.from({ length: 11 }, (_, i) => `M${(i + 1) * 300} 0V${worldHeight}`),
  ...Array.from({ length: 5 }, (_, i) => `M0 ${(i + 1) * 300}H${worldWidth}`),
].join("");

function clamp(n: number, max: number) {
  return Math.min(max, Math.max(0, n));
}

type Props = {
  point: GeoPoint;
  nearby: Country[];
  onPoint: (point: GeoPoint) => void;
  onSelect: (country: Country) => void;
};

export const CountryWorldMap = memo(function CountryWorldMap({ point, nearby, onPoint, onSelect }: Props) {
  const { locale, t } = useI18n();
  const help = useId();
  const [hover, setHover] = useState<Country>();
  const [zoom, setZoom] = useState(1);
  const width = worldWidth / zoom, height = worldHeight / zoom;
  const center = project(point);
  const left = clamp(center.x - width / 2, worldWidth - width);
  const top = clamp(center.y - height / 2, worldHeight - height);
  const nearest = new Set(nearby.map(country => country.code));
  const active = nearby[0];
  const atPin = active.lat === point.lat && active.lng === point.lng;
  const label = hover ?? (atPin ? active : undefined);
  const anchor = label && project(label);

  // The whole map is one keyboard control. Resolve overlapping dots by distance
  // in screen pixels, independent of SVG paint order and the current zoom.
  function hit(event: MouseEvent<HTMLButtonElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = left + width * (event.clientX - rect.left) / rect.width;
    const y = top + height * (event.clientY - rect.top) / rect.height;
    let best = (rect.width < 500 ? 5 : 4) * width / rect.width;
    let country: Country | undefined;
    for (const pin of pins) {
      const distance = Math.hypot(pin.x - x, pin.y - y);
      if (distance < best) {
        best = distance;
        country = pin.country;
      }
    }
    return { country, location: unprojectPoint(clamp(x, worldWidth), clamp(y, worldHeight), worldWidth, worldHeight) };
  }

  function move(event: KeyboardEvent<HTMLButtonElement>) {
    const step = (event.shiftKey ? 1 : 5) / zoom;
    const offset = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step],
    }[event.key];
    if (!offset) return;
    event.preventDefault();
    setHover(undefined);
    onPoint({
      lat: Math.max(-90, Math.min(90, point.lat + offset[1])),
      lng: Math.max(-180, Math.min(180, point.lng + offset[0])),
    });
  }

  return <section className="country-map" aria-label={t("countryPicker.map")}>
    <div className="country-map-tools">
      <h3 className="flex min-w-0 items-center gap-2 text-sm">
        <Icon name="map" size={18} className="shrink-0 text-[var(--accent)]" />{t("countryPicker.map")}
      </h3>
      <div className="flex items-center gap-1">
        <IconButton icon="zoomOut" label={t("countryPicker.zoomOut")} disabled={zoom === 1} onClick={() => setZoom(zoom / 2)} />
        <span className="min-w-7 text-center text-xs font-semibold tabular-nums text-[var(--muted)]">{zoom}×</span>
        <IconButton icon="zoomIn" label={t("countryPicker.zoomIn")} disabled={zoom === 32} onClick={() => setZoom(zoom * 2)} />
        <IconButton icon="reset" label={t("countryPicker.reset")} disabled={zoom === 1} onClick={() => setZoom(1)} />
      </div>
    </div>
    <span id={help} className="sr-only">{t("countryPicker.keyboard")}</span>
    <div className="country-map-frame">
      <button className="country-map-surface" type="button" aria-label={t("countryPicker.map")} aria-describedby={help}
        onKeyDown={move}
        onPointerMove={event => { if (event.pointerType !== "touch") setHover(hit(event).country); }}
        onPointerLeave={() => setHover(undefined)}
        onClick={event => {
          setHover(undefined);
          if (event.detail === 0) return onSelect(active);
          const { country, location } = hit(event);
          if (country) onSelect(country);
          else onPoint(location);
        }}>
        <svg aria-hidden="true" data-world-map="" viewBox={`${left} ${top} ${width} ${height}`} preserveAspectRatio="none">
          <path fill="var(--map-land)" stroke="var(--map-coast)" strokeWidth=".8" vectorEffect="non-scaling-stroke"
            fillRule="evenodd" d={worldLand} />
          <path stroke="var(--muted)" strokeOpacity=".15" strokeWidth=".7" vectorEffect="non-scaling-stroke" d={grid} />
          {pins.map(({ x, y, country }) => {
            const near = nearest.has(country.code);
            const hovered = hover?.code === country.code;
            return <circle key={country.code} data-country-pin={country.code} data-nearby={near}
              cx={x} cy={y} r={(hovered ? 24 : near ? 17 : 11) / zoom}
              fill={near || hovered ? "var(--accent)" : "var(--map-dot)"}
              stroke="var(--map-ocean)" strokeWidth={near ? 1.2 : .8} vectorEffect="non-scaling-stroke" />;
          })}
          <g data-map-point="" transform={`translate(${center.x} ${center.y}) scale(${1 / zoom})`}>
            <g fill="none">
              <circle r="48" stroke="var(--map-ocean)" strokeWidth="20" />
              <circle r="48" stroke="var(--accent)" strokeWidth="10" />
              <path d="M0-70v34M0 36v34M-70 0h34M36 0h34" stroke="var(--accent)" strokeWidth="9" strokeLinecap="round" />
              <circle r="19" fill="var(--accent)" stroke="var(--map-ocean)" strokeWidth="6" />
            </g>
          </g>
        </svg>
        {label && anchor && <span className="country-map-label" aria-hidden="true"
          data-below={(anchor.y - top) / height < .27}
          style={{ left: `clamp(5rem, ${(anchor.x - left) / width * 100}%, 100% - 5rem)`, top: `${(anchor.y - top) / height * 100}%` }}>
          <CountryFlag code={label.code} size={20} />
          <span className="truncate">{formatCountryDisplay(label.code, locale)}</span>
        </span>}
      </button>
    </div>
    <p className="country-map-note">{t("countryPicker.distance")}</p>
  </section>;
});
