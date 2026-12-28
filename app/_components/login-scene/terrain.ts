// The silhouettes, foliage, block texture and cottage placement share one seed.
// No sky is painted. Cache one canvas per palette and composite over the sky.
type Paint = string | CanvasGradient;
export function drawTerrain(ctx: CanvasRenderingContext2D, night = false) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 1600, 900);
  ctx.clip();
  let seed = 171245;
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const select = (sun: string, moon: string) => (night ? moon : sun);
  const colors = (a: string, b: string) =>
    select(a, b)
      .split(" ")
      .map((h) => "#" + h);
  const pick = <T>(a: T[]) => a[Math.floor(rand() * a.length)];
  const px = Math.round;
  function rect(x: number, y: number, w: number, h: number, c: Paint) {
    ctx.fillStyle = c;
    ctx.fillRect(px(x), px(y), px(x + w) - px(x), px(y + h) - px(y));
  }
  function grad(top: number, bottom: number, stops: string[]) {
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
    return g;
  }
  function light(x: number, y: number, r: number, color: string) {
    const g = ctx.createRadialGradient(x, y, 1, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, color.slice(0, 7) + "00");
    rect(x - r, y - r, 2 * r, 2 * r, g);
  }

  // Descending terraces, progressively smaller atmospheric steps towards the lake.
  function cliffs(base: number, amp: number, phase: number, block: number, stops: string[]) {
    const g = grad(base - amp * 1.08, 626, stops);
    let noise = 0,
      last = base;
    for (let x = -block; x < 1600; x += block) {
      noise = noise * 0.62 + (rand() - 0.5) * 0.44;
      const wave = Math.sin(0.0094 * x + phase) * 0.59 + Math.sin(0.0223 * x + 0.8 * phase) * 0.31;
      const y = px((base + amp * (wave + noise - 0.3 * Math.abs(1 - x / 800))) / 16) * 16;
      rect(x, y, block + 1, 632 - y, g);
      if (y < last) rect(x, y, block, 617 - y, select("#426ea817", "#11194323"));
      if (rand() > 0.72) rect(x, y, block, 4, select("#e6fafa35", "#c1c5ff19"));
      last = y;
    }
  }
  cliffs(480, 79, 1.3, 38, colors("95c4e9 9ecce9 aedaf0", "525991 515d98 546697"));
  cliffs(526, 72, 3.2, 32, colors("71a7cf 82b5d7 8ab9cc", "374783 394f8c 465883"));
  cliffs(552, 47, 5.9, 24, colors("5795b0 6fa6b7", "293c70 2a4c75"));

  const trunk = colors("846144 6b503d 534234 493a31", "49374c 352c42 241e36 1a1b31");
  const leafLight = colors("6aa142 60a243 558e44 70ab4d 72aa51 599547", "316377 2d5d71 28536d 397587 336d80 2a596b");
  const leafDark = colors("438450 417b4c 407949 357450 367655 2d644c", "1b4255 1a3f56 1b445b 16384f 153950 113045");
  const horizon = colors("74a6aa 6298a4 6599a9 709faa 719faa", "30517a 28486d 32527a 29476a 335173");
  const woodland = colors("56915d 538967 4d826d 48816d 528a68", "21516a 224b60 1b455f 21435e 23485c");
  function tree(cx: number, base: number, u: number, depth: 0 | 1 | 2) {
    const far = depth === 0,
      near = depth === 2;
    const shade = far ? horizon : woodland;
    function r(x: number, y: number, w: number, h: number, c: Paint) {
      rect(cx + (x - 8) * u, base + (y - 18) * u, w * u, h * u, c);
    }
    r(6.5, 8, 3, 10, near ? trunk[1] : shade[3]);
    r(8.5, 9, 1, 9, near ? trunk[2] : "#15274731");
    r(6.5, 9, 0.5, 9, near ? trunk[0] : "#d1eeff22");
    r(6.5, 10, 3, 3.2, near ? trunk[3] : "#1620372b");
    function crown(x: number, y: number, w: number, h: number, bright: boolean) {
      const pal = near ? (bright ? leafLight : leafDark) : shade;
      r(x, y, w, h, pick(pal));
      if (near)
        for (let i = 0; i < w; i += 2)
          for (let j = 0; j < h; j += 2) {
            r(x + i, y + j, 2, 2, pick(pal));
            if (rand() > 0.7) r(x + i, y + j, 1, 1, pick(pal));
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
  for (let x = -20; x < 1660; x += 39 + rand() * 36) tree(x, 610 + rand() * 14, 2.6 + rand() * 3.4, 0);
  function bank(x: number, y: number, w: number, h: number, near: boolean) {
    const top = near ? select("#77a856", "#244e5e") : select("#689868", "#285467");
    const face = near ? select("#58804a", "#1c3a4c") : select("#4d7f71", "#1b3e56");
    rect(x, y, w, h, face);
    rect(x, y, w, 14, top);
    for (let i = 0; i < w / 10; i++) {
      const px = x + rand() * (w - 11);
      rect(px, y + rand() * 11, 9, 3, select("#deff9a27", "#76d5e224"));
      if (h > 20) rect(px, y + 14 + rand() * (h - 20), 9, 6, "#2431431f");
    }
  }
  bank(0, 586, 572, 43, false);
  bank(572, 598, 652, 31, false);
  bank(1224, 580, 376, 49, false);
  for (const [x, y, u] of [
    [65, 582, 5.4],
    [215, 581, 5.1],
    [296, 587, 3.7],
    [568, 599, 5.3],
    [637, 599, 3.6],
    [754, 603, 4.7],
    [994, 595, 6.1],
    [1158, 587, 5.1],
    [1378, 591, 5.3],
    [1490, 580, 6.4],
  ])
    tree(x, y, u, 1);

  // A tiny wood-and-stone cottage with steep stepped roof and warm windows.
  function cottage(cx: number, base: number, u: number) {
    const p = colors(
      "826053 986e5c ba8a6d bda287 807367 6499ab f9d9a9 7d5344",
      "221f3b 372a46 68435d 59445b 363654 a76148 ffc16a 241f36",
    );
    function block(x: number, y: number, w: number, h: number, c: number) {
      rect(cx + (x - 13) * u, base + (y - 19) * u, w * u, h * u, p[c]);
    }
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
  cottage(901, 598, 4.3);
  cottage(368, 589, 2.6);

  // Lake. Reflected trees rise at the far shore and break into horizontal pixels.
  rect(0, 617, 1600, 86, grad(617, 699, colors("75bcde 5099c4 7dc3ed", "274c71 285986 1f416d")));
  for (let i = 0; i < 58; i++)
    rect(rand() * 1620, 617, 22 + rand() * 40, 4 + rand() * 16, select("#2c786548", "#0513303c"));
  const ripple = colors("cdf5ff70 b0dcf361 3678b04a fff8cd81", "7bbfe064 b5e0ff70 1b35644d 82c3fb57");
  for (let i = 0; i < 121; i++) rect(rand() * 1610, 619 + rand() * 68, 6 + rand() * 49, 2 + rand() * 4, pick(ripple));
  for (let i = 0; i < 14; i++) {
    const w = 8 + rand() * 32,
      x = 913 + (rand() - 0.5) * (36 + i * 4);
    rect(x - w / 2, 620 + i * 5, w, 2 + rand() * 3, select("#f2faff81", "#ffc16b8e"));
  }
  bank(0, 617, 320, 77, true);
  bank(319, 649, 178, 47, true);
  bank(1170, 667, 432, 32, true);
  bank(1330, 630, 270, 59, true);
  tree(289, 640, 6.7, 1);
  tree(1309, 670, 6.6, 1);
  tree(41, 614, 14.7, 2);
  tree(1544, 623, 13.4, 2);
  bank(-20, 604, 145, 93, true);
  bank(125, 638, 81, 59, true);
  bank(1468, 615, 156, 83, true);
  bank(1400, 656, 68, 49, true);

  // Block-plane texture is identical between palettes, including every grass blade.
  const turf = colors(
    "5c9235 6b9e39 77ae3d 83b33e 77ad3a 8bb940 83b73e 90c847 95c746 a3d75a",
    "183e48 16454b 1d5153 1e5a5d 23555a 235d60 266164 2b696b 2e726d 3a827a",
  );
  const earth = colors(
    "754f39 865c40 906141 815337 a1704b 966546 865638 775037 674633 947668",
    "2b263c 373044 413349 362d42 4d3b53 43324b 352b41 30273b 282437 483c51",
  );
  const fringe = colors("639633 649a38 689c32 73aa3a 538530 5a902b", "17404a 20464c 19464b 245253 123a43 183e4b");
  function topsoil(x: number, y: number, w: number, h: number, cols: number, rows: number, variant: number) {
    const dx = w / cols,
      dy = h / rows;
    for (let i = 0; i < cols; i++) {
      let t = rand();
      for (let j = 0; j < rows; j++) {
        t = t * 0.36 + rand() * 0.64;
        const k = Math.max(0, Math.min(9, Math.floor(10 * t + variant)));
        rect(x + i * dx, y + j * dy, dx, dy, turf[k]);
        if (rand() > 0.67)
          rect(
            x + i * dx,
            y + j * dy,
            dx * 0.53,
            dy * 0.52,
            rand() > 0.5 ? select("#d3ee824a", "#94e9e02c") : select("#467c3140", "#062d3d36"),
          );
      }
    }
  }
  function dirt(x: number, y: number, w: number, h: number, variant: boolean) {
    const k = w / 16;
    for (let i = 0; i < 16; i++) {
      const left = x + i * k,
        thick = pick([1, 2, 2, 3, 3, 3, 4]);
      for (let j = 0; j < Math.ceil(h / k); j++) {
        rect(left, y + j * k, k, k, j < thick ? pick(fringe) : pick(earth));
        if (rand() > 0.72) rect(left, y + (j + 0.5) * k, k * 0.5, k * 0.5, select("#512d241f", "#11082d22"));
      }
      rect(left, y, k, k * 0.45, select("#a1d55054", "#54ccc133"));
      rect(left, y + thick * k, k, k * 0.59, select("#41312550", "#12142e60"));
      if (rand() < 0.33) rect(left, y + (thick - 1) * k, k * 0.5, k, pick(earth));
    }
    rect(x, y, w, h, grad(y, y + h, colors("43382008 42291622 2c1e1a37", "1217330f 14172e1c 13122f3f")));
    rect(x, y, w, h, variant ? "#09123412" : "#f8a97a04");
    rect(x, y, 2, h, "#10152121");
  }
  // Opaque base prevents subpixel seams when rendering at nonintegral zoom.
  rect(0, 695, 1600, 205, turf[4]);
  rect(0, 835, 1600, 65, earth[5]);
  for (let row = 0; row < 3; row++) {
    const offset = [0, 37, 83, 140];
    for (let col = 0; col < 10; col++)
      topsoil(
        col * 160,
        695 + offset[row],
        160,
        offset[row + 1] - offset[row],
        14,
        7,
        pick([-0.65, -0.3, 0, 0.15, 0.55]),
      );
  }
  rect(0, 695, 1600, 140, grad(695, 835, colors("e1f59232 c8ee590c 58942322", "7bcfc638 38799e12 0b23382d")));
  for (let i = 0; i < 10; i++) dirt(i * 160, 835, 160, 66, i % 3 === 1);
  function shade(x: number, y: number, w: number) {
    rect(x - w / 2, y - 4, w, 8, select("#30551943", "#04182865"));
    rect(x - w / 3, y - 7, w * 0.68, 9, select("#30551940", "#04182848"));
  }
  const blades = colors(
    "5a921f 467427 456f23 639e28 91c532 538522 80b62e a8d646 99c73b",
    "2b6562 164443 153949 30796a 35917d 164447 358578 58ae97 459c86",
  );
  function grass(x: number, y: number, k: number) {
    shade(x, y, 8 * k);
    [
      [-3, -5, 1, 3],
      [-2, -4, 1, 3],
      [-1, -3, 2, 3],
      [-1, -6, 1, 4],
      [0, -7, 1, 5],
      [1, -4, 1, 3],
      [2, -5, 1, 3],
      [3, -5, 1, 2],
      [-4, -6, 1, 3],
    ].forEach(([a, b, w, h], i) => rect(x + a * k, y + b * k, w * k, h * k, blades[i]));
  }
  function flower(x: number, y: number, k: number, red: boolean) {
    const base = colors("000000 386729 4d8726 79ac2a a0c93a", "000000 144346 237262 37877b 469887");
    const p = base.concat(
      red
        ? colors("b01f1a dd3727 f15130 ff9f69", "8b2a54 b83653 e15c62 f59475")
        : colors("e8860d ffb411 ffdc35 fff291", "b75e36 e68f3b f7c55a fcec9f"),
    );
    shade(x, y, k * 9);
    const pattern = [
      "078000870",
      "077878870",
      "067777760",
      "006666500",
      "000555000",
      "000020000",
      "044020440",
      "033420340",
      "003223300",
      "003212200",
      "000110000",
      "000010000",
    ];
    pattern.forEach((row, j) =>
      [...row].forEach((v, i) => {
        if (+v) rect(x + (i - 4.5) * k, y + (j - 12) * k, k, k, p[+v]);
      }),
    );
  }
  [
    [157, 719, 3.5],
    [310, 711, 2.5],
    [552, 715, 3.2],
    [735, 703, 2.4],
    [941, 729, 3.8],
    [388, 811, 3],
    [1066, 775, 4.5],
    [1315, 811, 3.5],
    [1511, 782, 4],
  ].forEach(([x, y, k]) => grass(x, y, k));
  flower(955, 787, 5.3, true);
  flower(1000, 767, 4.8, false);
  function ledge(x: number, y: number, w: number, h: number) {
    ctx.save();
    ctx.translate(x, y);
    rect(0, h + 10, w + 18, 18, "#11352138");
    dirt(0, h, w, 230, true);
    topsoil(0, 0, w, h, 13, 8, 0.4);
    ctx.save();
    ctx.transform(0.18, -0.16, 0, 1, w, h);
    dirt(0, 0, 135, 240, true);
    rect(0, 0, 135, 230, "#12162157");
    topsoil(0, -h, 135, h, 10, 8, 0);
    ctx.restore();
    ctx.restore();
  }
  ledge(-42, 668, 130, 56);
  flower(19, 704, 4.9, false);
  flower(68, 703, 5.5, true);
  ctx.save();
  ctx.translate(1600, 0);
  ctx.scale(-1, 1);
  ledge(-28, 679, 123, 63);
  ctx.restore();
  grass(1575, 715, 4.4);

  // The light stays on the little stone cap, well clear of the form.
  function lamp(x: number, y: number, k: number) {
    const p = colors(
      "000000 3c3743 544d4f 77665b 9b7845 c59952 e9b552 ffdf87 fff1b3",
      "000000 181a32 3c3244 664954 a86433 e27b30 ffaa38 ffe783 fffbd7",
    );
    const pattern = [
      "00011111000",
      "00010002000",
      "00020003000",
      "00032222000",
      "00111111100",
      "11223332111",
      "01111111110",
      "01266566210",
      "01477777410",
      "01478887410",
      "01488888410",
      "01488888410",
      "01478887410",
      "01477777410",
      "01266666210",
      "11122322111",
      "01111111110",
    ];
    shade(x, y, 13 * k);
    pattern.forEach((row, j) =>
      [...row].forEach((v, i) => {
        if (+v) rect(x + (i - 5.5) * k, y + (j - pattern.length) * k, k, k, p[+v]);
      }),
    );
    if (night) {
      light(x, y - 6 * k, 18 * k, "#ff9c2280");
      light(x, y - 6 * k, 7 * k, "#ffcf6c96");
      light(x, y + k, 12 * k, "#ffb02f49");
    }
  }
  lamp(1537, 715, 5);
  ctx.restore();

  // A deeper block below the grass line, sampled with staggered offsets.
  // Keep it in the same seeded cache so every fleck matches across palettes.
  for (let y = 900; y < 1060; y += 10) {
    for (let x = 0; x < 1600; x += 10) {
      rect(x, y, 10, 10, pick(earth));
      if (rand() < .24) rect(x, y, 5, 5, select("#512d242b", "#11082d30"));
    }
  }
  rect(0, 900, 1600, 160, select("#2c1e1a37", "#13122f3f"));
}
