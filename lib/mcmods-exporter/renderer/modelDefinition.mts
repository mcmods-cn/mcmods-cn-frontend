import type { AssetSource } from './types'
import { throwIfAborted } from './structureLoadControl.mts'

export type Vec3 = [number, number, number]
export type Vec4 = [number, number, number, number]
export type FaceDirection = 'down' | 'up' | 'north' | 'south' | 'west' | 'east'

export interface ModelFace {
  texture: string
  uv?: Vec4
  rotation?: number
  tintindex?: number
  tint?: string | number
  color?: string | number
  emissive?: boolean
  light_emission?: number
  forge_data?: { block_light?: number; sky_light?: number; color?: string | number }
  neoforge_data?: { block_light?: number; sky_light?: number; color?: string | number }
  cullface?: FaceDirection
}

export interface ModelElement {
  shade?: boolean
  light_emission?: number
  from: Vec3
  to: Vec3
  rotation?: { origin: Vec3; axis: 'x' | 'y' | 'z'; angle: number; rescale?: boolean }
  faces: Partial<Record<FaceDirection, ModelFace>>
}

export interface ModelJson {
  parent?: string
  loader?: string
  'porting_lib:loader'?: string
  'porting_lib:obj_marker'?: unknown
  model?: string
  mtl_override?: string
  mtlOverride?: string
  flip_v?: boolean
  flipV?: boolean
  textures?: Record<string, string>
  elements?: ModelElement[]
  children?: Record<string, ModelJson | string> | (ModelJson | string)[]
  item_render_order?: string[]
  visibility?: Record<string, boolean>
  base?: ModelJson | string
  perspectives?: Record<string, ModelJson>
  frame?: ModelElement[]
  bottomLEDs?: ModelElement[]
  bottomPort?: ModelElement[]
  topLEDs?: ModelElement[]
  topPort?: ModelElement[]
  frontLEDs?: ModelElement[]
  frontPort?: ModelElement[]
  backLEDs?: ModelElement[]
  backPort?: ModelElement[]
  rightLEDs?: ModelElement[]
  rightPort?: ModelElement[]
  leftLEDs?: ModelElement[]
  leftPort?: ModelElement[]
}

export interface ModelApply {
  model?: string
  type?: string
  models?: Array<BlockStateJson | ModelApply>
  x?: number
  y?: number
  uvlock?: boolean
}

export interface BlockStateJson {
  variants?: Record<string, ModelApply | ModelApply[]>
  multipart?: Array<{ when?: unknown; apply: ModelApply | ModelApply[] }>
}

export interface ResolvedModel {
  loader?: string
  objModel?: string
  mtlOverride?: string
  flipV: boolean
  textures: Record<string, string>
  elements: ModelElement[]
  children: Array<{ name: string; model: ResolvedModel }>
  visibility: Record<string, boolean>
  baseModel?: ResolvedModel
  customElementGroups: Record<string, ModelElement[]>
}

export const directions: FaceDirection[] = ['down', 'up', 'north', 'south', 'west', 'east']
const mekanismEnergyCubeGroupNames = [
  'frame',
  'bottomLEDs', 'bottomPort',
  'topLEDs', 'topPort',
  'frontLEDs', 'frontPort',
  'backLEDs', 'backPort',
  'rightLEDs', 'rightPort',
  'leftLEDs', 'leftPort',
] as const

export function splitId(id: string): { namespace: string; path: string } {
  const separator = id.indexOf(':')
  return separator < 0
    ? { namespace: 'minecraft', path: id }
    : { namespace: id.slice(0, separator), path: id.slice(separator + 1) }
}

export function selectApplies(blockState: BlockStateJson, defaultState: Record<string, string>): ModelApply[] {
  if (blockState.variants) {
    const entries = Object.entries(blockState.variants)
    const selected = entries.find(([key]) => key && variantMatches(key, defaultState)) ?? entries.find(([key]) => !key) ?? entries[0]
    if (!selected) return []
    const selectedApplies = Array.isArray(selected[1]) ? selected[1].slice(0, 1) : [selected[1]]
    return selectedApplies.flatMap((apply) => expandBlockStateApply(apply, defaultState))
  }
  return (blockState.multipart ?? []).flatMap((part) => {
    if (part.when !== undefined && !multipartConditionMatches(part.when, defaultState)) return []
    const apply = part.apply
    const applies = Array.isArray(apply) ? apply.slice(0, 1) : [apply]
    return applies.flatMap((entry) => expandBlockStateApply(entry, defaultState))
  })
}

