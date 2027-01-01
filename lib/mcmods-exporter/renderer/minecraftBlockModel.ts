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
  paths?: { blockstatePath?: string; objPath?: string; modelPath?: string },
): Promise<THREE.Group> {
  throwIfAborted(signal)
  const { namespace, path } = splitId(blockId)
  if (blockEntityModel?.variants.length) {
    const wanted = defaultState.type ?? defaultState.chest_type
    const priority = (v: ExportedBlockEntityVariant) => v.variantId === wanted ? 0 :
      v.variantId === 'single' || v.variantId === 'default' ? 1 : 2
    const variants = blockEntityModel.variants.slice().sort((a, b) => priority(a) - priority(b))
    const untextured: ExportedBlockEntityVariant[] = []
    for (const variant of variants) {
      if (!variant.uvComplete || !variant.textures.some(entry => !entry.uv_transform_required && bundle.url(entry.path))) {
        untextured.push(variant)
        continue
      }
      try {
        return await createExportedBlockEntityGroup(bundle, blockId, defaultState, blockEntityModel, variant, signal)
      } catch (error) {
        if (isAbortError(error)) throw error
        throwIfAborted(signal)
      }
    }
    for (const variant of variants) {
      if (!variant.objPath || !bundle.has(variant.objPath)) continue
      try {
        const texture = variant.textures?.find(entry => !entry.uv_transform_required && bundle.has(entry.path))
        return await createIndexedObjGroup(bundle, variant.objPath, namespace, signal, undefined, texture?.path)
      } catch (error) {
        if (isAbortError(error)) throw error
        throwIfAborted(signal)
      }
    }
    // Preserve captured geometry when neither a mapped variant nor an OBJ
    // is available. An atlas without its transform cannot be sampled safely.
    for (const variant of untextured) {
      try {
        return await createExportedBlockEntityGroup(bundle, blockId, defaultState, blockEntityModel, variant, signal)
      } catch (error) {
        if (isAbortError(error)) throw error
        throwIfAborted(signal)
      }
    }
    if (blockEntityModel.modelSource === 'minecraft_chest_layer') throw new Error('Chest mesh unavailable')
  }
  if (namespace === 'minecraft' && isVanillaChest(path)) {
    return createVanillaChestGroup(bundle, path, defaultState, signal)
  }
  const blockStatePath = paths?.blockstatePath || `assets/${namespace}/blockstates/${path}.json`
  const result = new THREE.Group()
  try {
    let applies: ReturnType<typeof selectApplies> = []
    if (bundle.has(blockStatePath)) {
      try {
        const blockState = await bundle.json<BlockStateJson>(blockStatePath, signal)
        applies = selectApplies(blockState, defaultState)
      } catch (error) {
        if (isAbortError(error)) throw error
      }
    }
    const direct = paths?.modelPath?.match(/^assets\/([^/]+)\/models\/(.+)\.json$/)
    if (!applies.length && direct) applies.push({ model: direct[1] + ':' + direct[2] })
    for (const apply of applies) {
      throwIfAborted(signal)
      if (!apply.model) continue
      try {
        const model = await resolveModel(bundle, apply.model, new Set(), signal)
        const modelGroup = await createModelGroup(bundle, model, blockId, defaultState, signal)
        result.add(modelGroup)
        modelGroup.rotation.order = 'YXZ'
        modelGroup.rotation.x = THREE.MathUtils.degToRad(-(apply.x ?? 0))
        modelGroup.rotation.y = THREE.MathUtils.degToRad(-(apply.y ?? 0))
      } catch (error) {
        if (isAbortError(error)) throw error
        // An unexported multipart overlay must not discard the other parts.
      }
    }
    throwIfAborted(signal)
    if (!result.getObjectByProperty('isMesh', true)) {
      if (paths?.objPath) return await createIndexedObjGroup(bundle, paths.objPath, namespace, signal)
      throw new Error('No renderable block geometry')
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
  variant: ExportedBlockEntityVariant,
  signal?: AbortSignal,
): Promise<THREE.Group> {
  throwIfAborted(signal)
  type Mesh = NonNullable<ExportedBlockEntityVariant['mesh']>
  let mesh = variant.mesh
  if (!mesh && variant.meshSha256 && bundle.mesh) {
    try {
      mesh = await bundle.mesh<Mesh>(variant.meshSha256, signal)
    } catch (error) {
      if (isAbortError(error)) throw error
      throwIfAborted(signal)
    }
  }
  if (!mesh && variant.meshPath && bundle.has(variant.meshPath)) {
    mesh = await bundle.json<Mesh>(variant.meshPath, signal)
  }
  throwIfAborted(signal)
  if (!mesh) throw new Error('Mesh missing')
  const faces = mesh.faces ?? []
  if (
    mesh.schema_version !== 'mcmods-uv-quad-mesh/v1'
    || mesh.coordinate_space !== 'block_units'
    || mesh.uv_space !== variant.uvSpace
    || mesh.uv_origin !== variant.uvOrigin
    || !faces.length || faces.length !== variant.quadCount || faces.length > 262144
  ) throw new Error('exported block entity mesh metadata is invalid')
  const usable = variant.uvComplete
    ? variant.textures.filter(entry => !entry.uv_transform_required && bundle.url(entry.path)) : []
  const texture = usable.find(entry => entry.appearance === 'default') ?? usable[0]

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
      if (vertex.position.length !== 3 || vertex.normal.length !== 3 ||
          !vertex.position.every(Number.isFinite) || !vertex.normal.every(Number.isFinite) ||
          (texture && (vertex.uv?.length !== 2 || !vertex.uv.every(Number.isFinite)))) {
        throw new Error('exported block entity mesh contains an invalid vertex')
      }
      positions.push(
        (vertex.position[0]! - 0.5) * 16,
        (vertex.position[1]! - 0.5) * 16,
        (vertex.position[2]! - 0.5) * 16,
      )
      if (texture) {
        const textureV = variant.uvOrigin === 'top_left' ? 1 - vertex.uv[1]! : vertex.uv[1]!
        uvs.push(vertex.uv[0]!, textureV)
      }
      normals.push(vertex.normal[0]!, vertex.normal[1]!, vertex.normal[2]!)
    }
    indices.push(offset, offset + 1, offset + 2, offset, offset + 2, offset + 3)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  if (texture) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setIndex(indices)
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()

  const group = new THREE.Group()
  const cube = model.modelSource === 'mekanism_static_compat' && variant.meshPath === 'compat/mekanism/energy_cube.mesh.json'
  const ports = usable.find(entry => entry.path.endsWith('/models/ports.png'))
  const leds = usable.find(entry => entry.path.endsWith('/models/ports_led.png'))
  if (!texture) {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.86 }))
    mesh.name = 'missing-texture'
    group.add(mesh)
  } else if (cube && ports && leds) {
    addEnergyCubeSurfaces(group, geometry, new ModelTextureLoader(bundle, signal), texture.path, ports.path, leds.path)
  } else {
    group.add(new THREE.Mesh(geometry, blockEntityMaterial(bundle, texture.path, signal)))
  }
  if (isVanillaChest(splitId(blockId).path)) group.rotation.y = chestFacingRotation(defaultState.facing)
  group.userData.blockEntityRenderer = model.modelSource
  group.userData.blockEntityVariant = variant.variantId
  return group
}

