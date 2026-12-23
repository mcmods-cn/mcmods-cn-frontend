import { disposeMeshResources as disposeStructureGroup } from './meshResources.mts'
import * as THREE from 'three'
import { buildMinecraftBlockModel } from './minecraftBlockModel'
import { groupBlueprint, type BlueprintBlock, type BlueprintState, type StructureBlueprint } from './blueprint'
import {
  structureSceneBudget,
  StructureSceneBudgetError,
  assertStructureSceneUsage,
  packInstanceLayers,
  packedMeshUsage,
  selectPackedInstanceLayers,
  structureSceneTrackedBytes,
  type PackedInstanceLayers,
  type StructureSceneUsage,
} from './structureSceneBudget.mts'
import { modelTexturesReady } from './modelTextures.mts'
import { meshTextures } from './meshResources.mts'
import type { AssetSource } from './types'
import { abortReason, isAbortError, throwIfAborted } from './structureLoadControl.mts'

const modelLoadConcurrency = 6

export interface StructureSceneResult {
  group: THREE.Group
  modeledStateCount: number
  fallbackStateCount: number
  fallbackBlockCount: number
  cullableFaceInstances: number
  renderedCullableFaceInstances: number
  culledFaceInstances: number
  drawCallCount: number
  instanceCount: number
  contextCapacity: number
  trackedInstanceBytes: number
  missingStates: Array<{ state: string; reason: string; blocks: number }>
}

export interface StructureSceneOptions {
  cullInvisibleFaces?: boolean
  signal?: AbortSignal
}

