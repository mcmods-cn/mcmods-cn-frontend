import { BlueprintLimitError, groupBlueprint, parseBlueprint } from './blueprint'

import { structureSceneBudget } from './structureSceneBudget.mts'

const scope = self as unknown as { postMessage(value: unknown, transfer?: Transferable[]): void }
self.onmessage = ({ data }: MessageEvent<{ input: Uint8Array; name: string }>) => {
  try {
    const result = parseBlueprint(data.input, data.name)
    const palette = groupBlueprint(result)
    // Even fallback states need a primary mesh. Reject impossible scenes before cloning them.
    if (palette.size > structureSceneBudget.maxDrawCalls) throw new BlueprintLimitError('budget', structureSceneBudget.maxDrawCalls)
    const { blocks, groups, ...metadata } = result
    scope.postMessage({ kind: 'header', metadata, count: blocks.length })
    for (const [key, { state, blockIndices }] of palette) {
      scope.postMessage({ kind: 'state', key, state })
      for (let start = 0; start < blockIndices.length; start += 8192) {
        const count = Math.min(8192, blockIndices.length - start)
        const batch = new Int32Array(count * 4)
        const entities = new Map<number, Record<string, unknown>>()
        for (let j = 0; j < count; j++) {
          const index = blockIndices[start + j]
          const block = blocks[index]
          batch[j * 4] = index
          batch.set(block.position, j * 4 + 1)
          if (block.blockEntity) entities.set(index, block.blockEntity)
        }
        scope.postMessage({ kind: 'blocks', batch, entities }, [batch.buffer])
      }
    }
    groups?.clear()
    scope.postMessage({ kind: 'done' })
  } catch (error) {
    scope.postMessage(error instanceof BlueprintLimitError
      ? { kind: 'error', code: error.code, limit: error.limit }
      : { kind: 'error', code: 'format' })
  }
}
