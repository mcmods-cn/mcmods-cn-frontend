type Context = CanvasRenderingContext2D;
type Bounds = { left: number; right: number; top: number; bottom: number };
type Orbit = { sunX: number; sunY: number; moonX: number; moonY: number };
type Cloud = [x: number, y: number, scale: number, shape: number, opacity: number];
type Tint = (day: number, dusk: number, violet: number, night: number) => string;

interface SkyStyle {
  radius: number;
  smallScale: number;
  palette: [day: number, night: number][];
  layers: [speed: number, clouds: Cloud[]][];
  smallCloudY?: number;
  smallOpacity?: number;
  cloudOpacity?: number;
  cloudDimming?: number;
  edgeOpacity?: number;
  arc(sun: number, moon: number, small: boolean): Orbit;
}

export function skyRamp(a: number, b: number, x: number) {
  const v = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return v * v * (3 - 2 * v);
}

export function duskAmount(phase: number) {
  return skyRamp(.065, .396, phase) * (1 - skyRamp(.405, .657, phase));
}

/** The gradient can span several cached terrain tiles, or just a visible foreground. */
export function duskOverlay(c: Context, [from, to]: [number, number], stops: [number, string][],
  [width, top, height]: [number, number, number], opacity = 1) {
  const warm = c.createLinearGradient(0, from, 0, to);
  for (const [offset, color] of stops) warm.addColorStop(offset, color);
  c.save();
  c.globalAlpha = opacity;
  c.fillStyle = warm;
  c.fillRect(0, top, width, height);
  c.restore();
}

export function pixelsGlow(c: Context, x: number, y: number, radius: number, hue: string, power: number) {
  if (power < .002) return;
  const g = c.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, `rgba(${hue},${power})`);
  g.addColorStop(.43, `rgba(${hue},${power * .45})`);
  g.addColorStop(1, `rgba(${hue},0)`);
  c.fillStyle = g;
  c.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const rgb = (channel: (shift: number) => number) =>
  `rgb(${Math.round(channel(16))},${Math.round(channel(8))},${Math.round(channel(0))})`;

const twilight = [
  [0, 0x5469b7, 0x101a4c], [.23, 0x9b78ad, 0x223776], [.34, 0xca7f9a, 0x34458f],
  [.48, 0xfa8c76, 0x5953a1], [.58, 0xff9d57, 0x9962a6], [.70, 0xffdb85, 0xf99696],
  [.78, 0xffeaad, 0xffbd9b], [1, 0xffe9a3, 0xffcdac],
];

function skyTint(p: number): Tint {
  const dusk = skyRamp(.03, .395, p), violet = skyRamp(.397, .617, p), night = skyRamp(.598, .978, p);
  return (a, b, d, e) => rgb(i =>
    mix(mix(mix(a >> i & 255, b >> i & 255, dusk), d >> i & 255, violet), e >> i & 255, night));
}

const stars = (() => {
  let seed = 58271;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  return Array.from({ length: 202 }, (_, i) => ({
    u: random(), v: random() * .61, size: .8 + random() * 2.3, offset: random() * Math.PI * 2, shiny: i % 13 === 0,
  }));
})();

function paintStars(c: Context, w: number, h: number, p: number, seconds: number, small: boolean,
  scale: number, moonX: number, moonY: number, radius: number, copy?: Bounds) {
  const light = skyRamp(.39, .812, p);
  if (!light) return;
  pixelsGlow(c, w * .67, h * .405, w * .35, "92,126,224", light * .14);
  for (let i = 0; i < stars.length; i += small ? 2 : 1) {
    const { u, v, size, offset, shiny } = stars[i];
    const x = Math.round(w * u), y = Math.round(h * v);
    // Reserve clear sky behind the localized heading and caption.
    if (copy && x > copy.left - 8 && x < copy.right + 8 && y > copy.top - 8 && y < copy.bottom + 8) continue;
    const q = Math.max(1, Math.round(size * scale));
    const twinkle = .63 + .28 * Math.sin(seconds * (.68 + size * .45) + offset);
    const distance = Math.max(Math.abs(x - moonX), Math.abs(y - moonY)) / radius;
    const intensity = light * twinkle * (shiny ? 1 : .86) * skyRamp(1.06, 1.65, distance)
      * skyRamp(.38 + v * .38, .74 + v * .36, p);
    if (intensity < .003) continue;
    c.globalAlpha = intensity;
    c.fillStyle = i % 5 ? "#d6efff" : "#ffe5a8";
    if (shiny) {
      pixelsGlow(c, x, y, 10 * scale, "187,222,255", .47);
      c.fillStyle = "#edfcff";
      c.fillRect(x - 2 * q, y, q * 5, q);
      c.fillRect(x, y - 2 * q, q, q * 5);
    } else c.fillRect(x, y, q, q);
  }
  c.globalAlpha = 1;
}

