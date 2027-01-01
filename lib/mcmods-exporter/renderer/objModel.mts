import { disposeMeshResources } from './meshResources.mts'
import * as THREE from 'three'
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import type { AssetSource } from './types'
import { abortReason, throwIfAborted } from './structureLoadControl.mts'

import { parseLocation, resolveTexture, type ResolvedModel } from './modelDefinition.mts'
import { ModelTextureLoader } from './modelTextures.mts'

export function createForgeObjGroup(bundle: AssetSource, model: ResolvedModel, signal?: AbortSignal): Promise<THREE.Group> {
  throwIfAborted(signal)
  if (!model.objModel) throw new Error(`${model.loader} 模型 JSON 缺少 model 字段`)
  const location = parseLocation(model.objModel)
  return createIndexedObjGroup(bundle, modelAssetPath(location.namespace, location.path, '.obj'), location.namespace, signal, model)
}

// Entity exports can index a standalone OBJ/MTL pair without a Forge wrapper.
export async function createIndexedObjGroup(
  bundle: AssetSource, objPath: string, namespace: string, signal?: AbortSignal,
  model?: Pick<ResolvedModel, 'mtlOverride' | 'textures' | 'visibility' | 'flipV'>,
  fallbackTexture?: string,
): Promise<THREE.Group> {
  throwIfAborted(signal)
  if (!bundle.has(objPath)) throw new Error(`导出包缺少 OBJ：${objPath}`)
  const objText = await bundle.text(objPath, signal)
  throwIfAborted(signal)

  const manager = new THREE.LoadingManager()
  manager.addHandler(/.*/, new ModelTextureLoader(bundle, signal, manager))
  let materialCreator: ReturnType<MTLLoader['parse']> | undefined
  const mtlPath = findMtlPath(bundle, objText, objPath, namespace, model?.mtlOverride)
  if (mtlPath) {
    const mtlText = await bundle.text(mtlPath, signal)
    throwIfAborted(signal)
    materialCreator = new MTLLoader(manager).parse(mtlText, '')
    bindMaterialTextures(manager, materialCreator, bundle, mtlPath, namespace, model?.textures ?? {})
  }

  const loader = new OBJLoader(manager)
  if (materialCreator) loader.setMaterials(materialCreator)
  throwIfAborted(signal)
  const object = loader.parse(objText)
  if (signal?.aborted) {
    disposeMeshResources(object)
    throw abortReason(signal, 'OBJ model parsing was cancelled')
  }
  object.traverse((child) => {
    if (child.name && model?.visibility[child.name] === false) child.visible = false
  })
  if (model?.flipV) {
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return
      const uv = child.geometry.getAttribute('uv')
      if (!uv) return
      for (let index = 0; index < uv.count; index++) uv.setY(index, 1 - uv.getY(index))
      uv.needsUpdate = true
    })
  }
  try {
    normalizeObjToBlock(object)
  } catch (error) {
    disposeMeshResources(object)
    throw error
  }
  const textureLoader = new ModelTextureLoader(bundle, signal)
  let fallback: THREE.Texture | undefined
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return
    const materials = Array.isArray(child.material) ? child.material : [child.material]
    materials.forEach((material) => {
      material.side = THREE.DoubleSide
      if (material instanceof THREE.MeshPhongMaterial) {
        material.transparent = true
        material.alphaTest = 0.05
        material.shininess = 5
        if (!material.map && fallbackTexture && bundle.has(fallbackTexture)) {
          material.map = fallback ??= textureLoader.load(fallbackTexture)
        }
        if (material.emissiveMap && !material.emissive.getHex()) material.emissive.set(0xffffff)
        for (const map of [material.map, material.emissiveMap]) {
          if (!map) continue
          map.colorSpace = THREE.SRGBColorSpace
          map.magFilter = THREE.NearestFilter
          map.minFilter = THREE.NearestMipmapNearestFilter
        }
      }
    })
  })
  return object
}

function findMtlPath(
  bundle: AssetSource,
  objText: string,
  objPath: string,
  namespace: string,
  override: string | undefined,
): string | undefined {
  const declared = objText.match(/^\s*mtllib\s+(.+)\s*$/mi)?.[1]?.trim()
  const candidates = [
    override ? resolveModelSidecarPath(override, objPath, namespace, '.mtl') : undefined,
    declared ? resolveModelSidecarPath(declared, objPath, namespace, '.mtl') : undefined,
    objPath.replace(/\.obj$/i, '.mtl'),
  ].filter((value): value is string => Boolean(value))
  return candidates.find((candidate) => bundle.has(candidate))
}

