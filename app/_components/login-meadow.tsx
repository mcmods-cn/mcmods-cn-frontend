import { useId } from "react";
import { grass, soil } from "./login-textures";
import { Pixels } from "./login-pixels";
import styles from "./login-pixel-scene.module.css";

function Sky() {
  return <g transform="scale(5.84)">
    <g className="dark:hidden" fill="#FFF">
      <path opacity=".13" d="M81 0h18v18H81z" />
      <path opacity=".28" d="M83 2h14v14H83z" />
      <path fill="#FFFADB" d="M85 4h10v10H85z" />
      <path d="M86 5h8v8h-8z" />
    </g>
    <g className="hidden dark:block">
      <path fill="#98B3FF" opacity=".07" d="M82 1h16v16H82z" />
      <path fill="#BBD1FF" opacity=".13" d="M84 3h12v12H84z" />
      <g transform="translate(85 4)">
        <Pixels palette={["#F6FAFF", "#DFE7F3", "#B8C6DE", "#98AAC9"]} rows={[
          "0000010000", "0011011100", "0122012200", "0110011101", "0000000011",
          "0000111012", "1011221001", "1111220011", "1121100122", "1211111223",
        ]} />
      </g>
      <g fill="#D7E6FF" transform="scale(.5)">
        <path d="M6 14h1v1H6zM14 3h1v1h-1zM21 31h1v1h-1zM29 9h1v1h-1zM44 3h1v1h-1zM52 15h1v1h-1zM59 24h1v1h-1zM71 7h1v1h-1zM81 13h1v1h-1zM88 5h1v1h-1zM98 27h1v1h-1zM115 22h1v1h-1zM124 10h1v1h-1zM133 4h1v1h-1zM143 27h1v1h-1zM152 16h1v1h-1zM160 3h1v1h-1zM172 38h1v1h-1zM199 5h1v1h-1zM210 13h1v1h-1zM218 22h1v1h-1z" />
        <path className={styles.stars} d="M9 37h1v1H9zM18 16h1v1h-1zM36 6h1v1h-1zM47 32h1v1h-1zM58 4h1v1h-1zM65 17h1v1h-1zM83 23h1v1h-1zM106 11h1v1h-1zM110 36h1v1h-1zM128 19h1v1h-1zM148 6h1v1h-1zM156 42h1v1h-1zM164 22h1v1h-1zM196 33h1v1h-1zM205 19h1v1h-1zM222 4h1v1h-1z" />
      </g>
    </g>
    <g className={styles.clouds} fill="var(--cloud)">
      <path d="M-6 7H1V5h9v3H6v1H-6zM15 11h7V9h13v2h6v2H15zM61 4h8V3h8v2h-6v1H61zM101 11h5V9h12v4h-17z" />
      <path opacity=".55" d="M-6 9H6v1H-6zM15 13h26v1H15zM61 6h10v1H61zM101 13h17v1h-17z" />
    </g>
    <path className={styles.wisps} fill="var(--cloud)" opacity=".75"
      d="M-4 18h12v2H-4zM19 21h8v-1h5v2H19zM29 4h7v1h-7zM52 17h6v-1h6v2H52zM73 12h6v1h-6zM77 19h7v-1h13v1h7v2H77zM105 4h8v1h-8z" />
  </g>;
}

function Valley() {
  const oak = useId();
  return <g transform="translate(0 12) scale(5.84)">
    <defs>
      <g id={oak}>
        <path fill="var(--trunk)" d="M-1 0h2v-8h-2z" />
        <path fill="#111933" opacity=".32" d="M-1 0h1v-6h-1z" />
        <path fill="var(--leaves)" d="M-6-5v-5h3v-3h6v3h3v5z" />
        <path fill="#D5FA85" opacity=".2" d="M-3-13h6v3H1v-1h-2v1h-2zM-6-10h2v1h3v1h-5zM2-9h4v1H4v1H2zM0-8h1v1H0z" />
        <path fill="#081F31" opacity=".29" d="M-6-5v-3h2v1h2v1h2v-1h2v1h3v-2h1v3zM-3-11h1v1h-1zM0-10h1v1H0z" />
      </g>
    </defs>
    <g className="opacity-80 dark:opacity-100">
      <path fill="var(--ridge)" d="M0 23h8v3h6v3h9v-2h5v-3h6v2h6v4h7v-3h4v-4h5v-3h6v3h5v3h4v3h7v3h7v-4h5v-3h8v-3h8v3h6v17H0z" />
      <path fill="var(--slope)" d="M0 26h12v4h6v3h10v-2h4v-3h7v3h6v2h12v-2h6v-3h7v3h5v3h9v-4h7v-3h9v-2h12v16H0z" />
      <g opacity=".63">
        {[[8, 34], [25, 37], [30, 36], [46, 37], [58, 36], [65, 35], [76, 37], [87, 35], [98, 34]].map(([x, y]) =>
          <use key={x} href={`#${oak}`} transform={`translate(${x} ${y}) scale(.5)`} />)}
      </g>
      <path fill="var(--bank)" d="M0 29h9v3h7v2h10v2h11v-2h8v2h7v1h14v-2h8v1h6v-2h9v-2h11v-2h12v12H0z" />
      <path fill="var(--lake)" d="M0 38h112v10H0z" />
      <path fill="var(--glint)" d="M0 38h112v.5H0zM29 40h8v.5h-8zM46 39h7v.5h-7zM53 41h4v.5h-4zM60 39h2v.5h-2zM71 40h7v.5h-7zM79 39h6v.5h-6z" />
      <path fill="var(--bank)" d="M0 35h13v3h9v2h8v2h16v2h26v-2h12v-2h8v-3h8v-3h12v17H0z" />
      <path fill="var(--meadow)" d="M0 34h13v2H0zM13 37h9v2h-9zM22 39h8v2h-8zM30 41h16v2H30zM46 43h26v2H46zM72 41h12v2H72zM84 39h8v2h-8zM92 36h8v2h-8zM100 33h12v2h-12z" />
      <use href={`#${oak}`} transform="translate(29 40) scale(.7)" />
      <use href={`#${oak}`} transform="translate(81 41) scale(.72)" />
    </g>
    <use href={`#${oak}`} transform="translate(6 42) scale(1.35)" />
    <use href={`#${oak}`} transform="translate(108 42) scale(1.48)" />
    <path fill="var(--meadow)" d="M0 40h10v2h9v1h14v2h13v1h22v-2h13v-2h13v-1h8v-2h10v12H0z" />
  </g>;
}