export async function buildStructureScene(
  bundle: AssetSource,
  blueprint: StructureBlueprint,
  onProgress?: (finished: number, total: number, state: string) => void,
  options: StructureSceneOptions = {},
): Promise<StructureSceneResult> {
  const signal = options.signal
  throwIfAborted(signal)
  const stateGroups = groupBlueprint(blueprint, signal)
  if (stateGroups.size > structureSceneBudget.maxDrawCalls) {
    throw new StructureSceneBudgetError('Palette exceeds draw budget', structureSceneBudget.maxDrawCalls)
  }
  const blockLayers = new Int32Array(blueprint.blocks.length)
  for (let i = 0; i < blueprint.blocks.length; i++) blockLayers[i] = blueprint.blocks[i].position[1]

  const result = new THREE.Group()
  result.name = blueprint.name
  const missingStates: StructureSceneResult['missingStates'] = []
  let modeledStateCount = 0
  let fallbackStateCount = 0
  let fallbackBlockCount = 0
  let cullableFaceInstances = 0
  let renderedCullableFaceInstances = 0
  let culledFaceInstances = 0
  let usage: StructureSceneUsage = {
    blockCount: blueprint.blocks.length,
    instanceCount: 0,
    packedIndexCount: 0,
    contextCapacity: 0,
    layerEntryCount: 0,
    drawCallCount: 0,
  }
  let finished = 0

  const entries = Array.from(stateGroups.entries())
  const occupied = new Map<number, number>()
  const prototypes = new Map<string, THREE.Group>()
  const failures = new Map<string, string>()
  let cursor = 0
  const loadNext = async () => {
    while (cursor < entries.length) {
      throwIfAborted(signal)
      const entry = entries[cursor++]
      if (!entry) return
      const [key, stateGroup] = entry
      onProgress?.(finished, entries.length, key)
      let prototype: THREE.Group | undefined
      try {
        prototype = await buildMinecraftBlockModel(bundle, stateGroup.state.id, stateGroup.state.properties, undefined, signal)
        throwIfAborted(signal)
        prototypes.set(key, prototype)
      } catch (error) {
        prototypes.delete(key)
        if (prototype) disposeStructureGroup(prototype)
        if (isAbortError(error)) throw error
        failures.set(key, error instanceof Error ? error.message : String(error))
      }
      finished++
      onProgress?.(finished, entries.length, key)
      if (finished % 12 === 0) await nextFrame(signal)
    }
  }
  try {
    const outcomes = await Promise.allSettled(Array.from(
      { length: Math.min(modelLoadConcurrency, entries.length) },
      () => loadNext(),
    ))
    const rejected = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected')
    if (rejected) throw rejected.reason
    // A model without a cullface never samples an adjoining mask. Such scenes
    // can start drawing immediately while their images are still downloading.
    let samplesNeighbors = false
    for (const model of prototypes.values()) model.traverse(object => {
      if (object.userData.cullFace) samplesNeighbors = true
    })
    if (samplesNeighbors && options.cullInvisibleFaces !== false) {
      await Promise.all([...prototypes].map(async ([key, model]) => {
        await modelTexturesReady(meshTextures(model))
        throwIfAborted(signal)
        const mask = occlusionMask(model)
        if (mask) for (const index of stateGroups.get(key)!.blockIndices) {
          const pos = packedPositionKey(...blueprint.blocks[index].position, blueprint.size)
          if (pos !== undefined) occupied.set(pos, mask)
        }
      }))
    }
    for (const [key, group] of entries) {
      throwIfAborted(signal)
      const prototype = prototypes.get(key)
      let modeled = false
      if (prototype) {
        try {
          const stats = addPrototypeInstances(result, prototype, blueprint, group.blockIndices, blockLayers,
            key, occupied, usage, options.cullInvisibleFaces !== false, signal)
          cullableFaceInstances += stats.cullableFaceInstances
          renderedCullableFaceInstances += stats.renderedCullableFaceInstances
          culledFaceInstances += stats.culledFaceInstances
          usage = addInstanceUsage(usage, stats)
          modeledStateCount++
          modeled = true
        } catch (error) {
          // Admission runs before allocating any WebGL mesh for this state.
          if (!(error instanceof StructureSceneBudgetError)) throw error
          disposeStructureGroup(prototype)
          failures.set(key, error.code)
        }
        prototypes.delete(key)
      }
      if (!modeled) {
        const stats = addFallbackInstances(result, group.state, blueprint, group.blockIndices, blockLayers, key, usage, signal)
        usage = addInstanceUsage(usage, stats)
        missingStates.push({ state: key, reason: failures.get(key) ?? 'Unavailable', blocks: group.blockIndices.length })
        fallbackStateCount++
        fallbackBlockCount += group.blockIndices.length
      }
      if ((modeledStateCount + fallbackStateCount) % 12 === 0) await nextFrame(signal)
    }
    throwIfAborted(signal)
  } catch (error) {
    for (const prototype of prototypes.values()) disposeStructureGroup(prototype)
    disposeStructureGroup(result)
    throw error
  }

  return {
    group: result,
    modeledStateCount,
    fallbackStateCount,
    fallbackBlockCount,
    cullableFaceInstances,
    renderedCullableFaceInstances,
    culledFaceInstances,
    drawCallCount: usage.drawCallCount,
    instanceCount: usage.instanceCount,
    contextCapacity: usage.contextCapacity,
    trackedInstanceBytes: structureSceneTrackedBytes(usage),
    missingStates,
  }
}

interface PrototypeInstanceStats extends Omit<StructureSceneUsage, 'blockCount'> {
  cullableFaceInstances: number
  renderedCullableFaceInstances: number
  culledFaceInstances: number
}

