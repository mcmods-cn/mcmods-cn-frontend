import type { ReactNode } from "react";
import { GrassBlock } from "./login-meadow";
import { Pixels } from "./login-pixels";
import styles from "./login-pixel-scene.module.css";

function Pair({ children }: { children: ReactNode }) {
  return <>{children}<g transform="scale(-1 1)">{children}</g></>;
}

// The head is an 8 × 8 front plane. A short projection on the unlit side
// swaps sides as the character turns. The base texture continues behind the face.
function Head({ y, palette, rows, children }: {
  y: number; palette: string[]; rows: string[]; children: ReactNode;
}) {
  return <g transform={`translate(-4 ${y})`}>
    <g className={styles.head}>
      <g className={styles.nearSide}>
        <path fill={palette[0]} d="M0 0l-1.5-1h8L8 0z" />
        <path fill={palette[3]} d="M0 0l-1.5-1v8L0 8z" />
      </g>
      <g data-reverse="" className={styles.farSide}>
        <path fill={palette[0]} d="M0 0l1.5-1h8L8 0z" />
        <path fill={palette[3]} d="M8 0l1.5-1v8L8 8z" />
      </g>
      <g data-head=""><Pixels palette={palette} rows={rows} /></g>
      <g className={styles.face}>{children}</g>
    </g>
  </g>;
}

// Quarter-pixel coordinates allow a pupil to travel within a single row.
function Eyes({ y, socket, iris, tall = false }: { y: number; socket: string; iris: string; tall?: boolean }) {
  return <g transform={`translate(0 ${y}) scale(.25)`}>
    <path data-eyes="" fill={socket} d={tall ? "M4 0h8v8H4zM20 0h8v8h-8z" : "M4 0h8v4H4zM20 0h8v4h-8z"} />
    <g data-pupils="" className={styles.pupils}>
      <path fill={iris} d={tall ? "M6 2h4v4H6zM22 2h4v4h-4z" : "M6 1h4v2H6zM22 1h4v2h-4z"} />
    </g>
  </g>;
}

function BasaltGuardian() {
  return <g data-mob="guardian" transform="translate(18 0)">
    <g transform="scale(.5)">
      <path className={styles.sparks} fill="#9D38FF" d="M-20 28h2v2h-2zM17 14h1v1h-1zM-12 13h1v1h-1zM20 48h2v2h-2zM-16 63h1v1h-1zM16 73h2v2h-2z" />
      <path className={styles.sparks} fill="#DF8CFF" d="M-22 44h2v2h-2zM-18 19h1v1h-1zM14 25h2v2h-2zM22 36h1v1h-1zM-15 71h2v2h-2zM14 60h2v2h-2z" />
    </g>
    <Pair>
      <path fill="#242535" d="M1 28h3v21H1z" />
      <path fill="#131421" d="M1 28h3v3H1zM1 32h1v16H1zM2 39h2v2H2zM1 47h4v2H1z" />
      <path fill="#39384C" d="M3 32h1v4H3zM2 37h2v1H2zM3 43h1v4H3z" />
      <path fill="#726099" d="M2 38h2v1H2zM2 39h1v1H2z" />
    </Pair>
    <g className={styles.breathe}>
      <path fill="#20212F" d="M-4 15h8v14h-8z" />
      <path fill="#353449" d="M-6 16H6v4H-6zM-3 27h6v1h-6z" />
      <Pair>
        <path className={styles.lift} fill="#181925" d="M4 16h3v11H4z" />
      </Pair>
      <Head y={8} palette={["#696782", "#39394E", "#2C2C3E", "#202035", "#7658AC"]}
        rows={["11221110", "21322111", "31242112", "22111232", "32221121", "13221212", "23412221", "32323213"]}>
        <path fill="#11111A" d="M1 3h6v2H6v1H2V5H1z" />
        <path fill="#A373CC" d="M3 2h2v1H3zM3 6h2v1H3z" />
        <g transform="scale(.25)">
          <path data-eyes="" fill="#BA70FF" d="M8 12h16v8H8z" />
          <g data-pupils="" className={styles.pupils}>
            <path fill="#F0A8FF" d="M12 13h8v6h-8z" />
            <path fill="#FFF1FF" d="M14 13h4v6h-4z" />
          </g>
        </g>
      </Head>
      <g className={styles.carry}>
        <g transform="translate(-5 19) scale(.625)">
          <path fill="#A0CD51" d="M0 0l-2-2h16l2 2z" />
          <path fill="#577F28" d="M0 0l-2-2v16l2 2z" />
          <g data-grass-block=""><GrassBlock /></g>
        </g>
        <Pair>
          <path fill="#303043" d="M4 22h3v5H4z" />
          <path fill="#48465B" d="M4 22h3v1H4zM6 24h1v2H6z" />
          <path fill="#181925" d="M4 26h3v1H4zM4 24h1v1H4z" />
        </Pair>
      </g>
    </g>
  </g>;
}