// The stationary landscape shares the held block's two textures. Project
// the three visible planes once, then instance the tile across each step.
function Terrace() {
  const tile = useId();
  const tuft = useId();
  const flower = useId();
  return <>
    <defs>
      <g id={tile}>
        <g transform="matrix(4.76 .6 -2.41 1.38 38.4 -21.8)">
          <Pixels {...grass} />
          <path fill="#ECFFAD" opacity=".12" d="M0 0h16v16H0z" />
        </g>
        <g transform="matrix(2.41 -1.36 0 4.76 75.9 9.55)">
          <Pixels {...soil} />
          <path fill="#15162B" opacity=".36" d="M0 0h16v16H0z" />
        </g>
        <g transform="matrix(4.76 .6 0 4.76 0 0)">
          <Pixels {...soil} />
          <path fill="#1C1021" opacity=".1" d="M0 0h16v16H0z" />
        </g>
      </g>
      <g id={tuft}>
        <path fill="#2B4115" opacity=".32" d="M-1 0h6v1h-6z" />
        <path fill="#437722" d="M0 0v-3h-1v-2h1v1h1v2h1v-5h1v4h1v-1h2v1H5v3z" />
        <path fill="#ACD74E" d="M0-3h1v1H0zM2-7h1v3H2zM5-5h1v1H5z" />
      </g>
      <g id={flower}>
        <path fill="#2B4115" opacity=".32" d="M-2 0h5v1h-5z" />
        <path fill="#396F21" d="M0 0v-3h-2v-2h1v1h1v-4h1v5h1v-2h2v1H3v2H1v2z" />
        <path fill="#A0CF40" d="M0-7h1v3H0zM-3-5h2v1h-2zM2-5h2v1H2z" />
        <path fill="currentColor" d="M-2-8v-3h2v1h1v-1h2v3H2v1h-3v-1z" />
        <path fill="#FFF" opacity=".35" d="M-2-11h2v1h-2zM1-10h1v1H1z" />
        <path fill="#8A3011" opacity=".38" d="M-1-8h3v1h-3zM2-9h1v1H2z" />
      </g>
    </defs>
    {[[2, -1, 5], [1, -2, 6], [0, -2, 7], [-1, -1, 2]].map(([row, from, to]) =>
      <g key={row}>
        {Array.from({ length: to - from + 1 }, (_, j) => {
          const i = from + j;
          return <use key={i} href={`#${tile}`} x={84 + i * 76 + row * 38.4} y={281 + i * 9.6 - row * 21.76} />;
        })}
      </g>)}
    <use href={`#${tile}`} x="540" y="282" />
    <use href={`#${tile}`} x="616" y="291.6" />
    <use href={`#${tile}`} x="-48" y="254" />
    {[[11, 254], [75, 275], [105, 287], [150, 269], [281, 306], [320, 291], [488, 306], [566, 277], [609, 285], [634, 310]].map(([x, y]) =>
      <use key={x} href={`#${tuft}`} transform={`translate(${x} ${y}) scale(3)`} />)}
    {[[34, 249], [118, 280], [508, 307], [594, 276]].map(([x, y], i) =>
      <use key={x} href={`#${flower}`} transform={`translate(${x} ${y}) scale(3.5)`} color={i % 2 ? "#FFD633" : "#F13226"} />)}
  </>;
}

function Particles() {
  const spark = "M0 0h1v1H0zM2 0h1v1H2zM1 1h1v1H1zM0 2h1v1H0zM2 2h1v1H2z";
  return <g fill="#BA34EE">
    <g className={styles.sparks}>
      <path transform="translate(238 47) scale(3)" d={spark} />
      <path d="M224 32h3v3h-3zM328 27h4v4h-4zM348 14h2v2h-2zM254 155h4v4h-4zM310 181h3v3h-3zM273 216h2v2h-2z" />
    </g>
    <g className={styles.sparks} fill="#E375FE">
      <path transform="translate(301 219) scale(2)" d={spark} />
      <path d="M248 21h4v4h-4zM315 12h3v3h-3zM320 60h3v3h-3zM229 62h3v3h-3zM278 87h3v3h-3zM265 191h3v3h-3zM318 153h2v2h-2z" />
    </g>
  </g>;
}

export function Meadow() {
  const shade = useId();
  return <svg className="absolute inset-0 h-full w-full" viewBox="0 0 654 360" shapeRendering="crispEdges" focusable="false">
    <defs>
      <linearGradient id={shade} x2="0" y2="1">
        <stop offset=".42" stopColor="#041739" stopOpacity="0" />
        <stop offset=".7" stopColor="#041739" />
      </linearGradient>
    </defs>
    <Sky />
    <Valley />
    <Terrace />
    <path d="M0 0H654V360H0z" fill={`url(#${shade})`} opacity="var(--night)" />
    <Particles />
  </svg>;
}
