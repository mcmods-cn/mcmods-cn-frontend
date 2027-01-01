import * as THREE from 'three'
import { disposeMeshResources } from './meshResources.mts'
import { isAbortError, throwIfAborted } from './structureLoadControl.mts'
import type { AssetSource } from './types'
import { directions, splitId, selectApplies, resolveModel, resolveTexture, parseLocation, mekanismEnergyCubeElements,
  type BlockStateJson, type ResolvedModel } from './modelDefinition.mts'
import { faceGeometry, minecraftTintColor } from './modelGeometry.mts'
import { createForgeObjGroup, createIndexedObjGroup } from './objModel.mts'
import { ModelTextureLoader, hasSmallOpaqueImage } from './modelTextures.mts'
export { modelTextureReady, modelTexturesReady } from './modelTextures.mts'

interface ExportedBlockEntityTexture {
  appearance?: string
  path: string
  uv_transform_required?: boolean
}

interface ExportedBlockEntityMeshVertex {
  position: number[]
  uv: number[]
  normal: number[]
}

interface ExportedBlockEntityMeshFace {
  vertices: ExportedBlockEntityMeshVertex[]
}

interface ExportedBlockEntityVariant {
  variantId: string
  objPath: string
  meshPath: string
  vertexCount: number
  quadCount: number
  coordinateSpace: string
  uvSpace: string
  uvOrigin: string
  uvComplete: boolean
  textures: ExportedBlockEntityTexture[]
  meshSha256?: string
  mesh?: {
    schema_version?: string
    coordinate_space?: string
    uv_space?: string
    uv_origin?: string
    vertex_count?: number
    quad_count?: number
    faces?: ExportedBlockEntityMeshFace[]
  }
}

export interface ExportedBlockEntityModel {
  blockId: string
  blockEntityTypeId: string
  modelSource: string
  modelAvailable: boolean
  variants: ExportedBlockEntityVariant[]
}

export async function buildMinecraftBlockModel(
  bundle: AssetSource,
  blockId: string,
  defaultState: Record<string, string> = {},
  blockEntityModel?: ExportedBlockEntityModel,
  signal?: AbortSignal,
  paths?: { blockstatePath?: string; objPath?: string },
): Promise<THREE.Group> {
  throwIfAborted(signal)
  const { namespace, path } = splitId(blockId)
  if (blockEntityModel?.modelAvailable && blockEntityModel.variants.length) {
    try {
      return await createExportedBlockEntityGroup(bundle, blockId, defaultState, blockEntityModel, signal)
    } catch (error) {
      if (isAbortError(error)) throw error
      if (blockEntityModel.modelSource === 'minecraft_chest_layer') throw error
      // Some runtime renderers export atlas-space UVs that cannot be used
      // without the original atlas transform. Fall back to the block model.
    }
  }
  if (paths?.objPath) return createIndexedObjGroup(bundle, paths.objPath, namespace, signal)
  if (namespace === 'minecraft' && isVanillaChest(path)) {
    return createVanillaChestGroup(bundle, path, defaultState, signal)
  }
  const blockStatePath = paths?.blockstatePath || `assets/${namespace}/blockstates/${path}.json`
  const blockState = await bundle.json<BlockStateJson>(blockStatePath, signal)
  throwIfAborted(signal)
  const applies = selectApplies(blockState, defaultState)
  if (!applies.length) throw new Error(`blockstate 没有可渲染 model：${blockStatePath}`)

  const result = new THREE.Group()
  try {
    for (let index = 0; index < applies.length; index++) {
      throwIfAborted(signal)
      const apply = applies[index]!
      if (!apply.model) continue
      const model = await resolveModel(bundle, apply.model, new Set(), signal)
      const modelGroup = await createModelGroup(bundle, model, blockId, defaultState, signal)
      throwIfAborted(signal)
      modelGroup.rotation.order = 'YXZ'
      modelGroup.rotation.x = THREE.MathUtils.degToRad(-(apply.x ?? 0))
      modelGroup.rotation.y = THREE.MathUtils.degToRad(-(apply.y ?? 0))
      result.add(modelGroup)
    }
    return result
  } catch (error) {
    disposeMeshResources(result)
    throw error
  }
}

