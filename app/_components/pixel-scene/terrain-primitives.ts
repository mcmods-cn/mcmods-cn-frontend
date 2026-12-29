type Context = CanvasRenderingContext2D;
type Fill = string | CanvasGradient;
const px = Math.round;

export const flowerPattern = [
  "078000870", "077878870", "067777760", "006666500", "000555000", "000020000",
  "044020440", "033420340", "003223300", "003212200", "000110000", "000010000",
];
const lanternPattern = [
  "00011111000", "00010002000", "00020003000", "00032222000", "00111111100", "11223332111",
  "01111111110", "01266566210", "01477777410", "01478887410", "01488888410", "01488888410",
  "01478887410", "01477777410", "01266666210", "11122322111", "01111111110",
];

export function seededRandom(seed: number) {
  return function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function createBrush(ctx: Context, night: boolean, seed: number) {
  const rand = seededRandom(seed);
  const select = (sun: string, moon: string) => night ? moon : sun;
  const colors = (a: string, b: string) => select(a, b).split(" ").map(h => "#" + h);
  const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)];
  function rect(x: number, y: number, w: number, h: number, c: Fill) {
    ctx.fillStyle = c;
    ctx.fillRect(px(x), px(y), px(x + w) - px(x), px(y + h) - px(y));
  }
  // Bottom-centred sprites use index zero for transparent pixels.
  function sprite(x: number, y: number, scale: number, rows: string[], palette: string[]) {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const index = Number(row[i]);
        if (index) rect(x + (i - row.length / 2) * scale, y + (j - rows.length) * scale, scale, scale, palette[index]);
      }
    });
  }
  function grad(top: number, bottom: number, stops: string[]) {
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
    return g;
  }
  function light(x: number, y: number, r: number, color: string) {
    const g = ctx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, color); g.addColorStop(1, color.slice(0, 7) + "00");
    rect(x - r, y - r, 2 * r, 2 * r, g);
  }
  return { rand, select, colors, pick, rect, sprite, grad, light };
}

function soilBrush(ctx: Context, night: boolean, seed: number) {
  const tools = createBrush(ctx, night, seed);
  const { rect, rand, pick, select, colors } = tools;
  const earth = colors("754f39 865c40 906141 815337 a1704b 966546 865638 775037 674633 947668", "2b263c 373044 413349 362d42 4d3b53 43324b 352b41 30273b 282437 483c51");
  function dirtCell(x: number, y: number, k: number, palette = earth) {
    rect(x, y, k, k, pick(palette));
    if (rand() > .72) rect(x, y + k * .5, k * .5, k * .5, select("#512d241f", "#11082d22"));
  }
  function blockEdge(x: number, y: number, w: number, h: number, variant: boolean) {
    rect(x, y, w, h, variant ? "#09123412" : "#f8a97a04");
    rect(x, y, 2, h, "#10152121");
  }
  return { ...tools, earth, dirtCell, blockEdge };
}

