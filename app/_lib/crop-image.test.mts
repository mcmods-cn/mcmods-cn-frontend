import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { centeredCrop, cropHandles, cropImageHeader, dragCrop, inPixelBudget, moveCrop, validateCrop } from "./crop-image.mts";

test("all eight crop handles keep the opposite anchor fixed, constrain the ratio and respect source bounds", () => {
  for (const ratio of [1, 16 / 9, 121 / 75, 3 / 4]) {
    const bounds = { width: 683, height: 429, ratio, minWidth: 100 };
    const original = centeredCrop(bounds, 250);
    for (const handle of cropHandles) {
      const ax = handle.includes("e") ? 0 : handle.includes("w") ? 1 : .5;
      const ay = handle.includes("s") ? 0 : handle.includes("n") ? 1 : .5;
      for (const step of [-1000, -30.25, 0, 11.5, 1000]) {
        const crop = dragCrop(original, bounds, handle, step * (1 - 2 * ax), step * (1 - 2 * ay));
        const near = (a: number, b: number) => assert(Math.abs(a - b) < 1e-8, handle + " " + a + " ≠ " + b);
        near(crop.width / crop.height, ratio);
        near(crop.x + ax * crop.width, original.x + ax * original.width);
        near(crop.y + ay * crop.height, original.y + ay * original.height);
        assert(crop.width >= bounds.minWidth && crop.x >= -1e-8 && crop.y >= -1e-8);
        assert(crop.x + crop.width <= bounds.width + 1e-8 && crop.y + crop.height <= bounds.height + 1e-8);
        if (step < 0) assert(crop.width < original.width);
        if (step > 0) assert(crop.width > original.width);
      }
    }
  }
});

test("moving and growing the crop at an image boundary keeps every output pixel inside", () => {
  const bounds = { width: 640, height: 320, ratio: 1, minWidth: 128 };
  const large = centeredCrop(bounds);
  assert.deepEqual(large, { x: 160, y: 0, width: 320, height: 320 });
  const small = centeredCrop(bounds, 60, large);
  const corner = moveCrop(small, bounds, -800, 800);
  assert.deepEqual(corner, { x: 0, y: 192, width: 128, height: 128 });
  assert.deepEqual(centeredCrop(bounds, 900, corner), { x: 0, y: 0, width: 320, height: 320 });
  assert.deepEqual(dragCrop(corner, bounds, "move", 1, -10), { ...corner, x: 1, y: 182 });
});

test("preflight reads VP8, VP8L, VP8X, PNG and JPEG dimensions from actual encoded pixels", async () => {
  const source = sharp({ create: { width: 491, height: 192, channels: 4, background: "#42742466" } });
  for (const [encoder, type] of [
    [source.clone().removeAlpha().webp(), "image/webp"], [source.clone().webp({ lossless: true }), "image/webp"],
    [source.clone().webp(), "image/webp"], [source.clone().png(), "image/png"],
    [source.clone().jpeg({ progressive: true }), "image/jpeg"],
  ] as const) {
    const bytes = Uint8Array.from(await encoder.toBuffer());
    assert.deepEqual(cropImageHeader(bytes.buffer), { width: 491, height: 192, type });
    for (let n = 0; n < 32; n++) assert.doesNotThrow(() => cropImageHeader(bytes.buffer.slice(0, n)));
  }
});

test("reject damaged files, excessive decode surfaces and invalid output bytes", async () => {
  assert.equal(cropImageHeader(new ArrayBuffer(86)), undefined);
  assert(!inPixelBudget(0, 128));
  assert(!inPixelBudget(16400, 1));
  assert(!inPixelBudget(8000, 4001));
  assert(inPixelBudget(8000, 4000));
  const bytes = Uint8Array.from(await sharp({ create: {
    width: 128, height: 128, channels: 4, background: "#00000000",
  } }).png().toBuffer());
  const png = new Blob([bytes], { type: "image/png" });
  assert.equal(await validateCrop(png, "image/png", 128, 128), png);
  await assert.rejects(validateCrop(png, "image/png", 128, 256));
  await assert.rejects(validateCrop(png, "image/webp", 128, 128));
  await assert.rejects(validateCrop(new Blob([bytes], { type: "image/webp" }), "image/webp", 128, 128));
  await assert.rejects(validateCrop(new Blob([], { type: "image/png" }), "image/png", 128, 128));
  await assert.rejects(validateCrop(null, "image/png", 128, 128));
});
