import assert from "node:assert/strict";
import test from "node:test";
import { stickerLimitsFromEnvironment, validStickerImage } from "./sticker-preflight.mts";

test("sticker preflight rejects sizes, mismatched magic, dimensions and animated GIF budgets before decoding", async t => {
  const limits = stickerLimitsFromEnvironment({ STICKER_MAX_EDGE: "32", STICKER_MAX_BYTES: "-1", STICKER_MAX_GIF_FRAMES: "1" });
  assert.equal(limits.bytes, 4 << 20);
  assert.equal(limits.edge, 32);
  const gif = Buffer.from("47494638396101000100800000000000ffffff21f904000a0000002c00000000010001000002024401003b", "hex");
  const file = (data: Buffer) => new File([Uint8Array.from(data)], "test.gif", { type: "image/gif" });
  let decoded = 0;
  Object.defineProperty(globalThis, "createImageBitmap", { configurable: true, value: async () => ({ close() { decoded++; } }) });
  t.after(() => Reflect.deleteProperty(globalThis, "createImageBitmap"));
  const two = Buffer.concat([gif.subarray(0, -1), gif.subarray(19)]);
  const large = Buffer.from(gif);
  large.writeUInt16LE(33, 6);
  assert(!await validStickerImage(file(large), limits));
  assert(!await validStickerImage(file(two), limits));
  assert(!await validStickerImage(file(two), { ...limits, frames: 2, decodedPixels: 1 }));
  assert(!await validStickerImage(file(two), { ...limits, frames: 2, seconds: 0.15 }));
  assert(!await validStickerImage(file(gif.subarray(0, -1)), limits));
  assert(!await validStickerImage(file(gif), { ...limits, bytes: gif.length - 1 }));
  assert(!await validStickerImage(new File([Uint8Array.from(gif)], "test.png", { type: "image/png" }), limits));
  assert.equal(decoded, 0);
  assert(await validStickerImage(file(two), { ...limits, frames: 2 }));
  assert.equal(decoded, 1);
});
