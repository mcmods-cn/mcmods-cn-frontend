import { useId } from "react";
import { Pixels } from "./login-pixels";
import styles from "./login-pixel-scene.module.css";

function Sky() {
  const sky = useId();
  return <>
    <defs>
      <linearGradient id={sky} x2="0" y2="1">
        <stop stopColor="var(--zenith)" />
        <stop offset="1" stopColor="var(--horizon)" />
      </linearGradient>
    </defs>
    <path fill={`url(#${sky})`} d="M0 0h112v48H0z" />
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
      <path d="M-6 7H1V5h9v3H6v1H-6zM27 11h7V9h13v2h6v2H27zM57 4h10V3h9v2h-6v1H57zM101 11h5V9h12v4h-17z" />
      <path opacity=".55" d="M-6 9H6v1H-6zM27 13h26v1H27zM57 6h13v1H57zM101 13h17v1h-17z" />
    </g>
    <path className={styles.wisps} fill="var(--cloud)" opacity=".75"
      d="M-4 18h12v2H-4zM22 21h8v-1h5v2H22zM41 4h7v1h-7zM52 17h6v-1h6v2H52zM73 12h6v1h-6zM77 19h7v-1h13v1h7v2H77zM105 4h8v1h-8z" />
  </>;
}

function Valley() {
  const oak = useId();
  return <>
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
    <use href={`#${oak}`} transform="translate(4 41) scale(1.45)" />
    <use href={`#${oak}`} transform="translate(109 40) scale(1.48)" />
    <path fill="var(--meadow)" d="M0 40h10v2h9v1h14v2h13v1h22v-2h13v-2h13v-1h8v-2h10v12H0z" />
  </>;
}

export function GrassBlock() {
  return <Pixels palette={["#7BB736", "#67A029", "#8AC644", "#528825", "#866043", "#6E4E35", "#9A704F", "#7F7F7F", "#AB8059"]} rows={[
    "2002110220010200", "0011002001022102", "1100000101110010", "3110141131510113",
    "5311345355443115", "6453564464555344", "4645466844564674", "7544444655644545",
    "4446654447744686", "5646445564554444", "4544656644466545", "4664454445644556",
    "6455477444664454", "5466445685546464", "4456456444545447", "6544544664454654",
  ]} />;
}

function MeadowFloor() {
  const tile = useId();
  const tuft = useId();
  const flower = useId();
  return <>
    <defs>
      <g id={tile}>
        <path fill="#94C955" d="M0-2h16v2H0z" />
        <path fill="#B3D960" d="M2-2h3v1H2zM7-1h3v1H7zM13-2h1v1h-1z" />
        <GrassBlock />
      </g>
      <g id={tuft}>
        <path fill="#458224" d="M0 0v-3h-1v-2h1v1h1v2h1v-5h1v4h1v-1h2v1H5v3z" />
        <path fill="#A3CE45" d="M0-3h1v1H0zM2-7h1v3H2zM5-5h1v2H5z" />
      </g>
      <g id={flower}>
        <path fill="#467B24" d="M0 0v-3h-2v-2h1v1h1v-4h1v5h1v-2h2v1H3v2H1v2z" />
        <path fill="#96BF38" d="M0-7h1v3H0zM-3-5h2v1h-2zM2-5h2v1H2z" />
        <path fill="currentColor" d="M-2-8v-3h2v1h1v-1h2v3H2v1h-3v-1z" />
        <path fill="#FFF" opacity=".35" d="M-2-11h2v1h-2zM1-10h1v1H1z" />
        <path fill="#8A3011" opacity=".38" d="M-1-8h3v1h-3zM2-9h1v1H2z" />
      </g>
    </defs>
    <g transform="translate(-4 48.75) scale(.625)">
      {Array.from({ length: 12 }, (_, i) => <use key={i} href={`#${tile}`} x={i * 16} />)}
      <use href={`#${tile}`} y="-8" />
      <use href={`#${tile}`} x="176" y="-8" />
      {[[10, -8], [19, 0], [43, 0], [54, 0], [77, 0], [94, 0], [125, 0], [138, 0], [168, 0], [181, -8]].map(([x, y]) =>
        <use key={x} href={`#${tuft}`} x={x} y={y} />)}
      {[[23, 0], [51, 0], [98, 0], [134, 0], [173, 0]].map(([x, y], i) =>
        <use key={x} href={`#${flower}`} x={x} y={y} color={i % 2 ? "#FFD333" : "#E93222"} />)}
    </g>
    <path className="hidden dark:block" fill="#0B1C4B" opacity=".5" d="M0 38h112v20H0z" />
    <path fill="#203915" opacity=".47" d="M11 48h13v1.5H11zM35 48h11v1.5H35zM62 48h14v1.5H62zM84 48h17v1.5H84z" />
  </>;
}

export function Meadow() {
  return <>
    <Sky />
    <Valley />
    <MeadowFloor />
  </>;
}