function bindMaterialTextures(
  manager: THREE.LoadingManager,
  materials: MTLLoader.MaterialCreator,
  bundle: AssetSource,
  mtlPath: string,
  namespace: string,
  textures: Record<string, string>,
) {
  const urls = new Map<string, string>()
  for (const info of Object.values(materials.materialsInfo)) {
    for (const key of ['map_kd', 'map_ks', 'map_ke', 'norm', 'map_bump', 'bump', 'disp', 'map_d'] as const) {
      const value = info[key]
      if (!value) continue
      // MTLLoader owns option parsing and filenames containing spaces.
      const reference = materials.getTextureParams(value, {}).url
      const resolved = reference.startsWith('#') ? resolveTexture(reference, textures) : reference
      const normalized = resolved?.replaceAll('\\', '/')
      const path = normalized && [
        resolveTextureAssetPath(normalized, mtlPath, namespace),
        resolveTextureAssetPath(ensureExtension(normalized, '.png'), mtlPath, namespace),
        resolveTextureAssetPath(namespace + ':' + normalized, mtlPath, namespace),
      ].find(candidate => bundle.has(candidate))
      if (path) urls.set(reference, path)
      else delete info[key]
    }
  }
  manager.setURLModifier((reference) => {
    const url = urls.get(reference)
    if (!url) throw new Error('OBJ material texture is absent from the resource index')
    return url
  })
}

function resolveTextureAssetPath(reference: string, basePath: string, namespace: string): string {
  if (reference.startsWith('assets/')) return normalizeAssetPath(ensureExtension(reference, '.png'))
  if (reference.includes(':')) {
    const location = parseLocation(reference)
    const path = location.path.startsWith('textures/') ? location.path : `textures/${location.path}`
    return normalizeAssetPath(`assets/${location.namespace}/${ensureExtension(path, '.png')}`)
  }
  if (reference.startsWith('textures/')) {
    return normalizeAssetPath(`assets/${namespace}/${ensureExtension(reference, '.png')}`)
  }
  if (reference.includes('/') && !reference.startsWith('.') && !reference.endsWith('.png')) {
    return normalizeAssetPath(`assets/${namespace}/textures/${ensureExtension(reference, '.png')}`)
  }
  return normalizeAssetPath(`${basePath.slice(0, basePath.lastIndexOf('/') + 1)}${reference}`)
}

function resolveModelSidecarPath(reference: string, basePath: string, namespace: string, extension: string): string {
  if (reference.includes(':')) {
    const location = parseLocation(reference)
    return modelAssetPath(location.namespace, location.path, extension)
  }
  if (reference.startsWith('models/')) {
    return normalizeAssetPath(`assets/${namespace}/${ensureExtension(reference, extension)}`)
  }
  return normalizeAssetPath(`${basePath.slice(0, basePath.lastIndexOf('/') + 1)}${ensureExtension(reference, extension)}`)
}

function modelAssetPath(namespace: string, path: string, extension: string): string {
  const modelPath = path.startsWith('models/') ? path : `models/${path}`
  return normalizeAssetPath(`assets/${namespace}/${ensureExtension(modelPath, extension)}`)
}

function normalizeAssetPath(path: string): string {
  const output: string[] = []
  for (const segment of path.replaceAll('\\', '/').split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') output.pop()
    else output.push(segment)
  }
  return output.join('/')
}

function ensureExtension(path: string, extension: string): string {
  return path.toLocaleLowerCase().endsWith(extension) ? path : `${path}${extension}`
}

function normalizeObjToBlock(object: THREE.Object3D) {
  const bounds = new THREE.Box3().setFromObject(object)
  if (bounds.isEmpty()) throw new Error('OBJ 不包含可渲染顶点')
  const size = bounds.getSize(new THREE.Vector3())
  const largest = Math.max(size.x, size.y, size.z)
  if (!Number.isFinite(largest) || largest <= 0) throw new Error('OBJ 尺寸无效')
  const center = bounds.getCenter(new THREE.Vector3())
  const scale = 16 / largest
  object.position.copy(center).multiplyScalar(-scale)
  object.scale.setScalar(scale)
}