function Archer() {
  return <g data-mob="archer" transform="translate(41 0)">
    <Pair>
      <path fill="#D9D9D9" d="M1 36h2v13H1z" />
      <path fill="#A5A7A8" d="M1 37h1v5H1zM1 43h2v1H1zM1 44h1v5H1z" />
      <path fill="#ECEBE4" d="M2 39h1v3H2zM1 48h2v1H1z" />
    </Pair>
    <g className={styles.breathe}>
      <path fill="#B5B5B5" d="M-1 24h2v13h-2z" />
      <path fill="#D0D0D0" d="M-4 25h8v2h-8zM-4 28h8v2h-8zM-3 31h6v2h-6zM-3 35h6v2h-6z" />
      <path fill="#F1EFE9" d="M-4 25h8v1h-8zM-3 28h6v1h-6zM-2 31h4v1h-4zM-2 35h4v1h-4z" />
      <path fill="#969B9B" d="M-4 26h2v1h-2zM-4 29h1v1h-1zM-3 32h1v1h-1zM-3 36h2v1h-2z" />
      <Pair>
        <g className={styles.sway}>
          <path fill="#D9D9D9" d="M4 25h3v2H4zM5 27h2v10H5z" />
          <path fill="#A2A5A6" d="M5 27h1v4H5zM5 31h2v1H5zM5 33h1v3H5z" />
          <path fill="#F2F0EB" d="M5 25h2v1H5zM6 29h1v2H6zM6 34h1v2H6z" />
        </g>
      </Pair>
      <g className={styles.sway}>
        <g data-bow="" transform="translate(5 26)">
          <path fill="#DCDCDC" d="M6 0h.5v18H6z" />
          <path fill="#6A4823" d="M5 0h2v1H6v1H5v2H4v2H3v6h1v2h1v2h1v1h1v1H5v-1H4v-2H3v-2H2v-2H1V7h1V5h1V3h1V1h1z" />
          <path fill="#8D6236" d="M5 1h1v1H5zM4 2h1v2H4zM3 4h1v2H3zM2 6h1v2H2zM3 12h1v2H3zM4 14h1v2H4zM5 16h1v1H5z" />
          <path fill="#4E3418" d="M1 8h2v3H1z" />
          <path fill="#E4E4E4" d="M0 9h2v2H0z" />
        </g>
      </g>
      <Head y={17} palette={["#ECECE7", "#D9D9D9", "#C7C7C7", "#A3A5A6", "#B8B8B8"]}
        rows={["20111001", "21101211", "41211110", "22111101", "12411211", "21114211", "42111120", "44221212"]}>
        <Eyes y={3} socket="#323232" iris="#85898A" tall />
        <path fill="#7A7A7A" d="M3 5h2v1H3z" />
        <path fill="#444" d="M1 6h6v1H1zM2 7h1v1H2zM5 7h1v1H5z" />
      </Head>
    </g>
  </g>;
}

