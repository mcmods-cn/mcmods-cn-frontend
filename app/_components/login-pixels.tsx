import type { ReactNode } from "react";
import styles from "./login-pixel-scene.module.css";

// Digits index a palette. A dot leaves the texel transparent (bow, flowers).
export type Texture = { palette: string[]; rows: string[] };

export function Pixels({ rows, palette }: Texture) {
  const paths = palette.map(() => "");
  rows.forEach((row, y) => {
    for (const run of row.matchAll(/(\d)\1*/g)) {
      const width = run[0].length;
      paths[Number(run[1])] += `M${run.index} ${y}h${width}v1h-${width}z`;
    }
  });
  return paths.map((d, index) => d && <path key={index} fill={palette[index]} d={d} />);
}

type Point = [number, number, number];
type Surface = "front" | "back" | "left" | "right" | "top" | "bottom";

// In model space 1em = one texel. The origin is at the feet, +Z towards the
// viewer. Limbs and heads pivot independently of the box centres.
export function at(x: number, y: number, z: number) {
  return `translate3d(${x}em, ${y}em, ${z}em)`;
}

export function Box({ size, center, skin, faces, children }: {
  size: Point;
  center: Point;
  skin: Texture;
  faces?: Partial<Record<Surface, Texture>>;
  children?: ReactNode;
}) {
  const [w, h, d] = size;
  function plane(side: Surface, width: number, height: number, depth: number, turn: string) {
    const texture = faces?.[side] ?? skin;
    // Rasterize at twice the logical size before projection. An opaque
    // undercoat and ~0.25px of bleed close both texel and face seams.
    return <svg data-face={side} className={styles.plane} focusable="false" shapeRendering="crispEdges"
      viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"
      style={{ width: `${width * 2}em`, height: `${height * 2}em`, backgroundColor: texture.palette[0],
        transform: `translate(-50%, -50%) ${turn} translateZ(${depth / 2}em) scale(${.5 + .045 / width}, ${.5 + .045 / height})` }}>
      <Pixels {...texture} />
      {side === "front" && children}
      {side !== "front" && <rect className={styles.light} width="100%" height="100%" />}
    </svg>;
  }

  return <div data-box={size.join(" ")} style={{ transform: at(...center) }}>
    {plane("front", w, h, d, "")}
    {plane("back", w, h, d, "rotateY(180deg)")}
    {plane("left", d, h, w, "rotateY(-90deg)")}
    {plane("right", d, h, w, "rotateY(90deg)")}
    {plane("top", w, d, h, "rotateX(90deg)")}
    {plane("bottom", w, d, h, "rotateX(-90deg)")}
  </div>;
}
