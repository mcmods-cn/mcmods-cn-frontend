import type { ReactNode } from "react";
import { GrassBlock } from "./login-meadow";
import styles from "./login-pixel-scene.module.css";

// Each character draws in local coordinates, centred on x=0 with feet at y=92.
function Pair({ children }: { children: ReactNode }) {
  return <>{children}<g transform="scale(-1 1)">{children}</g></>;
}

function Eyes({ y, iris, glow = false }: { y: number; iris: string; glow?: boolean }) {
  return <g transform={`translate(0 ${y})`}>
    {glow && <path fill="#c04bff" opacity=".45" d="M-11-4h9v8h-9zM2-4h9v8H2z" />}
    <path data-eyes="" fill={glow ? "#f5a3ff" : "#162032"} d="M-10-3h7v6h-7zM3-3h7v6H3z" />
    <g data-pupils="" className={styles.pupils}>
      <path fill={iris} d="M-8-1.5h3v3h-3zM5-1.5h3v3H5z" />
      <path fill="#fff" d="M-8-1.5h2v2h-2zM5-1.5h2v2H5z" />
    </g>
  </g>;
}

function NightCat() {
  return <g data-mob="night-cat" transform="translate(43 0)">
    <g fill="#cb56ef">
      <path className={styles.sparks} d="M-24 39h2v2h-2zM-19 24h1v1h1v1h-1v1h-1v-1h-1v-1h1zM19 48h2v2h-2zM23 32h1v1h1v1h-1v1h-1v-1h-1v-1h1zM-20 62h1v1h-1z" />
      <path className={styles.sparks} fill="#9543ef" d="M-20 48h1v1h1v1h-1v1h-1v-1h-1v-1h1zM-26 54h2v2h-2zM-22 33h1v1h-1zM19 23h2v2h-2zM25 54h1v1h-1zM21 65h2v2h-2z" />
    </g>
    <g className={styles.lean}>
      {/* Curled tail, boots and a split cape. */}
      <path fill="#14161a" d="M-5 79h-10v-2h-4v-4h-2v-7h-2v-3h-4v2h-2v7h2v5h2v4h4v3h5v2h11z" />
      <path fill="#514374" d="M-28 66h6v4h-6zM-26 73h6v3h-6zM-17 81h8v2h-8z" />
      <path fill="#c589fc" d="M-27 64h4v4h-4zM-26 73h2v2h-2z" />
      <Pair>
        <path fill="#14161a" d="M2 67h7v19h2v2h1v4H2z" />
        <path fill="#282c36" d="M4 74h4v13H4zM5 88h5v2H5z" />
        <path fill="#8055ae" d="M3 83h5v2H3z" />
        <path className="hidden dark:block" fill="#7664a1" d="M8 78h1v8H8zM10 88h2v1h-2z" />
      </Pair>
      <g className={styles.breathe}>
        <path fill="#241936" d="M-10 47h20v8h2v9h2v8h2v7h-7v-2H5v-3H-6v3h-4v2h-6v-7h2v-9h2v-9h2z" />
        <path fill="#6546a1" d="M-14 67h3v7h-4v-3h1zM11 63h2v8h2v6h-4zM-7 67H7v7H-7z" />
        <path fill="#1e2128" d="M-9 44H9v26H-9z" />
        <path fill="#443663" d="M-6 48H6v15H3v4h-6v-4h-3z" />
        <path fill="#aa77ea" d="M-10 45h20v5H6v2H-6v-2h-4z" />
        <path fill="#f7bb50" d="M-2 49h4v2h2v4H2v2h-4v-2h-2v-4h2zM-1 61h2v2h-2zM-1 66h2v2h-2z" />
        <path fill="#ffefaa" d="M-1 51h2v3h-2z" />
        <g className={styles.head}>
          <path fill="#14161a" d="M-15 15h4v2h3v3h3v2H5v-2h3v-3h3v-2h4v16h1v10h-3v3h-3v2H6v2H-6v-2h-5v-2h-3v-3h-2V30h1z" />
          <path fill="#282c36" d="M-14 16h3v3h3v3h4v2H6v-2h3v-3h3v-3h2v12H9v-2H4v2H-7v2h-7zM-15 34h2v6h3v2h-4v-2h-1zM11 37h4v4h-2v2h-2z" />
          <path fill="#534b77" d="M-15 15h4v2h-3v10h-1zM11 15h4v12h-1V17h-3zM-8 23H6v1H-8z" />
          <path className="hidden dark:block" fill="#a48dce" d="M11 15h4v11h-1V16h-3zM15 31h1v8h-1zM-15 15h4v1h-4zM-5 22H5v1H-5z" />
          <Pair>
            <path fill="#b777df" d="M9 24v-2h2v-2h2v6h-2v-2z" />
            <path fill="#665681" d="M8 30h3v1H8zM13 39h5v1h-5zM13 42h4v1h-4z" />
          </Pair>
          <path fill="#ffc96c" d="M-1 25h2v2h2v2H1v2h-2v-2h-2v-2h2z" />
          <path fill="#fff5d3" d="M-1 27h2v2h-2z" />
          <g className={styles.face}>
            <Eyes y={36} glow iris="#b23aee" />
            <path fill="#ed9fc9" d="M-2 39h4v1H1v1h-2v-1h-1z" />
            <path fill="#b49ecb" d="M-1 41h2v1h2v1H1v-1h-2v1h-2v-1h2z" />
          </g>
        </g>
        <g className={styles.catArms}>
          <Pair>
            <path fill="#14161a" d="M9 48h5v4h2v11H9z" />
            <path fill="#363249" d="M11 49h2v5h2v6h-3v-6h-1z" />
          </Pair>
        </g>
        <g data-grass-block="" className={styles.block}>
          <path fill="#352933" d="M-12 49h24v24h-24z" />
          <g transform="translate(-11 50)"><GrassBlock /></g>
          <path fill="#fff6b8" opacity=".45" d="M-11 50h22v2h-22z" />
          <path fill="#4e2642" opacity=".28" d="M8 52h3v20H8z" />
          <Pair>
            <path fill="#14161a" d="M10 59h6v2h1v6h-2v2H9v-2H8v-6h2z" />
            <path fill="#363249" d="M10 60h5v2h1v3h-3v-2H9v-2h1z" />
            <path fill="#b9aacd" d="M9 62h2v1H9zM9 65h2v1H9z" />
          </Pair>
        </g>
      </g>
    </g>
  </g>;
}