function multipartConditionMatches(condition: unknown, state: Record<string, string>): boolean {
  if (!condition || typeof condition !== 'object' || Array.isArray(condition)) return true
  const record = condition as Record<string, unknown>
  return Object.entries(record).every(([property, expected]) => {
    if (property === 'OR' && Array.isArray(expected)) return expected.some(entry => multipartConditionMatches(entry, state))
    if (property === 'AND' && Array.isArray(expected)) return expected.every(entry => multipartConditionMatches(entry, state))
    if (!['string', 'number', 'boolean'].includes(typeof expected)) return false
    const condition = String(expected)
    const inverted = condition.startsWith('!')
    const options = (inverted ? condition.slice(1) : condition).split('|')
    return options.includes(state[property] ?? '') !== inverted
  })
}

function expandBlockStateApply(apply: ModelApply, defaultState: Record<string, string>): ModelApply[] {
  if (!apply.models || !['neoforge:composite', 'forge:composite', 'minecraft:composite'].includes(apply.type ?? '')) return apply.model ? [apply] : []
  return (apply.models ?? []).flatMap((entry) => {
    if ('models' in entry) return expandBlockStateApply(entry as ModelApply, defaultState)
    if ('model' in entry && entry.model) return expandBlockStateApply(entry as ModelApply, defaultState)
    return selectApplies(entry as BlockStateJson, defaultState)
  })
}

function variantMatches(key: string, state: Record<string, string>): boolean {
  if (!key) return true
  return key.split(',').every((pair) => {
    const [name, value] = pair.split('=')
    return name !== undefined && value !== undefined && state[name] === value
  })
}

export async function resolveModel(
  bundle: AssetSource,
  modelId: string,
  visited: Set<string>,
  signal?: AbortSignal,
): Promise<ResolvedModel> {
  throwIfAborted(signal)
  const location = parseLocation(modelId)
  const canonical = `${location.namespace}:${location.path}`
  if (visited.size > 64) throw new Error("Model hierarchy too deep")
  if (visited.has(canonical)) throw new Error(`模型 parent 循环引用：${canonical}`)
  visited.add(canonical)

  try {
    const modelPath = `assets/${location.namespace}/models/${location.path}.json`
    const builtin = bundle.has(modelPath) ? undefined : builtinModel(canonical)
    const current = builtin ?? await bundle.json<ModelJson>(modelPath, signal)
    throwIfAborted(signal)
    return await resolveModelJson(bundle, current, location.namespace, visited, canonical, signal)
  } finally {
    visited.delete(canonical)
  }
}

async function resolveModelJson(
  bundle: AssetSource,
  current: ModelJson,
  namespace: string,
  visited: Set<string>,
  identity: string,
  signal?: AbortSignal,
): Promise<ResolvedModel> {
  throwIfAborted(signal)
  let parent: ResolvedModel | undefined
  if (current.parent) {
    try {
      parent = await resolveModel(bundle, current.parent, visited, signal)
    } catch (error) {
      if (signal?.aborted || !(current.children || current.elements?.length || current.model || current.base)) throw error
    }
  }
  const resolvePart = (part: ModelJson | string, childIdentity: string) => {
    if (visited.size > 64) throw new Error("Model hierarchy too deep")
    if (typeof part === 'string') return resolveModel(bundle, part, visited, signal)
    if (part.model && !part.loader && !part.parent && !part.model.endsWith('.obj')) {
      return resolveModelJson(bundle, { ...part, parent: part.model, model: undefined }, namespace, visited, childIdentity, signal)
    }
    return resolveModelJson(bundle, part, namespace, visited, childIdentity, signal)
  }
  let children = parent?.children ?? []
  if (current.children) {
    children = []
    for (const [name, child] of Object.entries(current.children)) {
      throwIfAborted(signal)
      if (current.visibility?.[name] === false) continue
      const childIdentity = `${identity}#children/${name}`
      if (visited.has(childIdentity)) throw new Error(`模型 children 循环引用：${childIdentity}`)
      visited.add(childIdentity)
      try {
        children.push({ name, model: await resolvePart(child, childIdentity) })
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error
        // Runtime-only children may be absent from an otherwise usable composite.
      } finally {
        visited.delete(childIdentity)
      }
    }
  }
  let baseModel = parent?.baseModel
  if (current.base) {
    const baseIdentity = `${identity}#base`
    if (visited.has(baseIdentity)) throw new Error(`模型 base 循环引用：${baseIdentity}`)
    visited.add(baseIdentity)
    try {
      baseModel = await resolvePart(current.base, baseIdentity)
    } finally {
      visited.delete(baseIdentity)
    }
  }
  return {
    loader: current.loader
      ?? current['porting_lib:loader']
      ?? (current['porting_lib:obj_marker'] !== undefined ? 'porting_lib:obj' : undefined)
      ?? parent?.loader,
    objModel: current.model ?? parent?.objModel,
    mtlOverride: current.mtl_override ?? current.mtlOverride ?? parent?.mtlOverride,
    flipV: current.flip_v ?? current.flipV ?? parent?.flipV ?? false,
    textures: { ...(parent?.textures ?? {}), ...(current.textures ?? {}) },
    elements: current.elements ?? parent?.elements ?? [],
    children,
    visibility: { ...(parent?.visibility ?? {}), ...(current.visibility ?? {}) },
    baseModel,
    customElementGroups: {
      ...(parent?.customElementGroups ?? {}),
      ...readCustomElementGroups(current),
    },
  }
}

