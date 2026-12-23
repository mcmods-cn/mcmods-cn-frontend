import type { CatalogResourceRef } from "./editor-types.ts";

export async function resolveResourceBatches(
  resources: readonly CatalogResourceRef[],
  locale: string,
  send: (body: string) => Promise<Array<CatalogResourceRef & { inputIndex: number }>>,
  signal?: AbortSignal,
) {
  const encoder = new TextEncoder();
  const header = `{"locale":${JSON.stringify(locale)},"items":[`;
  const overhead = encoder.encode(header).byteLength + 2;
  const limit = 8 * 1024 * 1024;
  const batches: { start: number; items: string[]; bytes: number }[] = [];
  for (const [index, { publicId, rawIdentifier, id, kind, registry }] of resources.entries()) {
    const item = JSON.stringify({ publicId, id: rawIdentifier || id, kind, registry });
    const bytes = encoder.encode(item).byteLength;
    let batch = batches.at(-1);
    if (!batch || batch.items.length >= 1000 || batch.bytes + 1 + bytes > limit) {
      batch = { start: index, items: [], bytes: overhead };
      batches.push(batch);
    }
    batch.bytes += bytes + Number(batch.items.length > 0);
    batch.items.push(item);
  }
  const resolved: CatalogResourceRef[] = [];
  const failed: number[] = [];
  let cursor = 0;
  async function run() {
    while (cursor < batches.length) {
      signal?.throwIfAborted();
      const index = cursor++;
      const batch = batches[index];
      try {
        if (batch.bytes > limit) throw new RangeError("resource presentation exceeds request budget");
        const items = await send(header + batch.items.join(",") + "]}");
        for (const { inputIndex, ...resource } of items) {
          if (!Number.isInteger(inputIndex) || inputIndex < 0 || inputIndex >= batch.items.length) throw new RangeError("invalid presentation index");
          const original = batch.start + inputIndex;
          resolved[original] = { ...resource, names: resource.names ?? {}, requestedPublicId: resources[original].publicId };
        }
      } catch {
        signal?.throwIfAborted();
        failed.push(index + 1);
      }
    }
  }
  await Promise.all([run(), run()]);
  return { items: resolved.filter(Boolean), failed: failed.sort((a, b) => a - b) };
}