function Walker() {
  return <g data-mob="walker" transform="translate(69 0)">
    <Pair>
      <path fill="#364961" d="M0 36h4v13H0z" />
      <path fill="#25344D" d="M0 37h4v2H1v3h2v1H1v4H0zM3 45h1v2H3z" />
      <path fill="#4B5D7B" d="M2 40h2v2H2zM1 43h2v2H1z" />
      <path fill="#5A5A5A" d="M0 47h4v2H0z" />
      <path fill="#34383D" d="M0 48h4v1H0z" />
    </Pair>
    <g className={styles.breathe}>
      <path fill="#078E8D" d="M-4 25h8v12h-8z" />
      <path fill="#0DA9A8" d="M-3 26h6v8H1v2h-4zM3 26h1v4H3z" />
      <path fill="#206D71" d="M-4 26h1v9h-1zM-2 31h1v3h-1zM1 34h1v3H1zM2 31h2v4H3v-2H2z" />
      <path fill="#38BDB6" d="M1 28h1v4H1zM-2 29h1v1h-1zM-1 34h1v2h-1z" />
      <path fill="#76D3C1" d="M-4 30h8v1h-8zM-4 32h8v1h-8z" />
      <path fill="#136E6C" d="M-3 36h2v2h-2zM0 36h1v1H0zM3 35h1v3H3z" />
      <path fill="#3F692F" d="M-2 25h4v2H0v1h-1v-1h-1z" />
      <Pair>
        <path fill="#069F9F" d="M4 25h4v5H4z" />
        <path fill="#087E7C" d="M4 26h1v4H4zM6 28h2v2H6z" />
        <path fill="#1ABDBD" d="M4 25h4v1H4z" />
      </Pair>
      <Head y={17} palette={["#80AA5D", "#5B8D41", "#4A7A33", "#345D27", "#689C4C"]}
        rows={["21411244", "43241410", "24112241", "21114124", "32111241", "12421112", "21411321", "33222112"]}>
        <path fill="#345827" d="M0 2h2v1H0zM2 3h1v1H2zM5 3h3v1H5z" />
        <Eyes y={4} socket="#162511" iris="#90AB62" />
        <path fill="#3B6328" d="M3 5h2v1H3z" />
        <path fill="#263D20" d="M2 6h4v1H2zM5 7h1v1H5z" />
      </Head>
      <g className={styles.arms}>
        <Pair>
          <g className={styles.sway}>
            <g className={styles.forearm}>
              <path fill="#416E2E" d="M4 28h4v8H4z" />
              <path fill="#57813A" d="M5 29h3v4H6v2H5z" />
              <path fill="#639344" d="M6 30h2v1H6zM5 32h2v1H5z" />
            </g>
            <g className={styles.hand}>
              <g data-hand="" transform="translate(4 33)">
                <Pixels palette={["#8BB864", "#709F51", "#5B8939", "#3E672A"]} rows={["1001", "2111", "3121", "2332"]} />
              </g>
            </g>
          </g>
        </Pair>
      </g>
    </g>
  </g>;
}

const moss = ["#B8DB7A", "#7DBD4D", "#529642", "#366F38", "#97CE60", "#45684D"];

function Mossback() {
  return <g data-mob="mossback" transform="translate(93 0)">
    <path fill="#366F38" d="M-5 42h10v2H-5z" />
    <Pair>
      <g data-foot="" transform="translate(4 42)">
        <Pixels palette={moss} rows={["3232", "2133", "3321", "2323", "5352", "3553"]} />
        <path fill="#1C2918" d="M0 5h1v1H0zM2 5h2v1H2z" />
      </g>
      <g data-foot="" transform="translate(.5 43)">
        <Pixels palette={moss} rows={["2132", "4113", "2011", "2122", "3231", "5355"]} />
        <path fill="#1C2918" d="M0 5h2v1H0zM3 5h1v1H3z" />
      </g>
    </Pair>
    <g className={styles.breathe}>
      <g transform="translate(-6 34)">
        <Pixels palette={moss} rows={[
          "023421242314", "142113231421", "321324321211", "214155552114", "123053550412",
          "221355555221", "432135353222", "121355553213", "213223332112",
        ]} />
      </g>
      <Head y={26} palette={moss}
        rows={["20144114", "31012421", "42411204", "13221321", "21104214", "32142123", "11210241", "32411122"]}>
        <Eyes y={3} socket="#18281B" iris="#87AB62" tall />
        <path fill="#658453" d="M2 5h4v3H2z" />
        <path fill="#99B877" d="M2 5h4v1H2z" />
        <path fill="#243A2C" d="M2 6h1v1H2zM5 6h1v1H5z" />
      </Head>
    </g>
  </g>;
}

export function Characters() {
  return <>
    <BasaltGuardian />
    <Archer />
    <Walker />
    <Mossback />
  </>;
}
