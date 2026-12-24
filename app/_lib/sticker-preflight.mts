// The Next server and the API share the STICKER_MAX_* deployment settings.
// Pass only the six numeric upload limits to the browser.
export function stickerLimitsFromEnvironment(env: Record<string, string | undefined>) {
  function positive(name: string, fallback: number) {
    const value = Number(env["STICKER_MAX_" + name]);
    return Number.isSafeInteger(value) && value > 0 ? value : fallback;
  }
  return {
    bytes: positive("BYTES", 4 << 20), edge: positive("EDGE", 1024), pixels: positive("PIXELS", 4_194_304),
    frames: positive("GIF_FRAMES", 120), decodedPixels: positive("GIF_DECODED_PIXELS", 64_000_000),
    seconds: positive("GIF_DURATION_SECONDS", 30),
  };
}

export type StickerLimits = ReturnType<typeof stickerLimitsFromEnvironment>;

function validAnimation(data: DataView, width: number, height: number, limits: StickerLimits) {
  const byte = (i: number) => data.getUint8(i);
  const word = (i: number) => data.getUint16(i, true);
  const palette = (packed: number) => packed & 128 ? 6 << (packed & 7) : 0;
  let offset = 13 + palette(byte(10));
  let pixels = 0, duration = 0, frames = 0;
  while (offset < data.byteLength) {
    const kind = byte(offset++);
    if (kind === 0x3b) return frames > 0 && offset === data.byteLength;
    if (kind === 0x21) {
      if (byte(offset++) === 0xf9) {
        if (byte(offset) !== 4 || byte(offset + 5) !== 0) return false;
        duration += word(offset + 2);
        if (duration > limits.seconds * 100) return false;
      }
    } else if (kind === 0x2c) {
      const w = word(offset + 4), h = word(offset + 6);
      if (!w || !h || word(offset) + w > width || word(offset + 2) + h > height) return false;
      pixels += w * h;
      if (++frames > limits.frames || pixels > limits.decodedPixels) return false;
      offset += 10 + palette(byte(offset + 8)); // descriptor, optional palette and LZW code size
    } else return false;
    while (byte(offset)) offset += byte(offset) + 1;
    offset++;
  }
  return false;
}

export async function validStickerImage(file: File, limits: StickerLimits) {
  if (!file.size || file.size > limits.bytes) return false;
  const gif = file.type === "image/gif" && /\.gif$/i.test(file.name);
  if (!gif && (file.type !== "image/png" || !/\.png$/i.test(file.name))) return false;
  try {
    const data = new DataView(await file.arrayBuffer());
    if (gif) {
      if (data.getUint32(0) !== 0x47494638 || ![0x3761, 0x3961].includes(data.getUint16(4))) return false;
    } else if (data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a ||
      data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452) return false;
    const width = gif ? data.getUint16(6, true) : data.getUint32(16);
    const height = gif ? data.getUint16(8, true) : data.getUint32(20);
    if (!width || !height || width > limits.edge || height > limits.edge || width * height > limits.pixels) return false;
    if (gif && !validAnimation(data, width, height, limits)) return false;
    const bitmap = await createImageBitmap(file);
    bitmap.close();
    return true;
  } catch {
    return false;
  }
}
