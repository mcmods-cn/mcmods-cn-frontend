import { useId } from "react";
import styles from "./login-pixel-scene.module.css";

function Sky() {
  return <>
    <g className="dark:hidden">
      <path fill="#83cbfa" d="M0 0h218v70H0z" />
      <path fill="#93d5fc" d="M0 12h218v58H0z" />
      <path fill="#a3dffe" d="M0 23h218v47H0z" />
      <path fill="#b9e9ff" d="M0 34h218v36H0z" />
      <path fill="#d5f5ff" d="M0 44h218v26H0z" />
      <path fill="#fff8dc" d="M0 55h218v15H0z" />
      <g transform="translate(176 19)">
        <path fill="#fff8bb" opacity=".2" d="M-9-14H9v3h3v3h3V8h-3v3H9v3H-9v-3h-3V8h-3V-8h3v-3h3z" />
        <path fill="#fffacd" opacity=".45" d="M-10-10h20v20h-20z" />
        <path fill="#ffdd78" d="M-7-7H7V7H-7z" />
        <path fill="#fff5a3" d="M-7-7H7V5H-7z" />
        <path fill="#fffedf" d="M-6-6H6V4H4v2H-6zM-1-13h2v3h-2zM-1 10h2v3h-2zM-13-1h3v2h-3zM10-1h3v2h-3zM-10-10h2v2h-2zM8 8h2v2H8zM8-10h2v2H8zM-10 8h2v2h-2z" />
      </g>
    </g>
    <g className="hidden dark:block">
      <path fill="#121c40" d="M0 0h218v70H0z" />
      <path fill="#1a2852" d="M0 12h218v58H0z" />
      <path fill="#253665" d="M0 23h218v47H0z" />
      <path fill="#39497c" d="M0 34h218v36H0z" />
      <path fill="#5e5e95" d="M0 44h218v26H0z" />
      <path fill="#a17da9" d="M0 55h218v15H0z" />
      <path fill="#bfdbfe" d="M8 6h1v1H8zM18 26h1v1h-1zM34 13h1v1h-1zM46 4h1v1h-1zM64 21h1v1h-1zM76 7h1v1h-1zM91 14h1v1h-1zM110 4h1v1h-1zM128 9h1v1h-1zM143 29h1v1h-1zM157 19h1v1h-1zM164 5h1v1h-1zM186 35h1v1h-1zM198 22h1v1h-1zM210 4h1v1h-1zM107 38h1v1h-1zM72 33h1v1h-1z" />
      <g className={styles.stars} fill="#fffadc">
        <path d="M26 6h1v1h1v1h-1v1h-1V8h-1V7h1zM60 10h1v1h1v1h-1v1h-1v-1h-1v-1h1zM100 21h1v1h1v1h-1v1h-1v-1h-1v-1h1zM148 7h1v1h1v1h-1v1h-1V9h-1V8h1zM201 12h1v1h1v1h-1v1h-1v-1h-1v-1h1z" />
        <path d="M4 24h1v1H4zM39 7h1v1h-1zM83 19h1v1h-1zM116 14h1v1h-1zM134 4h1v1h-1zM154 35h1v1h-1zM192 5h1v1h-1zM206 31h1v1h-1z" />
      </g>
      <g transform="translate(176 19)">
        <path fill="#a7d8ff" opacity=".09" d="M-9-13H8v3h3v3h3V7h-3v3H8v3H-9v-3h-3V7h-2V-7h2v-3h3z" />
        <path fill="#b4daff" opacity=".1" d="M-7-10H6v2h3V7H6v3H-7V7h-3V-7h3z" />
        <path fill="#abd9fa" d="M-5-8H1v2h-3v3h-1v4h2v2h5V2h3V1h1v4H6v2H3v1h-8V6h-2V4h-1v-9h1v-2h2z" />
        <path fill="#f1ffff" d="M-5-8H1v2h-3v3h-1v4h2v2h5V2h3V1h1v2H6v2H3v1h-7V4h-2V2h-1v-7h1v-2h1zM4-5h2v2H4z" />
      </g>
    </g>
    <g className={styles.clouds} fill="var(--cloud)">
      <path d="M-10 15H1v-3h6v-2h9v3h6v2h6v3h-38zM74 27h9v-3h7v-3h11v2h4v3h8v3H74zM193 33h5v-3h9v-3h11v9h-25z" />
      <path opacity=".6" d="M-6 18h29v2H-6zM79 29h28v2H79zM198 36h20v2h-20z" />
    </g>
    <g className={styles.wisps} fill="var(--cloud)" opacity=".72">
      <path d="M47 12h13V9h13v2h6v3H47zM122 18h9v-3h8v-3h9v4h6v4h-32zM116 22h11v1h-11zM181 27h14v2h-14zM12 34h8v-2h12v3H12zM63 36h10v2H63zM148 39h15v2h-15z" />
    </g>
  </>;
}