function addPrototypeInstances(
  target: THREE.Group,
  prototype: THREE.Group,
  blueprint: StructureBlueprint,
  blockIndices: number[],
  blockLayers: Int32Array,
  key: string,
  occupied: Map<number, number>,
  usage: StructureSceneUsage,
  cullInvisibleFaces: boolean,
  signal?: AbortSignal,
): PrototypeInstanceStats {
  throwIfAborted(signal)
  prototype.scale.setScalar(1 / 16)
  prototype.updateMatrixWorld(true)
  let stats: PrototypeInstanceStats = {
    cullableFaceInstances: 0, renderedCullableFaceInstances: 0, culledFaceInstances: 0,
    instanceCount: 0, packedIndexCount: 0, contextCapacity: 0, layerEntryCount: 0, drawCallCount: 0,
  }
  const parts: Array<{ object: THREE.Mesh; packed: PackedInstanceLayers; boundaryDirection: number }> = []
  function addPart(object: THREE.Mesh, indices: number[], boundaryDirection = 0) {
    if (!indices.length) return
    const pending = addInstanceUsage(usage, stats)
    // Reserve all CPU indices before packing. Cut matrices depend on the largest layer.
    assertStructureSceneUsage({
      ...pending,
      instanceCount: pending.instanceCount + (boundaryDirection ? 0 : indices.length),
      packedIndexCount: pending.packedIndexCount + indices.length,
      drawCallCount: pending.drawCallCount + 1,
    })
    const packed = packInstanceLayers(indices, blockLayers, signal)
    const sourceMaterial = object.material
    const materials: THREE.Material[] = Array.isArray(sourceMaterial)
      ? object.geometry.groups.map((group: { materialIndex?: number }) => sourceMaterial[group.materialIndex ?? 0]).filter(Boolean)
      : [sourceMaterial]
    const calls = (context: boolean) => materials.reduce((count, mat) =>
      count + (mat.side === THREE.DoubleSide && (context || mat.transparent && !mat.forceSinglePass) ? 2 : 1), 0)
    stats = addInstanceUsage(stats, packedMeshUsage(packed, Boolean(boundaryDirection), calls(false), calls(true)))
    assertStructureSceneUsage(addInstanceUsage(usage, stats))
    parts.push({ object, packed, boundaryDirection })
  }
  prototype.traverse((object) => {
    throwIfAborted(signal)
    if (!(object instanceof THREE.Mesh) || !object.visible) return
    const cullable = Boolean(object.userData.cullFace)
    const neighborOffset = cullInvisibleFaces && cullable ? cullingNeighborOffset(object) : undefined
    const boundaryIndices: number[] = []
    let visibleBlockIndices = blockIndices
    if (neighborOffset) {
      visibleBlockIndices = []
      for (let position = 0; position < blockIndices.length; position++) {
        abortCheckpoint(signal, position)
        const blockIndex = blockIndices[position]!
        if (!hasCullingNeighbor(blueprint.blocks[blockIndex]!, neighborOffset, occupied, blueprint.size)) {
          visibleBlockIndices.push(blockIndex)
        } else if (neighborOffset[1]) {
          boundaryIndices.push(blockIndex)
        }
      }
    }
    if (cullable) {
      stats.cullableFaceInstances += blockIndices.length
      stats.renderedCullableFaceInstances += visibleBlockIndices.length
      stats.culledFaceInstances += blockIndices.length - visibleBlockIndices.length
    }
    addPart(object, visibleBlockIndices)
    addPart(object, boundaryIndices, neighborOffset?.[1])
  })
  if (!parts.length) {
    if (!stats.culledFaceInstances) throw new Error('方块模型没有可实例化 Mesh')
    disposeStructureGroup(prototype)
    return stats
  }
  for (let index = 0; index < parts.length; index++) {
    throwIfAborted(signal)
    const { object, packed, boundaryDirection } = parts[index]!
    const mesh = createStructureInstancedMesh(
      object.geometry,
      object.material,
      blueprint.blocks,
      packed,
      object.matrixWorld,
      `${key}#${index}`,
      signal,
      boundaryDirection,
    )
    target.add(mesh)
  }
  return stats
}

function hasCullingNeighbor(
  block: BlueprintBlock,
  offset: [number, number, number],
  occupied: Map<number, number>,
  size: [number, number, number],
) {
  const neighbor = packedPositionKey(
    block.position[0] + offset[0],
    block.position[1] + offset[1],
    block.position[2] + offset[2],
    size,
  )
  return neighbor !== undefined && Boolean((occupied.get(neighbor) ?? 0) & faceBit(-offset[0], -offset[1], -offset[2]))
}

function faceBit(x: number, y: number, z: number) {
  return x ? (x > 0 ? 1 : 2) : y ? (y > 0 ? 4 : 8) : (z > 0 ? 16 : 32)
}

