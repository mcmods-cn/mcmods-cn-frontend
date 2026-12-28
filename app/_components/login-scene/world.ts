import { createActorRenderer, type Pose } from "./actors";
import { drawTerrain } from "./terrain";

type Context = CanvasRenderingContext2D;
type CopyBounds = Pick<DOMRectReadOnly, "top" | "bottom" | "right">;
// MCMods — continuous sky, three independent wind layers.
// The same millisecond clock is used by the reference captures and live preview.
function mixChannels(a: number, b: number, t: number) {
  const c = (i: number) => Math.round(((a >> i) & 255) * (1 - t) + ((b >> i) & 255) * t);
  return [c(16), c(8), c(0)].join(",");
}
function skyMix(a: number, b: number, t: number) {
  return `rgb(${mixChannels(a, b, t)})`;
}
function pixelsGlow(c: Context, x: number, y: number, r: number, hue: string, power: number) {
  if (power < 0.002) return;
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, "rgba(" + hue + "," + power + ")");
  g.addColorStop(0.43, "rgba(" + hue + "," + power * 0.45 + ")");
  g.addColorStop(1, "rgba(" + hue + ",0)");
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}
const skyStars = (() => {
  let seed = 58271;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  return Array.from(
    { length: 202 },
    (_, i) => [rnd(), rnd() * 0.61, 0.8 + rnd() * 2.3, rnd() * Math.PI * 2, i % 13 === 0] as const,
  );
})();
const cloudBanks = [
  // x, height, scale, pattern, opacity
  [
    [0.05, 0.43, 0.73, 1, 0.4],
    [0.286, 0.382, 0.45, 2, 0.46],
    [0.43, 0.478, 0.71, 0, 0.48],
    [0.54, 0.353, 0.38, 0, 0.55],
    [0.86, 0.426, 0.68, 1, 0.34],
    [0.96, 0.357, 0.55, 2, 0.4],
  ],
  [
    [-0.05, 0.308, 0.93, 0, 0.77],
    [0.348, 0.241, 0.6, 2, 0.87],
    [0.507, 0.318, 0.7, 1, 0.68],
    [0.752, 0.167, 0.73, 2, 0.82],
    [0.915, 0.263, 0.93, 1, 0.8],
  ],
  [
    [-0.032, 0.164, 0.93, 2, 0.9],
    [0.314, 0.126, 0.51, 1, 0.7],
    [0.436, 0.393, 0.78, 0, 0.82],
    [0.688, 0.266, 1, 1, 0.92],
    [0.91, 0.385, 0.95, 2, 0.9],
  ],
];
const cloudShapes = [
  [
    [0, 3, 21, 2],
    [4, 2, 13, 2],
    [8, 0, 6, 3],
  ],
  [
    [0, 2, 8, 2],
    [5, 0, 9, 4],
    [14, 1, 5, 3],
    [19, 3, 5, 1],
  ],
  [
    [0, 2, 15, 2],
    [3, 0, 6, 3],
    [9, 1, 12, 2],
    [15, 3, 8, 1],
  ],
];
// Clouds can be considerably brighter than the sky. At dusk, bring the sky
// under the copy to a common luminance (0.179) where both black and white
// exceed 4.5:1. Feather back into the moving clouds before the sun and hills.
function shadeCopy(c: Context, { copy, sunX, h }: Layout, night: number, radius: number) {
  if (night <= 0.25) return;
  const strength = Math.min(1, (night - 0.25) / 0.18, (1 - night) * 1.65 + 0.175);
  const tint = mixChannels(0x5c76a4, 0x0d204d, Math.min(1, Math.max(0, (night - 0.5) * 4)));
  const fade = c.createLinearGradient(copy.right, 0, sunX - radius, 0);
  fade.addColorStop(0, `rgb(${tint})`);
  fade.addColorStop(1, `rgba(${tint},0)`);
  c.fillStyle = fade;
  c.globalAlpha = strength;
  const bottom = Math.ceil(copy.bottom) + 4;
  c.fillRect(0, 0, sunX, bottom);
  const band = Math.ceil(h / 240);
  for (let i = 0; i < 32; i++) {
    c.globalAlpha = strength * (1 - i / 32);
    c.fillRect(0, bottom + i * band, sunX, band);
  }
}