function Tinker() {
  return <g data-mob="tinker" transform="translate(134 0)">
    <g className={styles.lean}>
      <Pair>
        <path fill="#242b50" d="M1 72h9v15h2v5H1z" />
        <path fill="#3e4591" d="M2 75h7v11H2z" />
        <path fill="#5a68b7" d="M3 79h4v3H3zM2 84h7v2H2z" />
        <path fill="#895339" d="M2 87h7v1h2v2H2z" />
        <path fill="#cf8950" d="M7 88h3v1H7z" />
      </Pair>
      <g className={styles.breathe}>
        <path fill="#144052" d="M-10 56h20v2h4v2h2v8h-6v9h-20v-9h-6v-8h2v-2h4z" />
        <path fill="#25868b" d="M-9 57h18v2h4v2h2v5H8v8H-8v-8h-7v-5h2v-2h4z" />
        <path fill="#2fa3a8" d="M-12 60h24v5H6v7H-6v-7h-8v-4h2z" />
        <path fill="#72ded2" d="M-13 61h4v2h-4zM10 61h3v2h-3zM-4 61h8v2h-8z" />
        <path fill="#2f3779" d="M-9 58h4v8H5v-8h4v17h-18z" />
        <path fill="#5059a8" d="M-8 59h2v7h-2zM6 59h2v7H6zM-7 67H7v6H-7z" />
        <path fill="#343b75" d="M-4 68h8v4h-8z" />
        <path fill="#ffcc67" d="M-8 64h2v2h-2zM6 64h2v2H6zM-2 69h4v1h-4z" />
        <g className={styles.head}>
          <Pair>
            <path fill="#214337" d="M11 45h4v-2h5v6h-2v3h-3v2h-4z" />
            <path fill="#8bc85c" d="M12 46h4v-2h3v4h-2v3h-3v2h-2z" />
            <path fill="#c78b54" d="M13 48h2v-1h3v1h-2v2h-3z" />
          </Pair>
          <path fill="#173b38" d="M-11 36h22v2h3v15h-2v3H9v3H-9v-2h-3v-3h-2V39h3z" />
          <path fill="#4b7835" d="M-11 39h22v2h2v12h-2v2H8v3H-8v-2h-3v-3h-2V41h2z" />
          <path fill="#5d8f44" d="M-10 41h20v2h2v9H9v3H6v2H-8v-2h-3V44h1z" />
          <path fill="#6fa154" d="M-12 43h21v9H6v2H-9v-2h-3z" />
          <path fill="#9ecb60" d="M-12 44h3v2h-3zM-3 44h6v2h-6zM-10 52h3v1h-3zM8 52h3v1H8z" />
          <g className={styles.face}>
            <path fill="#284e36" d="M-11 45h6v1h-6zM5 45h6v1H5z" />
            <Eyes y={49} iris="#ffdc68" />
            <path fill="#417736" d="M-2 49h4v1h1v3h-6v-3h1z" />
            <path fill="#a5cd58" d="M-2 49h4v2h-4z" />
            <path fill="#23372d" d="M-5 54H5v2H-5z" />
            <path fill="#fff5ce" d="M-6 52h1v1h1v2h-2zM5 52h1v3H4v-2h1z" />
          </g>
          {/* Windswept hair and brass goggles. */}
          <path fill="#143b3b" d="M-13 42v-7h3v-2h3v-3h5v2h5v-2h7v3H8v2h5v3h2v7h-4v-3z" />
          <path fill="#177263" d="M-12 39v-3h3v-2h4v-2h2v2h8v-2h3v2H6v2h5v2H4v2h-8v-2h-5v2z" />
          <path fill="#369678" d="M-8 35h5v1h-5zM0 35h5v2H0z" />
          <path fill="#593418" d="M-14 39h28v4h-28z" />
          <Pair>
            <path fill="#5c3624" d="M3 36h7v2h2v5h-2v2H3v-2H1v-5h2z" />
            <path fill="#f0a439" d="M3 37h7v2h1v3h-1v2H3v-2H2v-3h1z" />
            <path fill="#ffdc7b" d="M3 37h6v1H3zM2 39h1v3H2z" />
            <path fill="#295067" d="M4 38h5v5H4z" />
            <path fill="#72c5cc" d="M4 38h3v2H6v1H4z" />
            <path fill="#f6fcdf" d="M4 38h2v1H4z" />
          </Pair>
        </g>
        <Pair>
          <g className={styles.elbow}>
            <path fill="#173b38" d="M9 60h7v11H9z" />
            <path fill="#4b7835" d="M10 62h5v8h-5z" />
            <path fill="#82b24f" d="M10 62h3v8h-3z" />
            <path fill="#2fa3a8" d="M9 60h6v3H9z" />
          </g>
          <g data-hand="" className={styles.hand}>
            <path fill="#204032" d="M7 65h10v2h1v8h-2v1H7v-2H6v-7h1z" />
            <path fill="#4b7835" d="M8 66h8v2h1v6H8v-1H7v-5h1z" />
            <path fill="#6fa154" d="M8 66h7v2h1v4H7v-4h1z" />
            <path fill="#99c961" d="M8 66h7v2H8zM7 69h2v2H7z" />
            <path fill="#416838" d="M10 71h1v3h-1zM13 71h1v3h-1z" />
          </g>
        </Pair>
      </g>
    </g>
  </g>;
}