async function createExportedBlockEntityGroup(
  bundle: AssetSource,
  blockId: string,
  defaultState: Record<string, string>,
  model: ExportedBlockEntityModel,
  signal?: AbortSignal,
): Promise<THREE.Group> {
  throwIfAborted(signal)
  const requestedVariant = defaultState.type ?? defaultState.chest_type
  const variant = model.variants.find((entry) => entry.variantId === requestedVariant && entry.uvComplete)
    ?? model.variants.find((entry) => entry.variantId === 'single' && entry.uvComplete)
    ?? model.variants.find((entry) => entry.variantId === 'default' && entry.uvComplete)
    ?? model.variants.find((entry) => entry.uvComplete)
  if (!variant) throw new Error('exported block entity model has no complete UV variant')
  const mesh = variant.mesh ?? await bundle.mesh?.<NonNullable<ExportedBlockEntityVariant['mesh']>>(variant.meshSha256 ?? '', signal)
  if (!mesh) throw new Error('Mesh missing')
  const faces = mesh.faces ?? []
  if (
    mesh.schema_version !== 'mcmods-uv-quad-mesh/v1'
    || mesh.coordinate_space !== 'block_units'
    || mesh.uv_space !== variant.uvSpace
    || mesh.uv_origin !== variant.uvOrigin
    || faces.length !== variant.quadCount
  ) throw new Error('exported block entity mesh metadata is invalid')
  const texture = variant.textures.find((entry) => entry.appearance === 'default' && !entry.uv_transform_required)
    ?? variant.textures.find((entry) => !entry.uv_transform_required)
  if (!texture?.path) throw new Error('exported block entity model requires an unavailable atlas UV transform')
  const textureURL = bundle.url(texture.path)
  if (!textureURL) throw new Error(`exported block entity texture is missing: ${texture.path}`)

  const positions: number[] = []
  const uvs: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  for (let faceIndex = 0; faceIndex < faces.length; faceIndex++) {
    abortCheckpoint(signal, faceIndex)
    const face = faces[faceIndex]!
    if (face.vertices.length !== 4) throw new Error('exported block entity mesh contains a non-quad face')
    const offset = positions.length / 3
    for (const vertex of face.vertices) {
      if (vertex.position.length !== 3 || vertex.uv.length !== 2 || vertex.normal.length !== 3) {
        throw new Error('exported block entity mesh contains an invalid vertex')
      }
      positions.push(
        (vertex.position[0]! - 0.5) * 16,
        (vertex.position[1]! - 0.5) * 16,
        (vertex.position[2]! - 0.5) * 16,
      )
      const textureV = variant.uvOrigin === 'top_left' ? 1 - vertex.uv[1]! : vertex.uv[1]!
      uvs.push(vertex.uv[0]!, textureV)
      normals.push(vertex.normal[0]!, vertex.normal[1]!, vertex.normal[2]!)
    }
    indices.push(offset, offset + 1, offset + 2, offset, offset + 2, offset + 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setIndex(indices)
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()

  const map = new ModelTextureLoader(bundle, signal).load(texture.path)
  map.colorSpace = THREE.SRGBColorSpace
  map.magFilter = THREE.NearestFilter
  map.minFilter = THREE.NearestMipmapNearestFilter
  const material = new THREE.MeshStandardMaterial({
    map,
    transparent: true,
    alphaTest: 0.05,
    roughness: 0.86,
    metalness: 0,
    side: THREE.DoubleSide,
  })
  const group = new THREE.Group()
  group.add(new THREE.Mesh(geometry, material))
  if (isVanillaChest(splitId(blockId).path)) group.rotation.y = chestFacingRotation(defaultState.facing)
  group.userData.blockEntityRenderer = model.modelSource
  group.userData.blockEntityVariant = variant.variantId
  return group
}

async function createModelGroup(
  bundle: AssetSource,
  model: ResolvedModel,
  blockId: string,
  blockState: Record<string, string>,
  signal?: AbortSignal,
): Promise<THREE.Group> {
  throwIfAborted(signal)
  if (model.loader === 'forge:obj' || model.loader === 'neoforge:obj' || model.loader === 'porting_lib:obj') {
    return createForgeObjGroup(bundle, model, signal)
  }
  if (model.loader === 'forge:composite' || model.loader === 'neoforge:composite' || model.loader === 'porting_lib:composite') {
    return createForgeCompositeGroup(bundle, model, blockId, blockState, signal)
  }
  if (model.loader === 'forge:separate_transforms' || model.loader === 'neoforge:separate_transforms') {
    if (!model.baseModel) throw new Error(`${model.loader} 模型缺少 base`)
    return createModelGroup(bundle, model.baseModel, blockId, blockState, signal)
  }
  if (model.loader === 'forge:empty' || model.loader === 'neoforge:empty' || model.loader === 'porting_lib:empty') {
    return new THREE.Group()
  }
  const elements = model.loader === 'mekanism:energy_cube'
    ? mekanismEnergyCubeElements(model)
    : model.elements
  const group = new THREE.Group()
  const materialCache = new Map<string, THREE.MeshStandardMaterial>()
  for (let elementIndex = 0; elementIndex < elements.length; elementIndex++) {
    abortCheckpoint(signal, elementIndex)
    const element = elements[elementIndex]!
    for (const direction of directions) {
      const face = element.faces[direction]
      if (!face) continue
      const textureId = resolveTexture(face.texture, model.textures)
      if (!textureId) { group.name = "missing-texture"; continue }
      const textureLocation = parseLocation(textureId)
      const texturePath = `assets/${textureLocation.namespace}/textures/${textureLocation.path}.png`
      const url = bundle.url(texturePath)
      if (!url) { group.name = "missing-texture"; continue }
      const tint = minecraftTintColor(blockId, textureId, face.tintindex, blockState)
      const materialKey = `${texturePath}|${tint ?? 'none'}`
      let material = materialCache.get(materialKey)
      if (!material) {
        const texture = new ModelTextureLoader(bundle, signal).load(texturePath, (loaded) => {
          const target = materialCache.get(materialKey)
          // Only opaque independent planes can drop the back/front ordering.
          if (target?.opacity === 1 && hasSmallOpaqueImage(loaded.image)) {
            target.forceSinglePass = true
            target.needsUpdate = true
          }
        })
        texture.colorSpace = THREE.SRGBColorSpace
        texture.magFilter = THREE.NearestFilter
        texture.minFilter = THREE.NearestMipmapNearestFilter
        material = new THREE.MeshStandardMaterial({
          map: texture,
          transparent: true,
          alphaTest: 0.05,
          roughness: 0.86,
          metalness: 0,
          side: THREE.DoubleSide,
          color: tint ?? 0xffffff,
        })
        materialCache.set(materialKey, material)
        // Late PNG completion must not analyze an already disposed material.
        material.addEventListener('dispose', () => materialCache.delete(materialKey))
      }
      const geometry = faceGeometry(element, direction, face)
      const mesh = new THREE.Mesh(geometry, material)
      if (face.cullface) mesh.userData.cullFace = face.cullface
      if (!element.rotation && element.from.every(v => v === 0) && element.to.every(v => v === 16)) {
        mesh.userData.fullFace = direction
      }
      group.add(mesh)
    }
  }
  if (!group.children.length) {
    disposeMeshResources(group)
    if (model.loader) {
      throw new Error(`模型使用自定义 loader：${model.loader}；该 loader 不是标准 Minecraft elements/faces 模型`)
    }
    throw new Error('模型没有可渲染的 faces，或导出包缺少引用贴图')
  }
  return group
}

async function createForgeCompositeGroup(
  bundle: AssetSource,
  model: ResolvedModel,
  blockId: string,
  blockState: Record<string, string>,
  signal?: AbortSignal,
): Promise<THREE.Group> {
  throwIfAborted(signal)
  if (!model.children.length) throw new Error(`${model.loader} 模型缺少 children 子模型`)
  const group = new THREE.Group()
  const failures: string[] = []
  for (const child of model.children) {
    throwIfAborted(signal)
    if (model.visibility[child.name] === false) continue
    try {
      const childGroup = await createModelGroup(bundle, child.model, blockId, blockState, signal)
      childGroup.name = child.name
      group.add(childGroup)
    } catch (error) {
      if (isAbortError(error)) {
        disposeMeshResources(group)
        throw error
      }
      failures.push(`${child.name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (!group.children.length) {
    const detail = failures.length ? failures.join('；') : '全部 children 均被 visibility 隐藏'
    throw new Error(`${model.loader} 没有可渲染子模型：${detail}`)
  }
  if (failures.length) group.userData.compositeWarnings = failures
  return group
}

function isVanillaChest(path: string): boolean {
  return path === 'chest' || path === 'trapped_chest' || path === 'ender_chest'
}

function createVanillaChestGroup(
  bundle: AssetSource,
  path: string,
  state: Record<string, string>,
  signal?: AbortSignal,
): THREE.Group {
  throwIfAborted(signal)
  // Vanilla chests use a BlockEntityWithoutLevelRenderer and therefore have
  // no elements/faces model. The exported particle texture provides a stable
  // resource-backed approximation when entity textures are unavailable.
  const textureId = path === 'ender_chest' ? 'minecraft:block/obsidian' : 'minecraft:block/oak_planks'
  const bodyMaterial = blockTextureMaterial(bundle, textureId, path === 'ender_chest' ? 0x241f35 : 0x9a6a3a, signal)
  const latchMaterial = new THREE.MeshStandardMaterial({
    color: path === 'trapped_chest' ? 0xb64b42 : 0xc8b16b,
    roughness: 0.58,
    metalness: 0.18,
  })
  const group = new THREE.Group()
  const body = new THREE.Mesh(new THREE.BoxGeometry(14, 10, 14), bodyMaterial)
  body.position.y = -3
  const lid = new THREE.Mesh(new THREE.BoxGeometry(14, 5, 14), bodyMaterial)
  lid.position.y = 4.5
  const latch = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 1), latchMaterial)
  latch.position.set(0, 1.5, -7.5)
  group.add(body, lid, latch)
  group.rotation.y = chestFacingRotation(state.facing)
  group.userData.compatibilityRenderer = 'minecraft:chest'
  return group
}

function blockTextureMaterial(bundle: AssetSource, textureId: string, fallbackColor: number, signal?: AbortSignal): THREE.MeshStandardMaterial {
  throwIfAborted(signal)
  const textureLocation = parseLocation(textureId)
  const texturePath = `assets/${textureLocation.namespace}/textures/${textureLocation.path}.png`
  const url = bundle.url(texturePath)
  if (!url) return new THREE.MeshStandardMaterial({ color: fallbackColor, roughness: 0.86, metalness: 0 })
  const texture = new ModelTextureLoader(bundle, signal).load(texturePath)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestMipmapNearestFilter
  return new THREE.MeshStandardMaterial({ map: texture, roughness: 0.86, metalness: 0 })
}

function abortCheckpoint(signal: AbortSignal | undefined, position: number) {
  if ((position & 255) === 0) throwIfAborted(signal)
}

function chestFacingRotation(facing: string | undefined): number {
  switch (facing) {
    case 'east': return -Math.PI / 2
    case 'south': return Math.PI
    case 'west': return Math.PI / 2
    default: return 0
  }
}