function Hills() {
  const fir = useId();
  return <>
    <defs>
      <g id={fir}>
        <path d="M-1 0h2v3h1v3h2v2H2v2h2v2h2v2H3v2h2v2h2v3H1v5h-2v-5h-6v-3h2v-2h2v-2h-3v-2h2v-2h2V8h-2V6h2V3h1z" />
        <path fill="#081f3e" opacity=".2" d="M0 4h2v2h2v2H2v2h2v2h2v2H3v2h2v2h2v3H0v-2h2v-2h-4v-2h2v-2h-3v-1h4V9H0z" />
      </g>
    </defs>
    <path fill="var(--ridge)" d="M0 48h9v-4h7v-3h8v5h6v4h9v6h9v-4h7v-5h7v-4h5v-4h9v4h4v4h6v6h9v5h13v-5h5v-6h5v-5h6v-5h4v-4h8v4h4v5h5v4h5v4h7v5h8v-5h7v-4h6v-4h6v-3h10v5h7v5h8v3h9v21H0z" />
    <path fill="var(--snow)" d="M57 47h5v-4h5v-4h9v4h4v4h3v3h-6v-2h-6v-3h-3v3h-6v2h-5zM115 47h3v-5h6v-5h4v-4h8v4h4v5h5v4h3v3h-5v-2h-5v-3h-5v-4h-4v4h-4v2h-4v3h-6zM175 46h3v-4h6v-3h10v5h3v2h-6v-2h-6v3h-4v2h-6z" />
    <path fill="var(--slope)" d="M0 41h6v4h6v6h7v3h9v6h12v4h20v-3h10v-5h5v-5h5v-3h8v5h6v3h6v5h9v3h12v-4h13v-4h10v-5h5v-3h6v-3h6v4h4v4h6v4h5v5h13v-4h6v-5h5v-5h8v-5h10v34H0z" />
    <path fill="var(--bank)" d="M0 56h8v-5h8v6h12v4h8v4h14v3h17v4h35v-3h11v-2h8v-3h10v-3h7v3h14v3h8v4h19v-4h12v-5h8v-5h9v-4h10v34H0z" />
    <g fill="var(--bank)">
      {[[19, 49], [27, 54], [55, 58], [61, 55], [66, 59], [105, 63], [115, 58], [126, 54], [150, 57], [155, 60], [172, 62], [186, 57], [197, 51]].map(([x, y]) =>
        <use key={x} href={`#${fir}`} transform={`translate(${x} ${y}) scale(.55)`} />)}
    </g>
    <path fill="var(--lake)" d="M0 73h218v16H0z" />
    <path fill="var(--glint)" d="M0 73h218v1H0zM37 77h31v1H37zM52 80h8v1h-8zM69 75h15v1H69zM113 78h16v1h-16zM147 75h23v1h-23zM157 79h16v1h-16zM168 82h17v1h-17zM195 76h15v1h-15z" />
    <g fill="var(--pine)">
      <use href={`#${fir}`} transform="translate(5 36) scale(1.85)" />
      <use href={`#${fir}`} transform="translate(17 59) scale(1.1)" />
      <use href={`#${fir}`} transform="translate(202 57) scale(1.15)" />
      <use href={`#${fir}`} transform="translate(216 38) scale(1.9)" />
      <path d="M0 67h12v5h9v4h12v3h11v3h18v4h90v-3h24v-3h12v-3h11v-4h8v-6h11v27H0z" />
    </g>
    <path fill="var(--meadow)" d="M0 76h15v4h8v2h9v2h18v3h38v-2h13v-2h21v2h12v2h32v-2h17v-2h12v-3h8v-4h15v20H0z" />
  </>;
}

// A block is 22 units wide. The carried block shares the meadow's top and seams.
export function GrassBlock() {
  return <>
    <path fill="#8B5E3C" d="M0 0h22v22H0z" />
    <path fill="#754D30" d="M0 6h22v4h-4v2h-3v-2h-4v3H8v-2H5v-1H3v3H0zM4 14h4v2h3v2H6v-1H4zM16 15h3v3h-3zM0 19h4v3H0zM12 20h5v2h-5z" />
    <path fill="#9D6E4A" d="M0 13h3v2H0zM4 10h2v2H4zM9 13h5v2H9zM13 17h2v2h-2zM18 11h3v3h-3zM4 19h3v2H4zM10 19h2v2h-2zM18 18h3v3h-3z" />
    <path fill="#633F26" d="M1 15h2v2H1zM7 12h2v2H7zM14 11h2v2h-2zM8 18h2v2H8zM19 15h2v3h-2zM21 6h1v16h-1z" />
    <path fill="#7D8489" d="M3 17h2v1H3zM11 11h2v2h-2zM16 18h2v2h-2z" />
    <path fill="#548A20" d="M0 0h22v8h-2v2h-3V8h-3V7h-2v2H8V7H6v3H3V8H0z" />
    <path fill="#6AA52B" d="M0 0h21v7h-2v2h-2V6h-4V5h-2v3H9V6H5v2H3V6H0z" />
    <path fill="#7BB736" d="M0 0h22v4h-3v2h-2V4h-2v1h-4V4H9v1H6V4H3v1H0z" />
    <path fill="#8CC844" d="M0 0h21v2h-5v1h-6V2H5v1H0zM3 4h3v1H3zM11 5h2v1h-2zM18 3h2v2h-2z" />
    <path fill="#b3e45f" d="M1 1h3v1H1zM6 3h2v1H6zM11 0h4v1h-4zM17 1h3v1h-3z" />
  </>;
}