function BoneArcher() {
  return <g data-mob="archer" transform="translate(86 0)">
    <g className={styles.lean}>
      <Pair>
        <path fill="#384252" d="M3 71h5v9h1v5H8v3h3v4H2v-5h1v-2H2v-5h1z" />
        <path fill="#d5d5cb" d="M4 74h3v6H4zM3 81h5v3H3zM4 85h3v4h3v2H3v-2h1z" />
        <path fill="#fff8e7" d="M4 74h2v5H4zM3 81h3v2H3zM4 85h2v4H4z" />
      </Pair>
      <g className={styles.breathe}>
        {/* Bent bow and taut string. */}
        <g data-bow="">
          <path fill="#fff4cd" d="M21 53h1v31h-1z" />
          <path fill="#573224" d="M20 51h3v4h-3v3h-2v3h-2v15h2v3h2v3h3v4h-4v-2h-2v-3h-2v-3h-2v-3h-1V62h1v-3h2v-3h2v-3h3z" />
          <path fill="#c7813b" d="M19 54h2v1h-2v3h-2v3h-2v15h2v3h2v3h2v1h-3v-3h-2v-3h-2v-3h-1V63h1v-3h2v-3h2v-3z" />
          <path fill="#ffe187" d="M20 52h2v2h-2zM20 83h2v2h-2zM13 63h3v2h-3zM13 72h3v2h-3z" />
        </g>
        <path fill="#354252" d="M-10 55h20v5h2v6h4v6H9v-3H7v-6H2v6h6v6H-8v-6h6v-6h-5v7h-1v5h-6v-7h1v-9h3z" />
        <path fill="#deded6" d="M-12 60h4v7h-4zM-13 68h4v6h-4zM8 59h3v8H8zM10 67h5v4h-5zM-2 55h4v15h-4zM-7 70H7v4H-7z" />
        <path fill="#fff9e9" d="M-12 60h2v6h-2zM-13 69h2v4h-2zM9 62h2v4H9zM10 67h5v2h-5zM-1 61h2v8h-2z" />
        <path fill="#495564" d="M-8 57H8v10H-8z" />
        <path fill="#f5f1df" d="M-1 58h2v11h-2zM-7 58H7v2H-7zM-7 61H7v2H-7zM-6 64H6v2H-6z" />
        <path fill="#a5acb5" d="M-7 60h2v2h-2zM5 60h2v2H5zM-2 71h4v3h-4z" />
        <path fill="#9a3426" d="M-8 52h17v6H-5v3h-4v2h-6v-3h-3v-4h9z" />
        <path fill="#f45637" d="M-10 53H9v3H-6v2h-4v3h-4v-2h-3v-2h5v-2h2z" />
        <path fill="#ffa063" d="M-7 54h11v1H-7zM-13 57h3v2h-3z" />
        <g className={styles.back}>
          <path fill="#663927" d="M-8 68h3v-3h3v-3h3v-3h3v-3h3v-3h4v6H8v3H5v3H2v3h-3v3h-3v3h-4z" />
          <path fill="#ebaa55" d="M-6 68h3v-3h3v-3h3v-3h3v-3h2v4H5v3H2v3h-3v3h-3v2h-2z" />
        </g>
        <g className={styles.head}>
          <path fill="#414b5e" d="M-10 28h19v2h4v3h2v14h-2v3h-4v5H-9v-5h-4v-3h-2V33h2v-3h3z" />
          <path fill="#abb5c1" d="M-10 29H9v2h3v3h2v12h-2v3H8v5H-8v-6h-4v-2h-2V34h2v-3h2z" />
          <path fill="#f7f4e4" d="M-9 29H7v2h4v3h1v11H7v3H-8v-2h-5V33h2v-2h2z" />
          <path fill="#fffefa" d="M-11 32h3v-2H4v2H-6v2h-5z" />
          <g className={styles.face}>
            <path fill="#c1c6c3" d="M4 29h2v4H3v3H2v-4h2zM-12 37h9v1h-9zM3 37h9v1H3zM-12 45h4v2h-4zM8 45h4v2H8z" />
            <Eyes y={41} iris="#f8eabd" />
            <path fill="#394150" d="M-1 44h2v1h1v2h-4v-2h1zM-8 49H8v3H-8z" />
            <path fill="#fff7df" d="M-7 48h3v3h-3zM-3 48h2v3h-2zM1 48h2v3H1zM4 48h3v3H4zM-7 52H7v1H-7z" />
          </g>
          <g className={styles.back}>
            <path fill="#ced2cc" d="M-12 35h3v8h-2v3h-2V36h1zM3 44h4v2h4v1H8v2H4v-1h-5v-2h4zM-6 30h2v3h2v1h-3v-2h-1z" />
            <path fill="#a3aeb9" d="M4 32h1v3H3v3H1v-1h1v-3h2zM-8 46h2v3H5v2H-8z" />
            <path fill="#8c312b" d="M-8 50H8v3H-8zM4 49h6v6H4z" />
            <path fill="#ff6543" d="M-7 50H8v2H-7zM5 49h4v4H5z" />
          </g>
        </g>
      </g>
    </g>
  </g>;
}