function paintSky(c: Context, layout: Layout, night: number, ms: number) {
  const { w, height: h, small, copy, sunX: sx } = layout;
  c.save();
  const color = (a: number, b: number) => skyMix(a, b, night);
  const g = c.createLinearGradient(0, 0, 0, h * 0.795);
  g.addColorStop(0, color(0x8dbcf9, 0x080e2c));
  g.addColorStop(0.48, color(0xb2d4ff, 0x162b60));
  g.addColorStop(0.78, color(0xcde7ff, 0x354789));
  g.addColorStop(1, color(0xe4f3ff, 0x936898));
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  const sec = ms / 1000,
    K = Math.min(w / 1600, h / 900) * (small ? 1.32 : 1);
  const r = K * 47;
  const sy = small ? Math.max(h * 0.34, layout.header + 64 + r * 1.6) : h * 0.221;
  if (night > 0.005) {
    pixelsGlow(c, w * 0.67, h * 0.405, w * 0.35, "92,126,224", night * 0.14);
    for (let i = 0; i < skyStars.length; i++) {
      if (small && i % 2) continue;
      const [u, v, size, ph, shiny] = skyStars[i];
      const x = Math.round(w * u),
        y = Math.round(h * v),
        q = Math.max(1, Math.round(size * K));
      // Leave a clear patch of sky for the localized DOM heading.
      if (x < copy.right + 8 && y >= copy.top - 8 && y <= copy.bottom + 8) continue;
      if (Math.abs(x - sx) < r * 1.45 && Math.abs(y - sy) < r * 1.45) continue;
      const twinkle = 0.63 + 0.28 * Math.sin(sec * (0.68 + size * 0.45) + ph);
      c.globalAlpha = night * twinkle * (shiny ? 1 : 0.86);
      c.fillStyle = i % 5 ? "#d6efff" : "#ffe5a8";
      if (shiny) {
        pixelsGlow(c, x, y, 10 * K, "187,222,255", 0.47);
        c.fillStyle = "#edfcff";
        c.fillRect(x - 2 * q, y, q * 5, q);
        c.fillRect(x, y - 2 * q, q, q * 5);
      } else c.fillRect(x, y, q, q);
    }
    c.globalAlpha = 1;
  }
  pixelsGlow(c, sx, sy, r * 3.8, mixChannels(0xfffad6, 0x9eceff, night), 0.28);
  function square(scale: number, fill: string, opacity: number) {
    c.fillStyle = fill;
    c.globalAlpha = opacity;
    c.fillRect(
      Math.floor(sx - r * scale),
      Math.floor(sy - r * scale),
      Math.round(2 * r * scale),
      Math.round(2 * r * scale),
    );
  }
  square(1.58, "#effbff", 0.22 - 0.15 * night);
  square(1.29, "#f4fcff", 0.16 - 0.065 * night);
  square(1, color(0xfff9d5, 0xc2e4ff), 1);
  square(0.78, color(0xfffef9, 0xe4f7ff), 1);
  if (night > 0.005) {
    const p = (2 * r) / 12;
    c.fillStyle = "#86aedb";
    c.globalAlpha = night * 0.5;
    for (const [x, y, a, b] of [
      [1, 5, 3, 2],
      [2, 4, 2, 1],
      [7, 2, 2, 2],
      [6, 9, 3, 1],
      [9, 7, 2, 3],
      [4, 8, 1, 1],
      [2, 2, 1, 1],
    ])
      c.fillRect(sx - r + x * p, sy - r + y * p, p * a, p * b);
    c.globalAlpha = 1;
  }
  // Repeating horizontal strips are extended past both edges. There is no
  // jump at the viewport boundary, including during a theme change.
  const top = color(0xffffff, 0x6b83b9),
    base = color(0xe1efff, 0x42598e),
    edge = color(0xf6fbff, 0x8597c5);
  for (let i = 0; i < 3; i++) {
    const speed = [7, 16, 29][i] * Math.max(0.4, K);
    const period = w;
    for (const [u, v, q, which, alpha] of cloudBanks[i]) {
      const k = Math.max(2, 10 * q * K),
        y = h * v;
      let px = (u * w + sec * speed) % period;
      if (px < 0) px += period;
      for (const x of [px - period, px]) {
        if (x + 26 * k < 0 || x > w) continue;
        const pattern = cloudShapes[which];
        c.save();
        c.translate(x, Math.round(y));
        c.scale(k, k);
        c.globalAlpha = alpha * (1 - 0.51 * night);
        const shape = (dy: number, fill: string) => {
          c.fillStyle = fill;
          c.beginPath();
          for (const [a, b, p, z] of pattern) c.rect(a, b + dy, p, z);
          c.fill();
        };
        shape(1.1, base);
        shape(0, top);
        c.fillStyle = edge;
        c.globalAlpha = alpha * (0.62 - 0.23 * night);
        for (const [a, b, p] of pattern) if (b === 0) c.fillRect(a, b, p, 0.36);
        c.restore();
      }
    }
  }
  shadeCopy(c, layout, night, r);
  c.restore();
}
function nightLights(c: Context, w: number, h: number, night: number, ms: number) {
  if (night < 0.01) return;
  c.save();
  c.scale(w / 1600, h / 900);
  for (let i = 1; i <= 30; i++) {
    const t = ms * 0.001,
      p = i * 1.713,
      tick = t * (0.63 + (i % 4) * 0.28) + p;
    const x = ((i * 443) % 1599) + Math.sin(t * 0.7 + p) * 11,
      y = 548 + ((i * 53) % 241) + Math.sin(t * 0.874 + p) * 9;
    const q = night * Math.pow((Math.sin(tick) + 1) * 0.5, 2);
    if (q < 0.025) continue;
    pixelsGlow(c, x, y, 14, "248,235,128", 0.53 * q);
    c.fillStyle = "rgba(255,248,158," + q + ")";
    c.fillRect(x - 2, y - 2, 4, 4);
  }
  c.restore();
}