function Turf() {
  const block = useId();
  const blades = useId();
  const flower = useId();
  return <>
    <defs>
      <g id={block}><GrassBlock /></g>
      <g id={blades}>
        <path fill="#397634" d="M0 0v-3h-1v-2h2v2h1v-4h1v5h1v-2h2v1H5v3z" />
        <path fill="#b4db53" d="M0-1v-2h1v2zM2-7h1v3H2zM5-5h1v2H5z" />
      </g>
      <g id={flower}>
        <path fill="#285d35" d="M0 0v-3h-2v-2h2v-4h1v5h1v-2h2v2H3v1H1v3z" />
        <path fill="#98d33a" d="M-3-6h2v1h-2zM2-6h2v1H2zM0-7h1v4H0z" />
        <path fill="currentColor" d="M-2-11h2v1h1v-1h2v4H2v1h-3v-1h-1z" />
        <path fill="#fff4a1" d="M-1-10h1v2h-1zM1-9h1v1H1z" />
        <path fill="#a13320" opacity=".45" d="M-1-7h3v1h-3zM2-8h1v1H2z" />
      </g>
    </defs>
    <g>
      {Array.from({ length: 10 }, (_, index) =>
        <use key={index} href={`#${block}`} x={index * 22} y={90} />)}
      <path fill="#548a20" d="M16 96h6v3h-2v2h-4zM68 97h4v4h-2v-1h-2zM100 96h6v2h-3v2h-3zM150 96h6v4h-2v-2h-4zM192 97h3v4h-3z" />
      <path fill="#6aa52b" d="M13 94h6v4h-2v1h-2v-2h-2zM68 94h3v5h-3zM101 95h4v2h-4zM151 94h5v3h-5zM190 95h4v4h-2v-2h-2z" />
      <path fill="#633f26" d="M14 106h4v2h-4zM51 103h3v3h-3zM69 108h5v2h-5zM92 106h5v2h-5zM128 102h3v3h-3zM166 107h4v2h-4zM196 107h4v2h-4z" />
      <path fill="#7d8489" d="M32 105h3v2h-3zM81 102h3v2h-3zM117 108h2v2h-2zM144 104h4v2h-4zM210 106h3v2h-3z" />
      <path fill="#b1dd52" d="M0 88h31v1h9v-1h41v1h32v-1h18v1h24v-1h26v1h22v-1h15v3H0z" />
      <path fill="#95c941" d="M0 89h13v2H0zM21 90h14v1H21zM53 90h10v1H53zM66 89h9v1h-9zM93 89h20v2H93zM130 90h22v1h-22zM154 89h13v1h-13zM183 89h8v1h-8zM205 89h13v1h-13z" />
      <g className="hidden dark:block">
        <path fill="#163161" opacity=".42" d="M0 88h218v24H0z" />
        <path fill="#9ae8b1" opacity=".6" d="M0 89h16v1H0zM51 91h16v1H51zM96 90h23v1H96zM150 89h19v1h-19zM192 91h11v1h-11z" />
      </g>
      {[[2, 91], [15, 92], [27, 90], [56, 90], [68, 92], [98, 90], [112, 92], [145, 90], [159, 91], [169, 90], [194, 92], [211, 90]].map(([x, y]) =>
        <use key={x} href={`#${blades}`} x={x} y={y} />)}
      {[[10, 91], [64, 92], [117, 90], [154, 92], [204, 91]].map(([x, y], index) =>
        <use key={x} href={`#${flower}`} x={x} y={y} color={index % 2 ? "#ffc01b" : "#ed4339"} />)}
      <path fill="#1d3d2f" opacity=".45" d="M25 91h31v1h4v2H29v-1h-4zM73 91h26v1h4v2H77v-1h-4zM118 91h28v1h5v2h-29v-1h-4zM164 91h30v1h4v2h-30v-1h-4z" />
    </g>
  </>;
}

export function Meadow() {
  return <>
    <Sky />
    <Hills />
    <Turf />
  </>;
}