export function terrainBrush(ctx: Context, night: boolean, seed: number, options: {
  turf: [string, string];
  poppy?: string;
}) {
  const tools = soilBrush(ctx, night, seed);
  const { rand, select, colors, pick, rect, sprite, grad, light, earth, dirtCell, blockEdge } = tools;
  const turf = colors(...options.turf);
  const fringe = colors("639633 649a38 689c32 73aa3a 538530 5a902b", "17404a 20464c 19464b 245253 123a43 183e4b");
  function topsoil(x: number, y: number, w: number, h: number, cols: number, rows: number, variant: number) {
    const dx = w / cols, dy = h / rows;
    for (let i = 0; i < cols; i++) {
      let t = rand();
      for (let j = 0; j < rows; j++) {
        t = t * .36 + rand() * .64;
        const k = Math.max(0, Math.min(9, Math.floor(10 * t + variant)));
        rect(x + i * dx, y + j * dy, dx, dy, turf[k]);
        if (rand() > .67) rect(x + i * dx, y + j * dy, dx * .53, dy * .52, rand() > .5 ? select("#d3ee824a", "#94e9e02c") : select("#467c3140", "#062d3d36"));
      }
    }
  }
  function dirt(x: number, y: number, w: number, h: number, variant: boolean) {
    const k = w / 16;
    for (let i = 0; i < 16; i++) {
      const left = x + i * k, thick = pick([1, 2, 2, 3, 3, 3, 4]);
      for (let j = 0; j < Math.ceil(h / k); j++) {
        dirtCell(left, y + j * k, k, j < thick ? fringe : earth);
      }
      rect(left, y, k, k * .45, select("#a1d55054", "#54ccc133"));
      rect(left, y + thick * k, k, k * .59, select("#41312550", "#12142e60"));
      if (rand() < .33) rect(left, y + (thick - 1) * k, k * .5, k, pick(earth));
    }
    rect(x, y, w, h, grad(y, y + h, colors("43382008 42291622 2c1e1a37", "1217330f 14172e1c 13122f3f")));
    blockEdge(x, y, w, h, variant);
  }

  function shade(x: number, y: number, w: number) {
    rect(x - w / 2, y - 4, w, 8, select("#30551943", "#04182865"));
    rect(x - w / 3, y - 7, w * .68, 9, select("#30551940", "#04182848"));
  }
  const blades = colors("5a921f 467427 456f23 639e28 91c532 538522 80b62e a8d646 99c73b", "2b6562 164443 153949 30796a 35917d 164447 358578 58ae97 459c86");
  function grass(x: number, y: number, k: number) {
    shade(x, y, 8 * k);
    [[-3, -5, 1, 3], [-2, -4, 1, 3], [-1, -3, 2, 3], [-1, -6, 1, 4], [0, -7, 1, 5], [1, -4, 1, 3], [2, -5, 1, 3], [3, -5, 1, 2], [-4, -6, 1, 3]].forEach(([a, b, w, h], i) => rect(x + a * k, y + b * k, w * k, h * k, blades[i]));
  }
  function flower(x: number, y: number, k: number, red: boolean) {
    const base = colors("000000 386729 4d8726 79ac2a a0c93a", "000000 144346 237262 37877b 469887");
    const petals = red
      ? colors(options.poppy ?? "b01f1a dd3727 f15130 ff9f69", "8b2a54 b83653 e15c62 f59475")
      : colors("e8860d ffb411 ffdc35 fff291", "b75e36 e68f3b f7c55a fcec9f");
    shade(x, y, k * 9);
    sprite(x, y, k, flowerPattern, base.concat(petals));
  }

  function lantern(x: number, y: number, k: number) {
    const p = colors("000000 3c3743 544d4f 77665b 9b7845 c59952 e9b552 ffdf87 fff1b3", "000000 181a32 3c3244 664954 a86433 e27b30 ffaa38 ffe783 fffbd7");
    shade(x, y, 13 * k);
    sprite(x, y, k, lanternPattern, p);
    if (night) {
      light(x, y - 6 * k, 18 * k, "#ff9c2280");
      light(x, y - 6 * k, 7 * k, "#ffcf6c96");
      light(x, y + k, 12 * k, "#ffb02f49");
    }
  }

  // A tiny wood-and-stone cottage with steep stepped roof and warm windows.
  function cottage(cx: number, base: number, u: number) {
    const p = colors("826053 986e5c ba8a6d bda287 807367 6499ab f9d9a9 7d5344", "221f3b 372a46 68435d 59445b 363654 a76148 ffc16a 241f36");
    function block(x: number, y: number, w: number, h: number, c: number) { rect(cx + (x - 13) * u, base + (y - 19) * u, w * u, h * u, p[c]); }
    block(2, 8, 21, 11, 3);
    block(13, 8, 10, 11, 1);
    block(19, 1, 3, 8, 4);
    block(18, 1, 5, 1, 0);
    block(1, 17, 23, 2, 4);
    for (let i = 0; i < 6; i++) {
      block(6 - i, 2 + i, 13 + i * 2, 1, 1);
      block(6 - i, 2 + i, 2 + 2 * i, 1, 3);
      block(6 - i, 2 + i, 2, 1, 0);
      block(6 + i, 2 + i, 2, 1, 0);
      block(11 + i, 2 + i, 6, 1, 2);
    }
    block(0, 8, 25, 1, 0);
    block(2, 9, 21, 1, 7);
    block(2, 9, 1, 8, 0);
    block(12, 9, 1, 8, 0);
    block(22, 9, 1, 8, 0);
    block(6, 12, 3, 6, 0);
    block(6, 5, 2, 2, 6);
    for (const x of [14, 18]) {
      block(x, 11, 3, 4, 5);
      block(x, 11, 2, 3, 6);
    }
    if (night) light(cx + 3 * u, base - 7 * u, u * 9, "#ffb13c73");
  }

  // Distant layered crowns and more detailed oaks use the same seeded brush.
  const trunk = colors("846144 6b503d 534234 493a31", "49374c 352c42 241e36 1a1b31");
  const leafLight = colors("6aa142 60a243 558e44 70ab4d 72aa51 599547", "316377 2d5d71 28536d 397587 336d80 2a596b");
  const leafDark = colors("438450 417b4c 407949 357450 367655 2d644c", "1b4255 1a3f56 1b445b 16384f 153950 113045");
  const horizon = colors("74a6aa 6298a4 6599a9 709faa 719faa", "30517a 28486d 32527a 29476a 335173");
  const woodland = colors("56915d 538967 4d826d 48816d 528a68", "21516a 224b60 1b455f 21435e 23485c");
  function tree(cx: number, base: number, u: number, depth: number) {
    const far = depth === 0, near = depth === 2;
    const shade = far ? horizon : woodland;
    function r(x: number, y: number, w: number, h: number, c: Fill) { rect(cx + (x - 8) * u, base + (y - 18) * u, w * u, h * u, c) }
    r(6.5, 8, 3, 10, near ? trunk[1] : shade[3]);
    r(8.5, 9, 1, 9, near ? trunk[2] : "#15274731");
    r(6.5, 9, .5, 9, near ? trunk[0] : "#d1eeff22");
    r(6.5, 10, 3, 3.2, near ? trunk[3] : "#1620372b");
    function crown(x: number, y: number, w: number, h: number, bright: boolean) {
      const pal = near ? (bright ? leafLight : leafDark) : shade;
      r(x, y, w, h, pick(pal));
      if (near) for (let i = 0; i < w; i += 2) for (let j = 0; j < h; j += 2) {
        r(x + i, y + j, 2, 2, pick(pal));
        if (rand() > .7) r(x + i, y + j, 1, 1, pick(pal));
      }
      r(x, y, w, near ? 1.25 : 1, select("#a8d67727", "#83e1f029"));
      r(x, y, 1.5, h, select("#1c374a1e", "#0f17402b"));
      r(x, y + h - 1, w, 1, select("#1437442b", "#0b14383b"));
    }
    crown(0, 4, 16, 8, false);
    crown(4, 0, 8, 8, true);
    crown(0, 4, 6, 4, true);
    crown(10, 4, 6, 6, false);
    crown(4, 7, 8, 4, false);
  }

  const woods = [
    colors("74b6ad 76bdb4 7dbfb4 81c7bb 91d0bc", "1c3c68 224571 24486e 2b4f75 335878"),
    colors("508f7b 559e81 66ad87 6db78e 87c88c", "153354 1a3c5b 1e4261 23516a 286078"),
    colors("30684d 377d4f 448e51 51a052 6bb156", "122343 142c4e 173b57 21485f 2e626e"),
    colors("215137 2b6939 368038 4a9835 67ab36 85c244 9bd44d", "101f3b 112942 18374f 1b485b 1f5963 296970 358081")
  ];
  function oak(x: number, y: number, s: number, i: number) {
    const palette = woods[i], level = (v: number) => palette[Math.max(0, Math.min(palette.length - 1, Math.floor(v)))];
    function r(a: number, b: number, w: number, h: number, v: Fill) { rect(x + a * s, y + b * s, w * s, h * s, v) }
    if (i < 2) r(-1.1, -10, 2.2, 10, level(0));
    else {
      const bark = colors("473826 5a472f 654d32 72583b 886849", "14162d 1f243d 24283e 272d46 353b53");
      for (let a = 0; a < 8; a++) for (let b = 0; b < 9; b++) {
        r(-1.5 + .375 * a, -11 + 1.25 * b, .375, 1.25, bark[px(rand() * 2) + (a < 4 ? 1 : a < 6 ? 2 : 0)]);
      }
      r(-1.5, -10, 3, 4, "#091b3750");
    }
    function leaves(a: number, b: number, w: number, h: number, t: number) {
      r(a, b, w, h, level(t));
      if (i > 1) {
        const cut = i === 2 ? 1 : .5;
        for (let u = 0; u < w; u += cut) for (let v = 0; v < h; v += cut) {
          const shine = (u >= w - 2 ? -1.2 : 0) + (v < cut ? .9 : 0) - (v >= h - cut ? 1 : 0);
          r(a + u, b + v, cut, cut, level(t + shine + (rand() - .25) * 2.8));
          if (i === 3 && rand() < .22) r(a + u, b + v, cut / 2, cut / 2, level(t + shine + (rand() - .4) * 4));
        }
      }
      r(a, b, w, .42, select("#c6ea8038", "#91e9ef22"));
      r(a + w * .74, b, w * .26, h, "#0b214023");
      r(a, b + h - .7, w, .7, "#0b214032");
    }
    leaves(-4, -18, 8, 5, 3);
    leaves(-8, -14, 16, 7, 1);
    if (i > 1) {
      leaves(-8, -14, 5, 4, 2);
      leaves(-4, -14, 8, 6, 3);
      leaves(4, -14, 4, 5, 2);
    }
  }

  return { ...tools, turf, topsoil, dirt, grass, flower, lantern, cottage, tree, oak, woods };
}

// Two rows of 16×16 dirt blocks. Continue the shade at the foot of the
// grass blocks, with an independent seed so the surface never changes.
export function drawSubsoil(ctx: Context, night = false) {
  const { rect, dirtCell, blockEdge } = soilBrush(ctx, night, 90431);
  for (let y = 0; y < ctx.canvas.height; y += 160) {
    for (let x = 0; x < ctx.canvas.width; x += 160) {
      for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) dirtCell(x + i * 10, y + j * 10, 10);
      rect(x, y, 160, 160, night ? "#13122f3f" : "#2c1e1a37");
      blockEdge(x, y, 160, 160, (x / 160) % 3 === 1);
    }
    rect(0, y, ctx.canvas.width, 2, "#10152121");
  }
}
