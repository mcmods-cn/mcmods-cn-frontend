export const maxCropBytes = 16 * 1024 * 1024;

export function inPixelBudget(width: number, height: number) {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 && width <= 16384 && height <= 16384 && width * height <= 32_000_000;
}

// Inspect the encoded dimensions before allocating a decoded surface. The browser
// still performs a full decode, including orientation and first-frame compositing.
export function cropImageHeader(bytes: ArrayBuffer) {
  const data = new DataView(bytes);
  const u16 = (at: number) => data.getUint16(at);
  const u32 = (at: number) => data.getUint32(at);
  const little24 = (at: number) => data.getUint16(at, true) + 65536 * data.getUint8(at + 2);
  if (data.byteLength < 24) return;
  if (u32(0) === 0x89504e47 && u32(4) === 0x0d0a1a0a && u32(12) === 0x49484452) {
    return { type: "image/png", width: u32(16), height: u32(20) };
  }
  // The creator avatar picker also accepts GIF and APNG. Only the default frame is exported.
  if (u32(0) === 0x47494638 && (u16(4) === 0x3761 || u16(4) === 0x3961)) {
    return { type: "image/gif", width: data.getUint16(6, true), height: data.getUint16(8, true) };
  }
  if (u16(0) === 0xffd8) {
    let i = 2;
    while (i + 9 <= data.byteLength && data.getUint8(i++) === 255) {
      while (i < data.byteLength && data.getUint8(i) === 255) i++;
      if (i + 8 > data.byteLength) break;
      const marker = data.getUint8(i++);
      if (marker === 0xda || marker === 0xd9 || u16(i) < 2) break;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: "image/jpeg", width: u16(i + 5), height: u16(i + 3) };
      }
      i += u16(i);
    }
    return;
  }
  if (u32(0) !== 0x52494646 || u32(8) !== 0x57454250 || data.byteLength < 25) return;
  const type = "image/webp";
  switch (u32(12)) {
    case 0x5650384c: { // VP8L
      const bits = data.getUint32(21, true);
      if (data.getUint8(20) === 0x2f) return { type, width: (bits & 16383) + 1, height: ((bits >>> 14) & 16383) + 1 };
      break;
    }
    case 0x56503858: // VP8X (alpha, animation or metadata)
      if (data.byteLength >= 30) return { type, width: little24(24) + 1, height: little24(27) + 1 };
      break;
    case 0x56503820: // VP8
      if (data.byteLength >= 30) return { type, width: data.getUint16(26, true) & 16383, height: data.getUint16(28, true) & 16383 };
  }
}

export async function validateCrop(blob: Blob | null, type: string, width: number, height: number) {
  if (!blob?.size || blob.size > maxCropBytes || blob.type !== type) throw new Error("Image encoding failed");
  const encoded = cropImageHeader(await blob.slice(0, 32).arrayBuffer());
  if (encoded?.type !== type || encoded.width !== width || encoded.height !== height) throw new Error("Invalid crop");
  return blob;
}
