import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";

const source = new URL("./icons/icon-exp.svg", import.meta.url);
const destination = new URL("../public/mc-icons/icon-exp.svg", import.meta.url);

// This source uses only absolute moveto at the start of each path and
// inherited defaults plus solid fills. Do not concatenate arbitrary SVGs.
export function compactIcon(svg, precision) {
  const paths = [];
  const start = svg.indexOf("<path ");
  const tail = svg.slice(start, svg.indexOf("</svg>")).trim();
  const unmatched = tail.replace(/<path d="(M[^"]+)"([^>]*)><\/path>/g, (_, d, paint) => {
    if (!/^\s*(?:fill="#[a-f0-9]{3,8}")?\s*$/i.test(paint)) throw new Error("Unsupported path attributes");
    const data = d.replace(/-?\d+\.\d+/g, token => {
      const number = Number(Number(token).toFixed(precision));
      // An omitted sign can accidentally concatenate two neighboring values.
      return number === 0 && token.startsWith("-") ? " 0" : String(number).replace(/^(-?)0\./, "$1.");
    }).replace(/\s+/g, " ").replace(/ (?=-)/g, "");
    const previous = paths.at(-1);
    if (previous?.paint === paint) previous.d += data;
    else paths.push({ paint, d: data });
    return "";
  });
  if (start < 0 || !paths.length || unmatched.trim()) throw new Error("Unsupported icon source");
  return svg.slice(0, start).trim() + "\n" + paths.map(({ paint, d }) => '<path d="' + d + '"' + paint + '/>').join("\n") + "\n</svg>\n";
}

export async function compareIcons(original, compact) {
  const deltas = [];
  for (const width of [16, 18, 22, 32, 44, 64]) {
    const render = svg => sharp(Buffer.from(svg), { density: 144 }).resize(width, width).ensureAlpha().raw().toBuffer();
    const [before, after] = await Promise.all([render(original), render(compact)]);
    let total = 0, max = 0;
    for (let i = 0; i < before.length; i++) {
      const alpha = i | 3;
      const value = pixels => i === alpha ? pixels[i] : pixels[i] * pixels[alpha] / 255;
      const diff = Math.abs(value(before) - value(after));
      total += diff;
      max = Math.max(max, diff);
    }
    deltas.push({ width, mean: total / before.length, max });
  }
  return deltas;
}

export async function checkIcon(update = false) {
  const original = await readFile(source, "utf8");
  const compact = compactIcon(original, 3);
  if (compact.length > 15000) throw new Error("Experience icon grew beyond budget");
  const deltas = await compareIcons(original, compact);
  if (deltas.some(d => d.mean > 0.15 || d.max > 12)) throw new Error("Experience icon pixel regression: " + JSON.stringify(deltas));
  if (update) await writeFile(destination, compact);
  else if ((await readFile(destination, "utf8")).replaceAll("\r\n", "\n") !== compact.replaceAll("\r\n", "\n")) {
    throw new Error("Regenerate with node scripts/compact-icon.mjs --write");
  }
  return { source: original.length, bytes: compact.length, paths: compact.match(/<path /g).length, deltas };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(await checkIcon(process.argv.includes("--write")));
}