// The 1600 × 900 reference includes the header. Render its visible portion
// below the real header and size the cast from the space left by the DOM card.
// The narrow layout leaves a strip of meadow above the card, then tiles soil.
export function sceneLayout(
  w: number,
  stageHeight: number,
  header: number,
  card: Pick<DOMRectReadOnly, "left" | "top">,
  copy: CopyBounds,
  small: boolean,
) {
  const h = stageHeight + header;
  const height = small ? (card.top + header) / 0.95 : Math.min(h, Math.max(640, window.innerHeight));
  const sunX = small ? w * 0.87 : Math.min(w * 0.53, card.left - w * 0.055);
  const crewWidth = Math.min(w * 0.63125, card.left);
  const center = small ? w * 0.5 : crewWidth * 0.522;
  const s = small ? Math.min(w * 0.000752, (height - 178) / 493) : Math.min(crewWidth * 0.000773, h * 0.000996);
  const x = center - 715 * s,
    y = height * 0.857 - 638 * s;
  // Leave space above the tallest tree (y=349) when translated copy wraps.
  const terrainTop = Math.max(0, (copy.bottom + 12 - height * (349 / 900)) / (1 - 349 / 900));
  return { w, h, header, height, small, center, s, x, y, copy, sunX, terrainTop };
}
export type Layout = ReturnType<typeof sceneLayout>;

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function createWorld(c: Context) {
  const lands = [false, true].map((night) => {
    const land = makeCanvas(1600, 1060);
    drawTerrain(land.getContext("2d")!, night);
    return land;
  });
  let cast: HTMLCanvasElement | undefined;
  let drawActors: ReturnType<typeof createActorRenderer>;
  let cache = "";
  return function draw(layout: Layout, pose: Pose, night: number, ms: number) {
    const { w, h, header, height, x, y, s, terrainTop } = layout;
    const scale = c.canvas.width / w;
    const quality = Math.max(0.55, Math.min(1.12, s * scale * 1.15));
    c.save();
    c.scale(scale, c.canvas.height / (h - header));
    c.translate(0, -header);
    paintSky(c, layout, night, ms);
    c.imageSmoothingEnabled = false;
    function fillWorld(pic: HTMLCanvasElement) {
      c.drawImage(pic, 0, 0, 1600, 900, 0, terrainTop, w, height - terrainTop);
      // Continue the cutaway beneath stacked or tall registration forms.
      if (h > height) {
        const tile = Math.ceil(w / 10);
        for (let row = Math.floor(height), offset = 0; row < h; row += tile, offset = (offset + 370) % 1600) {
          const split = Math.round((w * offset) / 1600);
          if (offset) c.drawImage(pic, 1600 - offset, 900, offset, 160, 0, row, split, tile);
          c.drawImage(pic, 0, 900, 1600 - offset, 160, split, row, w - split, tile);
        }
      }
    }
    if (night < 1) fillWorld(lands[0]);
    if (night > 0) {
      c.globalAlpha = night;
      fillWorld(lands[1]);
      c.globalAlpha = 1;
    }
    if (h > height) {
      // Extend the two shaded, inward-facing sides of the foreground ledges.
      c.fillStyle = "#12162157";
      for (const edge of [88, 1481]) c.fillRect((edge * w) / 1600, height, (24 * w) / 1600, h - height);
    }
    c.save();
    c.translate(0, terrainTop);
    nightLights(c, w, height - terrainTop, night, ms);
    c.restore();
    c.save();
    c.translate(x, y);
    c.scale(s, s);
    const marks = [
      [304, 638, 93],
      [563, 621, 89],
      [832, 633, 104],
      [1114, 654, 99],
    ];
    for (const [cx, cy, r] of marks) {
      c.save();
      c.translate(cx - 6, cy + 1);
      c.scale(r, 23);
      const pen = c.createRadialGradient(0, 0, 0, 0, 0, 1);
      pen.addColorStop(0, "#0a1e04a0");
      pen.addColorStop(0.75, "#0c180950");
      pen.addColorStop(1, "#11140300");
      c.fillStyle = pen;
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    }
    const cx = 563 + 56 * pose.lean * (1 - pose.privacy);
    const spark = skyMix(0xca42f7, 0xf89bff, night);
    for (let i = 0; i < 23; i++) {
      const unit = (i * 0.618 + ms / 4600) % 1;
      const X = cx + (i % 2 ? 1 : -1) * (79 + ((i * 29) % 47)) + Math.cos(i * 2 + 0.0019 * ms) * 10;
      const Y = 491 - 402 * unit + Math.sin(i * 5 + ms * 0.002) * 4;
      if (Y * s + y < layout.copy.bottom + 8) continue;
      const r = 2 + (i % 5),
        alpha = Math.sin(unit * Math.PI) * 0.84;
      if (night > 0.01) pixelsGlow(c, X, Y, 13, "189,65,255", night * alpha * 0.6);
      c.globalAlpha = alpha * 0.28;
      c.fillStyle = "#d955ff";
      c.fillRect(X - r, Y - r, 2 * r, 2 * r);
      c.globalAlpha = alpha;
      c.fillStyle = spark;
      c.fillRect(X - r / 2, Y - r / 2, r, r);
      if (i % 4 === 1) {
        c.fillRect(X - r, Y - 1, 2 * r, 2);
        c.fillRect(X - 1, Y - r, 2, 2 * r);
      }
      c.globalAlpha = 1;
    }
    const renderW = 20 * Math.max(28, Math.min(144, Math.round(72 * quality)));
    if (!cast || cast.width !== renderW) {
      cast = makeCanvas(renderW, (renderW * 11) / 20);
      drawActors = createActorRenderer(cast.getContext("2d")!);
      cache = "";
    }
    const signature = [pose.gx, pose.gy, pose.blink, pose.breath, pose.lean, pose.privacy, night]
      .map((v) => Math.round(v * 1200))
      .join(",");
    if (signature !== cache) {
      drawActors(pose, night);
      cache = signature;
    }
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = "high";
    c.drawImage(cast, 0, 0, 1440, 792);
    c.restore();
    c.restore();
  };
}
