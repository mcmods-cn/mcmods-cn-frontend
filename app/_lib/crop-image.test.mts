import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { cropImageHeader, inPixelBudget, validateCrop } from "./crop-image.mts";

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