// A full plane can occlude only when its own decoded pixels are known opaque.
// Missing textures, slabs, rotated elements and approximations remain visible.
function occlusionMask(prototype: THREE.Group) {
  let mask = 0
  prototype.updateMatrixWorld(true)
  prototype.traverseVisible(object => {
    if (!(object instanceof THREE.Mesh) || !object.userData.fullFace || !object.material.forceSinglePass) return
    const normal = directionVector(object.userData.fullFace)
    if (!normal) return
    normal.applyQuaternion(object.getWorldQuaternion(tempQuaternion))
    if (Math.max(Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)) < .999999) return
    mask |= faceBit(Math.round(normal.x), Math.round(normal.y), Math.round(normal.z))
  })
  return mask
}

function cullingNeighborOffset(object: THREE.Object3D): [number, number, number] | undefined {
  const normal = directionVector(String(object.userData.cullFace))
  if (!normal) return undefined
  object.getWorldQuaternion(tempQuaternion)
  normal.applyQuaternion(tempQuaternion)
  const dx = Math.abs(normal.x) > 0.9 ? Math.sign(normal.x) : 0
  const dy = Math.abs(normal.y) > 0.9 ? Math.sign(normal.y) : 0
  const dz = Math.abs(normal.z) > 0.9 ? Math.sign(normal.z) : 0
  return Math.abs(dx) + Math.abs(dy) + Math.abs(dz) === 1 ? [dx, dy, dz] : undefined
}

const tempQuaternion = new THREE.Quaternion()
function directionVector(direction: string) {
  switch (direction) {
    case 'down': return new THREE.Vector3(0, -1, 0)
    case 'up': return new THREE.Vector3(0, 1, 0)
    case 'north': return new THREE.Vector3(0, 0, -1)
    case 'south': return new THREE.Vector3(0, 0, 1)
    case 'west': return new THREE.Vector3(-1, 0, 0)
    case 'east': return new THREE.Vector3(1, 0, 0)
    default: return undefined
  }
}

function addFallbackInstances(
  target: THREE.Group,
  state: BlueprintState,
  blueprint: StructureBlueprint,
  blockIndices: number[],
  blockLayers: Int32Array,
  key: string,
  usage: StructureSceneUsage,
  signal?: AbortSignal,
): PrototypeInstanceStats {
  throwIfAborted(signal)
  const packed = packInstanceLayers(blockIndices, blockLayers, signal)
  const stats = {
    ...packedMeshUsage(packed, false),
    cullableFaceInstances: 0, renderedCullableFaceInstances: 0, culledFaceInstances: 0,
  }
  assertStructureSceneUsage(addInstanceUsage(usage, stats))
  const fluid = state.id.includes('water') || state.id.includes('lava') || state.id.includes('fluid')
  const material = new THREE.MeshStandardMaterial({
    color: fallbackColor(state.id),
    roughness: fluid ? 0.25 : 0.82,
    metalness: fluid ? 0.05 : 0,
    transparent: fluid,
    opacity: fluid ? 0.68 : 1,
    depthWrite: !fluid,
  })
  const geometry = new THREE.BoxGeometry(0.94, 0.94, 0.94)
  const mesh = createStructureInstancedMesh(geometry, material, blueprint.blocks, packed, identityMatrix, `${key}#fallback`, signal)
  mesh.userData.fallback = true
  target.add(mesh)
  return stats
}

interface StructureMeshInstanceData {
  boundaryDirection: number
  packed: PackedInstanceLayers
  prototypeMatrix: THREE.Matrix4
  contextBlockIndices: Uint32Array
  contextMesh?: THREE.InstancedMesh
  viewKey: string
}

const identityMatrix = new THREE.Matrix4()

function createStructureInstancedMesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material | THREE.Material[],
  blocks: BlueprintBlock[],
  packed: PackedInstanceLayers,
  prototypeMatrix: THREE.Matrix4,
  name: string,
  signal?: AbortSignal,
  boundaryDirection = 0,
) {
  throwIfAborted(signal)
  const capacity = packedMeshUsage(packed, Boolean(boundaryDirection))
  const mesh = new THREE.InstancedMesh(geometry, material, capacity.instanceCount)
  mesh.name = name
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const data: StructureMeshInstanceData = {
    boundaryDirection,
    packed,
    prototypeMatrix: prototypeMatrix.clone(),
    contextBlockIndices: new Uint32Array(capacity.contextCapacity),
    viewKey: 'visible',
  }
  mesh.userData.structureInstanceData = data
  const initial = boundaryDirection ? emptyBlockIndices : packed.blockIndices
  mesh.userData.structureActiveBlockIndices = initial
  writeBlockInstances(mesh, blocks, initial, data.prototypeMatrix, signal)
  updateInstanceBounds(mesh)
  return mesh
}

export function setStructureMeshLayerView(
  mesh: THREE.InstancedMesh,
  blocks: BlueprintBlock[],
  minLayer: number,
  maxLayer: number,
  outsideMode: 'visible' | 'transparent' | 'hidden',
  showBelow: boolean,
  showAbove: boolean,
) {
  const data = mesh.userData.structureInstanceData as StructureMeshInstanceData | undefined
  if (!data) return
  const viewKey = outsideMode === 'visible'
    ? 'visible'
    : `${outsideMode}:${Math.min(minLayer, maxLayer)}:${Math.max(minLayer, maxLayer)}:${showBelow}:${showAbove}`
  if (data.viewKey === viewKey) return
  if (outsideMode === 'visible') {
    const active = data.boundaryDirection ? emptyBlockIndices : data.packed.blockIndices
    writeBlockInstances(mesh, blocks, active, data.prototypeMatrix)
    mesh.userData.structureActiveBlockIndices = active
    updateInstanceBounds(mesh)
    clearContextMesh(data)
    data.viewKey = viewKey
    return
  }

  const lower = Math.min(minLayer, maxLayer)
  const upper = Math.max(minLayer, maxLayer)
  // An occluded upper/lower face is exposed at the cut. A translucent
  // context layer also needs its outward face at the next cut.
  const selection = selectPackedInstanceLayers(data.packed,
    data.boundaryDirection > 0 ? upper : lower,
    data.boundaryDirection < 0 ? lower : upper,
    showBelow && data.boundaryDirection <= 0, showAbove && data.boundaryDirection >= 0)
  const primary = data.packed.blockIndices.subarray(selection.primaryStart, selection.primaryEnd)
  writeBlockInstances(mesh, blocks, primary, data.prototypeMatrix)
  mesh.userData.structureActiveBlockIndices = primary
  updateInstanceBounds(mesh)

  if (outsideMode === 'transparent') {
    const below = data.packed.blockIndices.subarray(selection.belowStart, selection.belowEnd)
    const above = data.packed.blockIndices.subarray(selection.aboveStart, selection.aboveEnd)
    const contextCount = below.length + above.length
    if (contextCount > data.contextBlockIndices.length) throw new Error('Structure context layer capacity was underestimated')
    data.contextBlockIndices.set(below, 0)
    data.contextBlockIndices.set(above, below.length)
    if (contextCount) {
      const context = ensureContextMesh(mesh, data)
      const active = data.contextBlockIndices.subarray(0, contextCount)
      writeBlockInstances(context, blocks, active, data.prototypeMatrix)
      context.userData.structureActiveBlockIndices = active
      updateInstanceBounds(context)
    } else {
      clearContextMesh(data)
    }
  } else {
    clearContextMesh(data)
  }
  data.viewKey = viewKey
}

export function structureBlockAtInstance(mesh: THREE.InstancedMesh, instanceID: number, blocks: BlueprintBlock[]) {
  const indices = mesh.userData.structureActiveBlockIndices as Uint32Array | undefined
  const blockIndex = indices?.[instanceID]
  return blockIndex === undefined ? undefined : blocks[blockIndex]
}