function disk(c: Context, x: number, y: number, radius: number, moon: boolean, strength: number, amber: number) {
  if (!strength) return;
  pixelsGlow(c, x, y, radius * 3.8, moon ? "158,206,255" : "255,250,214", strength * (.28 + (moon ? .24 : 0) * amber));
  function box(scale: number, fill: string, alpha: number) {
    c.fillStyle = fill;
    c.globalAlpha = strength * alpha;
    const r = radius * scale;
    c.fillRect(Math.round(x - r), Math.round(y - r), Math.round(2 * r), Math.round(2 * r));
  }
  if (moon) {
    box(1.58, "#effbff", .07);
    box(1.29, "#f4fcff", .095);
    box(1, "#c2e4ff", 1);
    box(.78, "#e4f7ff", 1);
    const k = 2 * radius / 12;
    c.fillStyle = "#86aedb";
    c.globalAlpha = strength * .5;
    for (const [a,b,d,e] of [[1,5,3,2],[2,4,2,1],[7,2,2,2],[6,9,3,1],[9,7,2,3],[4,8,1,1],[2,2,1,1]]) {
      c.fillRect(x - radius + a * k, y - radius + b * k, k * d, k * e);
    }
  } else {
    const tint = (a: number, b: number) => rgb(i => mix(a >> i & 255, b >> i & 255, amber));
    box(1.58, tint(0xeffbff, 0xffcb72), .22 - .13 * amber);
    box(1.29, tint(0xf4fcff, 0xffed8c), .16 + .05 * amber);
    box(1, tint(0xfff9d5, 0xfff6a9), 1);
    box(.78 + .13 * amber, tint(0xfffef9, 0xfffee2), 1);
  }
  c.globalAlpha = 1;
}

const cloudShapes = [
  [[0,3,21,2],[4,2,13,2],[8,0,6,3]],
  [[0,2,8,2],[5,0,9,4],[14,1,5,3],[19,3,5,1]],
  [[0,2,15,2],[3,0,6,3],[9,1,12,2],[15,3,8,1]],
];

function paintClouds(c: Context, w: number, h: number, seconds: number, small: boolean,
  scale: number, amber: number, blue: number, tint: Tint, style: SkyStyle) {
  // Thin cirrus picks up the last light of the sunset.
  if (amber > 0) {
    for (let j = 0; j < 49; j++) {
      const y = h * (.269 + ((j * 37) % 61) * .0041), span = (23 + (j * 83) % 119) * scale;
      const cx = (w * ((j * 41) % 79) / 79 + seconds * (6 + j % 4) * scale) % w;
      c.globalAlpha = amber * (.13 + .085 * Math.sin(j * 63));
      c.fillStyle = j % 3 === 0 ? "#ffe394" : "#f66372";
      for (const x of [cx - w, cx]) {
        c.fillRect(x, y, span, (3 + j % 4) * scale);
        c.fillRect(x + span * .35, y - 3 * scale, span * .45, 3 * scale);
      }
    }
    c.globalAlpha = 1;
  }
  const opacity = (small ? style.smallOpacity : style.cloudOpacity) ?? 1;
  for (const [wind, bank] of style.layers) {
    const speed = wind * Math.max(.4, scale);
    for (const [u,v,q,which,alpha] of bank) {
      const k = Math.max(2, 10 * q * scale), y = h * v * (small ? style.smallCloudY ?? 1 : 1);
      const low = v > .32;
      const top = tint(0xffffff, low ? 0xffba83 : 0xef9aa1, 0x7f74bb, 0x6b83b9);
      const base = tint(0xe1efff, low ? 0xffeb90 : 0xffc297, 0xcd89b6, 0x42598e);
      const edge = tint(0xf6fbff, 0xffc5b1, 0xa489d8, 0x8597c5);
      let px = (u * w + seconds * speed) % w;
      if (px < 0) px += w;
      for (const x of [px - w, px]) {
        if (x + 26 * k < 0 || x > w) continue;
        const pattern = cloudShapes[which];
        c.save();
        c.translate(x, Math.round(y));
        c.scale(k, k);
        c.globalAlpha = alpha * (1 - (style.cloudDimming ?? .51) * blue - .16 * amber) * opacity;
        const shape = (dy: number, fill: string) => {
          c.fillStyle = fill;
          c.beginPath();
          for (const [a,b,l,z] of pattern) c.rect(a, b + dy, l, z);
          c.fill();
        };
        shape(1.1, base);
        shape(0, top);
        c.fillStyle = edge;
        c.globalAlpha = alpha * ((style.edgeOpacity ?? .62) - .23 * blue) * (small ? opacity : 1);
        for (const [a,b,l] of pattern) if (b === 0) c.fillRect(a, b, l, .36);
        c.restore();
      }
    }
  }
}

