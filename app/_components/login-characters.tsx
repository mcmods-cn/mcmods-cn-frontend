import type { ReactNode } from "react";
import { at, Box, Pixels } from "./login-pixels";
import {
  arm, boneLimb, bow, creeperTorso, enderLimb, enderTorso, grass, hand, heads,
  ribs, shirt, soil, spine, toes, trousers,
} from "./login-textures";
import styles from "./login-pixel-scene.module.css";

type Mob = keyof typeof heads;
const sides = [-1, 1] as const;
const eyes = {
  enderman: { row: 4, width: 3, height: 1, socket: "#E28BFF", pupil: "#CC00FA" },
  skeleton: { row: 4, width: 2, height: 1, socket: "#262626", pupil: "#101010" },
  zombie: { row: 4, width: 2, height: 1, socket: "#121B0E", pupil: "#020602" },
  creeper: { row: 2, width: 2, height: 2, socket: "#0B0F0A", pupil: "#000000" },
};

function Head({ name, y }: { name: Mob; y: number }) {
  const { front, side, top } = heads[name];
  const { row, width, height, socket, pupil } = eyes[name];
  const starts = [3 - width, 5];
  return <div style={{ transform: at(0, y, 0) }}>
    <div data-head="" className={styles.head}>
      <Box center={[0, 0, 0]} size={[8, 8, 8]} skin={side} faces={{ front, top }}>
        <g data-eyes="" fill={socket}>
          {starts.map(x => <rect key={x} x={x} y={row} width={width} height={height} />)}
        </g>
        <g data-pupils="" fill={pupil} className={styles.pupils}>
          {starts.map(x => <rect key={x} x={x + (width - 1) / 2} y={row + height * .125}
            width="1" height={height * .75} />)}
        </g>
      </Box>
    </div>
  </div>;
}

// Each friend has its own perspective, so even the two outside heads can
// turn toward the form without the camera skewing the far side of the face.
function Friend({ name, children }: { name: Mob; children: ReactNode }) {
  return <div data-mob={name} className={styles.camera}>
    <div data-lean="" className={styles.lean}>
      <div data-body="" className={styles.body}>{children}</div>
    </div>
  </div>;
}

function Enderman() {
  return <Friend name="enderman">
    {sides.map(sign => <Box key={sign} size={[2, 30, 2]} center={[sign * 2, -15, 0]} skin={enderLimb} />)}
    <div className={styles.breathe}>
      <Box size={[8, 12, 4]} center={[0, -36, 0]} skin={enderTorso} />
      <Head name="enderman" y={-46} />
      <div style={{ transform: at(0, -41, 0) }}>
        <div className={styles.carry}>
          {/* Bend each 30-texel arm around the block. Both arms pivot with
              the grip at the shoulders while the block stays level. */}
          {sides.map(sign => <div key={sign} data-arm={sign}
            style={{ transform: `${at(sign * 4.9, 0, 0)} rotateZ(${-sign * 2.5}deg)` }}>
            <Box size={[2, 13, 2]} center={[0, 6.5, 0]} skin={enderLimb} />
            <div style={{ transform: `${at(0, 13, 0)} rotateX(116deg)` }}>
              <Box size={[2, 17, 2]} center={[0, 8.5, 0]} skin={enderLimb} />
            </div>
          </div>)}
          <div style={{ transform: at(0, 5.25, 10.5) }}>
            <div data-grass-block="" className={styles.block}>
              <Box size={[16, 16, 16]} center={[0, 0, 0]} skin={soil} faces={{ top: grass }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  </Friend>;
}

function Skeleton() {
  return <Friend name="skeleton">
    {sides.map(sign => <Box key={sign} size={[2, 12, 2]} center={[sign * 2, -6, 0]} skin={boneLimb} />)}
    <div className={styles.breathe}>
      <Head name="skeleton" y={-28} />
      <div data-ribs="">
        <Box size={[2, 12, 2]} center={[0, -18, -.8]} skin={spine} />
        <Box size={[8, 2, 4]} center={[0, -23, 0]} skin={ribs} />
        <Box size={[8, 2, 4]} center={[0, -13, 0]} skin={ribs} />
        {[-20.5, -18].map(y => <div key={y} style={{ transform: at(0, y, 0) }}>
          <Box size={[8, 1.5, 1]} center={[0, 0, 1.5]} skin={ribs} />
          <Box size={[8, 1.5, 1]} center={[0, 0, -1.5]} skin={spine} />
          {sides.map(sign => <Box key={sign} size={[1, 1.5, 2]} center={[sign * 3.5, 0, 0]} skin={ribs} />)}
        </div>)}
      </div>
      {sides.map(sign => <div key={sign} data-arm={sign}
        style={{ transform: `${at(sign * 5, -23, 0)} rotateZ(${-sign * 14}deg) rotateX(${sign < 0 ? 26 : 2}deg)` }}>
        <Box size={[2, 12, 2]} center={[0, 5, 0]} skin={boneLimb} />
        {sign < 0 && <svg data-bow="" className={styles.bow} viewBox="0 0 16 16" shapeRendering="crispEdges" focusable="false">
          <Pixels {...bow} />
        </svg>}
      </div>)}
    </div>
  </Friend>;
}

function Zombie() {
  return <Friend name="zombie">
    {sides.map(sign => <Box key={sign} size={[4, 12, 4]} center={[sign * 2, -6, 0]} skin={trousers} />)}
    <div className={styles.breathe}>
      <Box size={[8, 12, 4]} center={[0, -18, 0]} skin={shirt} />
      <Head name="zombie" y={-28} />
      {sides.map(sign => <div key={sign} style={{ transform: at(sign * 6, -22, 0) }}>
        <div data-arm={sign} className={styles.reach}>
          <Box size={[4, 12, 4]} center={[0, 4, 0]} skin={arm} faces={{ bottom: hand }} />
        </div>
      </div>)}
    </div>
  </Friend>;
}

function Creeper() {
  return <Friend name="creeper">
    {/* Stagger the two tracks just enough to separate the front toes. */}
    {sides.flatMap(z => sides.map(x =>
      <div key={`${x} ${z}`} data-foot={`${x} ${z}`} style={{ transform: at(x * 2.27, -3, z * 3.6 + x * .32) }}>
        <Box size={[4, 6, 4]} center={[0, 0, 0]} skin={toes[x === z ? 0 : 1]}
          faces={{ top: heads.creeper.top }} />
      </div>))}
    <div className={styles.breathe}>
      <Box size={[8, 12, 4]} center={[0, -12, 0]} skin={creeperTorso} />
      <Head name="creeper" y={-22} />
    </div>
  </Friend>;
}

export function Characters() {
  return <>
    <Enderman />
    <Skeleton />
    <Zombie />
    <Creeper />
  </>;
}