function blockEntityMaterial(bundle: AssetSource, path: string, signal?: AbortSignal) {
  const map = new ModelTextureLoader(bundle, signal).load(path)
  map.colorSpace = THREE.SRGBColorSpace
  map.magFilter = THREE.NearestFilter
  map.minFilter = THREE.NearestMipmapNearestFilter
  return new THREE.MeshStandardMaterial({
    map,
    transparent: true,
    alphaTest: 0.05,
    roughness: 0.86,
    metalness: 0,
    side: THREE.DoubleSide,
  })
}

// The static energy cube supplies normalized quads for the shell, corner
// caps and 8×8 ports. Each sheet is a 16-unit atlas, not a full face.
// Keep the supplied geometry and never remap a captured renderer's UVs.
function addEnergyCubeSurfaces(
  group: THREE.Group, geometry: THREE.BufferGeometry, loader: ModelTextureLoader,
  framePath: string, portsPath: string, lightPath: string,
) {
  function sheet(path: string, x: number, y: number, width: number, height: number) {
    const map = loader.load(path)
    map.colorSpace = THREE.SRGBColorSpace
    map.magFilter = THREE.NearestFilter
    map.minFilter = THREE.NearestFilter
    map.generateMipmaps = false
    map.offset.set(x / 16, 1 - (y + height) / 16)
    map.repeat.set(width / 16, height / 16)
    return map
  }
  const positions = geometry.getAttribute('position')
  const indices: number[][] = [[], [], []]
  for (let start = 0; start < positions.count; start += 4) {
    const a = new THREE.Vector3().fromBufferAttribute(positions, start)
    const width = a.distanceTo(new THREE.Vector3().fromBufferAttribute(positions, start + 1))
    const height = a.distanceTo(new THREE.Vector3().fromBufferAttribute(positions, start + 3))
    const surface = width === 8 && height === 8 ? 2 : width === 3 && height === 3 ? 1 : 0
    indices[surface].push(start, start + 1, start + 2, start, start + 2, start + 3)
  }
  geometry.setIndex(indices.flat())
  let offset = 0
  for (const [i, batch] of indices.entries()) {
    geometry.addGroup(offset, batch.length, i)
    offset += batch.length
  }
  const material = (map: THREE.Texture) => new THREE.MeshStandardMaterial({
    map, roughness: .86, alphaTest: .05, side: THREE.DoubleSide,
  })
  const shell = material(sheet(framePath, 0, 6, 12, 10))
  const caps = material(sheet(framePath, 0, 0, 3, 3))
  const ports = material(sheet(portsPath, 0, 0, 8, 8))
  group.add(new THREE.Mesh(geometry, [shell, caps, ports]))
  if (indices[2].length) {
    const lights = new THREE.BufferGeometry()
    lights.setAttribute('position', positions)
    lights.setAttribute('uv', geometry.getAttribute('uv'))
    lights.setIndex(indices[2])
    group.add(new THREE.Mesh(lights, new THREE.MeshBasicMaterial({
      map: sheet(lightPath, 8, 8, 8, 8), alphaTest: .5, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    })))
  }
}

