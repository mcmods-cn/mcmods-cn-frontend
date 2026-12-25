import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const css = readFileSync(new URL("../globals.css", import.meta.url), "utf8");

function luminance(hex: string) {
  const linear = [1, 3, 5].map(start => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

for (const scope of [":root", ".dark"]) {
  test(`design system ${scope} surfaces maintain readable text, focus and control boundaries`, () => {
    const block = css.split(scope + " {")[1].split("}")[0];
    const colors = new Map(Array.from(block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/g),
      ([, name, hex]) => [name, luminance(hex)]));
    function check(text: string, background: string, minimum = 4.5) {
      const a = colors.get(text), b = colors.get(background);
      assert(a !== undefined && b !== undefined, `${text} or ${background} is missing`);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      assert(ratio >= minimum, `${text} on ${background} measures ${ratio} below ${minimum}`);
    }
    for (const surface of ["background", "panel", "panel-subtle", "floating"]) {
      for (const name of ["foreground", "muted", "accent", "blue", "violet", "red", "warning"]) check(name, surface);
      for (const name of ["focus", "control-line"]) check(name, surface, 3);
    }
    for (const tone of ["accent", "warning", "red"]) check(tone, tone + "-soft");
    check("on-accent", "accent");
    check("on-accent", "accent-strong");
  });
}