function readCustomElementGroups(model: ModelJson): Record<string, ModelElement[]> {
  const groups: Record<string, ModelElement[]> = {}
  for (const name of mekanismEnergyCubeGroupNames) {
    const elements = model[name]
    if (Array.isArray(elements)) groups[name] = elements
  }
  return groups
}

export function mekanismEnergyCubeElements(model: ResolvedModel): ModelElement[] {
  const groups = model.customElementGroups
  if (!groups.frame?.length) {
    throw new Error('mekanism:energy_cube 模型缺少 frame 元素')
  }
  // Mekanism's item renderer uses active ports on every side when no side NBT
  // exists: front is lit and the other five sides are unlit. Both states render
  // the LED and port geometry, so the website can reproduce the default item
  // model by composing all exported groups in the loader's official order.
  return mekanismEnergyCubeGroupNames.flatMap((name) => groups[name] ?? [])
}

export function resolveTexture(reference: string, textures: Record<string, string>): string | undefined {
  let value = reference
  const seen = new Set<string>()
  while (value.startsWith('#')) {
    const key = value.slice(1)
    if (seen.has(key)) return undefined
    seen.add(key)
    const next = textures[key]
    if (!next || typeof next !== "string") return undefined
    value = next
  }
  return value
}

export function parseLocation(id: string) {
  const separator = id.indexOf(':')
  return separator >= 0
    ? { namespace: id.slice(0, separator), path: id.slice(separator + 1) }
    // ResourceLocation.withDefaultNamespace uses minecraft for unqualified
    // model parents and textures. "block/block" is minecraft:block/block,
    // not <current-mod>:block/block.
    : { namespace: 'minecraft', path: id }
}

function builtinModel(id: string): ModelJson | undefined {
  const cubeFaces = (textures: Partial<Record<FaceDirection, string>>): ModelElement[] => [{
    from: [0, 0, 0], to: [16, 16, 16],
    faces: Object.fromEntries(Object.entries(textures).map(([direction, texture]) => [direction, { texture, cullface: direction }])) as Partial<Record<FaceDirection, ModelFace>>,
  }]
  switch (id) {
    case 'minecraft:builtin/entity':
    case 'minecraft:block/block': return {}
    case 'minecraft:block/cube': return { elements: cubeFaces({ down: '#down', up: '#up', north: '#north', south: '#south', west: '#west', east: '#east' }) }
    case 'minecraft:block/cube_all': return { elements: cubeFaces({ down: '#all', up: '#all', north: '#all', south: '#all', west: '#all', east: '#all' }) }
    case 'minecraft:block/cube_column': return { elements: cubeFaces({ down: '#end', up: '#end', north: '#side', south: '#side', west: '#side', east: '#side' }) }
    case 'minecraft:block/cube_bottom_top': return { elements: cubeFaces({ down: '#bottom', up: '#top', north: '#side', south: '#side', west: '#side', east: '#side' }) }
    case 'minecraft:block/orientable': return { elements: cubeFaces({ down: '#top', up: '#top', north: '#front', south: '#side', west: '#side', east: '#side' }) }
    default: return undefined
  }
}