function ensureContextMesh(mesh: THREE.InstancedMesh, data: StructureMeshInstanceData) {
  if (data.contextMesh) return data.contextMesh
  const context = new THREE.InstancedMesh(mesh.geometry, transparentMaterial(mesh.material), data.contextBlockIndices.length)
  context.name = `${mesh.name}#layer-context`
  context.userData.layerContext = true
  context.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.parent?.add(context)
  data.contextMesh = context
  return context
}

function clearContextMesh(data: StructureMeshInstanceData) {
  if (!data.contextMesh) return
  data.contextMesh.count = 0
  data.contextMesh.userData.structureActiveBlockIndices = emptyBlockIndices
  data.contextMesh.instanceMatrix.needsUpdate = true
}

const emptyBlockIndices = new Uint32Array(0)

function writeBlockInstances(
  mesh: THREE.InstancedMesh,
  blocks: BlueprintBlock[],
  blockIndices: Uint32Array,
  prototypeMatrix: THREE.Matrix4,
  signal?: AbortSignal,
) {
  const translation = new THREE.Matrix4()
  const matrix = new THREE.Matrix4()
  for (let instanceIndex = 0; instanceIndex < blockIndices.length; instanceIndex++) {
    abortCheckpoint(signal, instanceIndex)
    const block = blocks[blockIndices[instanceIndex]!]!
    translation.makeTranslation(block.position[0] + 0.5, block.position[1] + 0.5, block.position[2] + 0.5)
    matrix.multiplyMatrices(translation, prototypeMatrix)
    mesh.setMatrixAt(instanceIndex, matrix)
  }
  mesh.count = blockIndices.length
  mesh.instanceMatrix.needsUpdate = true
}

function updateInstanceBounds(mesh: THREE.InstancedMesh) {
  if (!mesh.count) return
  mesh.computeBoundingBox()
  mesh.computeBoundingSphere()
}

function addInstanceUsage<T extends Omit<StructureSceneUsage, 'blockCount'>>(usage: T, stats: Omit<StructureSceneUsage, 'blockCount'>): T {
  return {
    ...usage,
    instanceCount: usage.instanceCount + stats.instanceCount,
    packedIndexCount: usage.packedIndexCount + stats.packedIndexCount,
    contextCapacity: usage.contextCapacity + stats.contextCapacity,
    layerEntryCount: usage.layerEntryCount + stats.layerEntryCount,
    drawCallCount: usage.drawCallCount + stats.drawCallCount,
    meshCount: (usage.meshCount ?? 0) + (stats.meshCount ?? 0),
  }
}

function packedPositionKey(x: number, y: number, z: number, size: [number, number, number]) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)
    || x < 0 || y < 0 || z < 0 || x >= size[0] || y >= size[1] || z >= size[2]) {
    return undefined
  }
  return x + size[0] * (z + size[2] * y)
}

function transparentMaterial(material: THREE.Material | THREE.Material[]): THREE.Material | THREE.Material[] {
  const clone = (entry: THREE.Material) => {
    const result = entry.clone()
    result.transparent = true
    result.opacity = 0.16
    result.depthWrite = false
    // Layer context is translucent even when the source PNG is fully opaque.
    result.forceSinglePass = false
    return result
  }
  return Array.isArray(material) ? material.map(clone) : clone(material)
}

function fallbackColor(id: string): THREE.Color {
  if (id.includes('water')) return new THREE.Color('#3978c7')
  if (id.includes('lava')) return new THREE.Color('#ef6a19')
  let hash = 2166136261
  for (let index = 0; index < id.length; index++) {
    hash ^= id.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return new THREE.Color().setHSL(((hash >>> 0) % 360) / 360, 0.32, 0.48)
}

export { disposeStructureGroup }

function abortCheckpoint(signal: AbortSignal | undefined, position: number) {
  if ((position & 2047) === 0) throwIfAborted(signal)
}

function nextFrame(signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      cancelAnimationFrame(frame)
      reject(abortReason(signal!, 'Structure scene build was cancelled'))
    }
    const frame = requestAnimationFrame(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    })
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) onAbort()
  })
}