function Sprout() {
  return <g data-mob="sprout" transform="translate(180 0)">
    <g className={styles.lean}>
      <Pair>
        <path fill="#153e34" d="M3 80h11v10h-4v2H2V82h1z" />
        <path fill="#2e7225" d="M10 83h3v6h-3z" />
        <path fill="#68bd56" d="M3 84h6v6H3z" />
        <path fill="#b2e783" d="M4 89h2v2H4zM7 89h2v2H7z" />
      </Pair>
      <g className={styles.breathe}>
        <path fill="#184231" d="M-12 65h24v8h3v11h-4v3H-9v-2h-6V73h3z" />
        <path fill="#408e34" d="M-11 68h22v6h3v9H9v2H-9v-2h-5v-9h3z" />
        <path fill="#53a845" d="M-11 72H7v4h4v6H8v3H-8v-3h-5v-6h2z" />
        <path fill="#7ccd67" d="M-13 77h3v3h-3zM8 80h4v2H8zM-9 81h2v2h-2z" />
        <g className={styles.face}>
          <path fill="#d5ef94" d="M-6 75H6v3h2v5H5v2H-5v-2h-3v-5h2z" />
          <path fill="#a9cd63" d="M-4 78h2v2h-2zM2 78h2v2H2zM-1 81h2v2h-2z" />
        </g>
        <g className={styles.back}>
          <path fill="#184231" d="M-6 74H4v2h3v3h2v5H6v2H-5v-2h-3v-7h2z" />
          <path fill="#85d64e" d="M-5 75h8v2h3v3h1v3H5v2h-9v-2h-3v-5h2z" />
          <path fill="#408e34" d="M-4 78h6v2H0v2h5v1h-8v-2h-1z" />
          <path fill="#d5ef94" d="M-5 76h6v1h-6zM-6 78h2v3h-2z" />
        </g>
        <g className={styles.head}>
          {/* Two leaf ears and a flowering shoot. */}
          <path fill="#164a32" d="M-4 49v-3h-5v-2h-3v-5h7v2h3v2h2v-4h3v4h3v-2h5v4H9v2H4v4z" />
          <path fill="#a5db49" d="M-11 40h5v2h3v3h-5v-2h-3zM3 44h4v-2h3v2H8v2H3z" />
          <path fill="#ffe059" d="M0 34h4v2h3v4H4v2H0v-2h-3v-4h3z" />
          <path fill="#fffdd7" d="M0 34h3v2H0zM-3 36h2v3h-2zM5 36h2v2H5z" />
          <path fill="#ff892b" d="M0 37h4v3H0z" />
          <path fill="#153e34" d="M-10 48h20v2h4v3h3v14h-2v4h-4v3H6v2H-6v-2h-6v-3h-3v-4h-2V53h3v-3h4z" />
          <path fill="#2e7225" d="M-10 49h20v2h3v3h3v12h-2v4h-4v3H6v2H-6v-2h-5v-3h-3v-4h-2V54h3v-3h3z" />
          <path fill="#53a845" d="M-9 49H8v3h5v3h2v10h-2v4h-3v3H4v2H-6v-2h-5v-3h-3v-3h-2V54h3v-3h4z" />
          <path fill="#68bd56" d="M-10 51H8v2h4v5h2v5h-2v5H7v2H-7v-2h-6v-5h-2v-8h2v-2h3z" />
          <path fill="#7ccd67" d="M-13 53h4v-3h5v2h5v3h-4v2h-4v-2h-6zM3 51h4v3H3zM9 54h3v3H9zM-15 58h3v3h-3zM-4 62h2v3h-2zM5 68h3v2H5z" />
          <path fill="#acdf6d" d="M-9 50h5v1h-5zM-12 52h4v2h-4zM-15 55h3v2h-3z" />
          <path fill="#408e34" d="M-16 62h3v4h-3zM12 58h3v3h-3zM10 66h3v2h-3zM6 56h2v2H6zM-7 70h2v3h-2zM-1 55h3v2h-3z" />
          <g className={styles.face}>
            <Eyes y={62} iris="#c1ffb4" />
            <path fill="#163c38" d="M-2 65h4v1H1v2h2v1H1v-1h-2v1h-2v-1h2v-2h-1z" />
            <path fill="#ffa292" d="M-12 66h5v2h-5zM7 66h5v2H7z" />
          </g>
          <g className={styles.back}>
            <path fill="#408e34" d="M-10 57h3v3h-3zM-3 59h5v3h-5zM6 62h6v3H6zM2 68h3v3H2zM-12 65h4v2h-4z" />
            <path fill="#93d865" d="M-6 62h5v2h-5zM2 57h3v3H2zM-8 67h3v2h-3z" />
            <g data-sweat="">
              <path fill="#21658a" d="M13 45h3v3h2v3h1v5h-2v2h-5v-2h-2v-5h1v-3h2z" />
              <path fill="#87e5fc" d="M14 46h1v3h2v3h1v3h-2v2h-3v-2h-2v-3h1v-2h2z" />
              <path fill="#fff" d="M13 51h2v2h-2v2h-1v-3h1z" />
            </g>
          </g>
        </g>
      </g>
    </g>
  </g>;
}

export function Characters() {
  return <>
    <NightCat />
    <BoneArcher />
    <Tinker />
    <Sprout />
  </>;
}
