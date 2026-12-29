import { memo } from "react";
import { getCountry } from "../../_lib/countries.mts";
import { flagArt } from "./country-flag-data";

// Unit pentagram with its first tip pointing up. Each small star points at
// the center of the large star on the official 30 × 20 construction grid.
const star = "0,-1 .587785,.809017 -.951057,-.309017 .951057,-.309017 -.587785,.809017";
const smallStars = [[10, 2], [12, 4], [12, 7], [10, 9]].map(([x, y]) => {
  const angle = Math.atan2(5 - y, 5 - x) * 180 / Math.PI + 90;
  return `translate(${x} ${y}) rotate(${angle})`;
});

function FiveStarRedFlag() {
  return <>
    <rect width="30" height="20" fill="#DE2910" />
    <g fill="#FFDE00">
      <polygon points={star} transform="translate(5 5) scale(3)" />
      {smallStars.map(transform => <polygon key={transform} points={star} transform={transform} />)}
    </g>
  </>;
}

export const CountryFlag = memo(function CountryFlag({ code, size = 24 }: { code: string; size?: 20 | 24 }) {
  const flagCode = getCountry(code)?.flagCode;
  if (!flagCode) return null;
  const art = flagArt[flagCode];
  return <svg aria-hidden="true" className="country-flag" data-flag-code={flagCode}
    width={size} height={size === 20 ? 14 : 16} preserveAspectRatio="none"
    viewBox={flagCode === "CN" ? "0 0 30 20" : art.viewBox ?? "0 0 513 342"}>
    {flagCode === "CN" ? <FiveStarRedFlag /> : art.paths.map(([fill, d, attributes], index) =>
      <path key={index} fill={fill} d={d} {...attributes} />)}
  </svg>;
});
