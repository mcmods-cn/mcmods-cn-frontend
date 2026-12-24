import type { BlueprintState, StructureBlueprint } from './blueprint'

type DecodeEvent =
  | { kind: 'header'; metadata: Omit<StructureBlueprint, 'blocks' | 'groups'>; count: number }
  | { kind: 'state'; state: BlueprintState; key: string }
  | { kind: 'blocks'; batch: Int32Array; entities: Map<number, Record<string, unknown>> }
  | { kind: 'error'; code: string; limit?: number }
  | { kind: 'done' }

export async function decodeBlueprint(input: Uint8Array, name: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./blueprint.worker.ts', import.meta.url), { name: 'blueprint', type: 'module' })
  const { promise, resolve, reject } = Promise.withResolvers<StructureBlueprint>()
  const abort = () => reject(signal.reason)
  const fail = () => reject(new Error('Blueprint worker unavailable'))
  let result: StructureBlueprint | undefined
  let current: { state: BlueprintState; blockIndices: number[] } | undefined
  let received = 0
  const timeout = setTimeout(fail, 120_000)
  try {
    signal.addEventListener('abort', abort, { once: true })
    worker.onerror = worker.onmessageerror = fail
    worker.onmessage = ({ data }: MessageEvent<DecodeEvent>) => {
      switch (data.kind) {
        case 'error': return reject(Object.assign(new Error(data.code), data))
        case 'header':
          result = { ...data.metadata, blocks: new Array(data.count), groups: new Map() }
          break
        case 'state':
          current = { state: data.state, blockIndices: [] }
          result?.groups?.set(data.key, current)
          break
        case 'blocks': {
          if (!current || !result) return fail()
          const { batch, entities } = data
          for (let i = 0; i < batch.length; i += 4) {
            const index = batch[i]
            current.blockIndices.push(index)
            result.blocks[index] = { state: current.state, position: [batch[i+1], batch[i+2], batch[i+3]] }
            if (entities.has(index)) result.blocks[index].blockEntity = entities.get(index)
            received++
          }
          break
        }
        case 'done': return result && received === result.blocks.length ? resolve(result) : fail()
      }
    }
    const bytes = input.byteLength === input.buffer.byteLength && input.buffer instanceof ArrayBuffer ? input : input.slice()
    worker.postMessage({ input: bytes, name }, [bytes.buffer])
    return await promise
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    worker.terminate()
  }
}