export function createSky(style: SkyStyle) {
  // Independently occlude the sun and moon at the horizon. Reversing the phase
  // retraces the same arc while the clouds and stars keep their own clock.
  function skyOrbit(phase: number, small: boolean) {
    const angle = (t: number) => Math.min(1, t * 2) * Math.PI * .5;
    return style.arc(angle(phase), angle(1 - phase), small);
  }

  function paintSky(c: Context, w: number, h: number, phase: number, ms: number, small: boolean, copy?: Bounds) {
    c.save();
    const scale = Math.min(w / 1600, h / 900) * (small ? style.smallScale : 1);
    const amber = duskAmount(phase), tint = skyTint(phase);
    const g = c.createLinearGradient(0, 0, 0, h * .795);
    twilight.forEach(([stop, dusk, violet], i) => {
      const [day, night] = style.palette[i];
      g.addColorStop(stop, tint(day, dusk, violet, night));
    });
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    const orbit = skyOrbit(phase, small), r = style.radius * scale;
    const sx = orbit.sunX * w, sy = orbit.sunY * h, mx = orbit.moonX * w, my = orbit.moonY * h;
    pixelsGlow(c, sx, h * .535, r * 9.4, "255,157,64", .50 * amber);
    pixelsGlow(c, sx, sy, r * 5.6, "255,235,98", .53 * amber);
    paintStars(c, w, h, phase, ms * .001, small, scale, mx, my, r, copy);
    disk(c, sx, sy, r * (1 - amber * .12), false, 1 - skyRamp(.448, .50, phase), amber);
    disk(c, mx, my, r * (.86 + .14 * skyRamp(.598, .938, phase)), true, skyRamp(.49, .545, phase), amber);
    paintClouds(c, w, h, ms * .001, small, scale, amber, skyRamp(.396, .747, phase), tint, style);
    c.restore();
    return orbit;
  }
  return { paintSky, skyOrbit };
}

/** Draw gleams inside the visible lake in the 1600 × 900 terrain coordinate system. */
export function paintReflection(c: Context, orbit: Pick<Orbit, "sunX" | "moonX">, phase: number, ms: number,
  [left, top, width, height]: [number, number, number, number]) {
  const warm = duskAmount(phase);
  const moon = skyRamp(.528, .661, phase) * (1 - skyRamp(.698, .997, phase));
  if (Math.max(warm, moon) < .002) return;
  c.save();
  c.translate(0, top);
  c.scale(1, height / 77);
  c.beginPath();
  c.rect(left, 0, width, 77);
  c.clip();
  function gleam(u: number, power: number, cold: boolean) {
    if (power < .002) return;
    const x = 1600 * u, sec = ms / 1000;
    pixelsGlow(c, x, 23, 155, cold ? "139,193,255" : "255,145,59", power * .53);
    for (let i = 0; i < 31; i++) {
      const ph = i * 2.45;
      const a = x + Math.sin(ph * (i < 11 ? .54 : 1)) * (i < 11 ? 13 : 72) + Math.sin(sec * 1.66 + ph) * 10;
      const len = (i < 11 ? 31 : 8) + 14 * (1 + Math.sin(sec * 2 + ph * .63));
      c.fillStyle = cold ? (i % 2 ? "#9ed0fc" : "#d9f0ff") : (i % 2 ? "#ffb058" : "#fff09a");
      c.globalAlpha = power * (i < 11 ? .89 : .53) * (.86 + .14 * Math.sin(sec * 2.4 + ph));
      c.fillRect(Math.round(a - len * .5), 3 + (i % 11) * 7 + i % 3, Math.round(len), i < 11 ? 4 : 3);
    }
    c.globalAlpha = 1;
  }
  gleam(orbit.sunX, warm * skyRamp(.11, .365, phase), false);
  gleam(orbit.moonX, moon * .6, true);
  c.restore();
}