async function createModelGroup(
  bundle: AssetSource,
  model: ResolvedModel,
  blockId: string,
  blockState: Record<string, string>,
  signal?: AbortSignal,
): Promise<THREE.Group> {
  throwIfAborted(signal)
  if (model.objModel?.endsWith('.obj') || model.loader === 'forge:obj' || model.loader === 'neoforge:obj' || model.loader === 'porting_lib:obj') {
    return createForgeObjGroup(bundle, model, signal)
  }
  if (model.children.length || model.loader === 'forge:composite' || model.loader === 'neoforge:composite' || model.loader === 'porting_lib:composite') {
    return createForgeCompositeGroup(bundle, model, blockId, blockState, signal)
  }
  if (model.loader === 'forge:separate_transforms' || model.loader === 'neoforge:separate_transforms') {
    if (!model.baseModel) throw new Error(`${model.loader} 模型缺少 base`)
    return createModelGroup(bundle, { ...model.baseModel, textures: { ...model.textures, ...model.baseModel.textures } }, blockId, blockState, signal)
  }
  if (model.loader === 'forge:empty' || model.loader === 'neoforge:empty' || model.loader === 'porting_lib:empty') {
    return new THREE.Group()
  }
  const elements = model.loader === 'mekanism:energy_cube' && model.customElementGroups.frame?.length
    ? mekanismEnergyCubeElements(model)
    : model.elements
  const group = new THREE.Group()
  const materialCache = new Map<string, THREE.MeshStandardMaterial>()
  try {
    for (let elementIndex = 0; elementIndex < elements.length; elementIndex++) {
      abortCheckpoint(signal, elementIndex)
      const element = elements[elementIndex]!
      for (const direction of directions) {
        const face = element.faces[direction]
        if (!face) continue
        const textureId = resolveTexture(face.texture || '', model.textures) ?? ''
        const textureLocation = parseLocation(textureId)
        const texturePath = `assets/${textureLocation.namespace}/textures/${textureLocation.path}.png`
        const mapped = !!textureId && !!bundle.url(texturePath)
        const data = face.neoforge_data ?? face.forge_data
        const raw = face.tint ?? face.color ?? data?.color
        const tint = typeof raw === 'number' ? raw & 0xffffff
          : typeof raw === 'string' && /^#?[0-9a-f]{6}$/i.test(raw) ? parseInt(raw.replace('#', ''), 16)
          : minecraftTintColor(blockId, textureId, face.tintindex, blockState)
        const glow = face.emissive ? 1 : THREE.MathUtils.clamp(Math.max(
          face.light_emission ?? 0, element.light_emission ?? 0, data?.block_light ?? 0, data?.sky_light ?? 0,
        ) / 15, 0, 1)
        const materialKey = [texturePath, tint, glow].join('|')
        let material = materialCache.get(materialKey)
        if (!material) {
          const texture = mapped ? new ModelTextureLoader(bundle, signal).load(texturePath, (loaded) => {
            const target = materialCache.get(materialKey)
            // Only opaque independent planes can drop the back/front ordering.
            if (target?.opacity === 1 && hasSmallOpaqueImage(loaded.image)) {
              target.forceSinglePass = true
              target.needsUpdate = true
            }
          }) : null
          if (texture) {
            texture.colorSpace = THREE.SRGBColorSpace
            texture.magFilter = THREE.NearestFilter
            texture.minFilter = THREE.NearestMipmapNearestFilter
          }
          material = new THREE.MeshStandardMaterial({
            map: texture,
            transparent: true,
            alphaTest: 0.05,
            roughness: 0.86,
            metalness: 0,
            side: THREE.DoubleSide,
            color: tint ?? 0xffffff,
            emissive: glow ? tint ?? 0xffffff : 0,
            emissiveMap: glow ? texture : null,
            emissiveIntensity: glow,
          })
          materialCache.set(materialKey, material)
          // Late PNG completion must not analyze an already disposed material.
          material.addEventListener('dispose', () => materialCache.delete(materialKey))
        }
        const geometry = faceGeometry(element, direction, face)
        const mesh = new THREE.Mesh(geometry, material)
        if (!mapped) mesh.name = 'missing-texture'
        if (face.cullface) mesh.userData.cullFace = face.cullface
        if (!element.rotation && element.from.every(v => v === 0) && element.to.every(v => v === 16)) {
          mesh.userData.fullFace = direction
        }
        group.add(mesh)
      }
    }
  } catch (error) {
    disposeMeshResources(group)
    for (const material of materialCache.values()) {
      material.map?.dispose()
      material.dispose()
    }
    throw error
  }
  if (!group.children.length) {
    disposeMeshResources(group)
    if (model.loader) {
      throw new Error(`模型使用自定义 loader：${model.loader}；该 loader 不是标准 Minecraft elements/faces 模型`)
    }
    throw new Error('模型没有可渲染的 faces')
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
    if (model.visibility[child.name] === false) continue
    try {
      throwIfAborted(signal)
      const childGroup = await createModelGroup(bundle, {
        ...child.model, textures: { ...model.textures, ...child.model.textures },
      }, blockId, blockState, signal)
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
