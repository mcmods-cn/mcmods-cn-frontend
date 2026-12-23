import * as THREE from 'three'
import type { AssetSource } from './types'

const textureCompletion = new WeakMap<THREE.Texture, Promise<boolean>>()

export class ModelTextureLoader extends THREE.TextureLoader {
  private readonly source: AssetSource
  private readonly signal?: AbortSignal

  constructor(source: AssetSource, signal?: AbortSignal, manager?: THREE.LoadingManager) {
    super(manager)
    this.source = source
    this.signal = signal
  }

  override load(...[reference, onLoad, , onError]: Parameters<THREE.TextureLoader['load']>) {
    const path = this.manager.resolveURL(reference)
    const texture = new THREE.Texture<HTMLImageElement>()
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000), ...(this.signal ? [this.signal] : [])])
    const { promise, resolve } = Promise.withResolvers<boolean>()
    textureCompletion.set(texture, promise)
    let objectURL: string | undefined
    const cleanup = () => {
      if (objectURL) URL.revokeObjectURL(objectURL)
      objectURL = undefined
      signal.removeEventListener('abort', fail)
    }
    const fail = (reason: unknown) => {
      cleanup()
      resolve(false)
      onError?.(reason)
    }
    texture.addEventListener('dispose', () => controller.abort())
    signal.addEventListener('abort', fail, { once: true })
    const decode = async () => {
      signal.throwIfAborted()
      let url = this.source.url(path)
      if (!url) throw new Error('Texture not indexed')
      if (this.source.textureBlob) {
        const blob = await this.source.textureBlob(path, signal)
        signal.throwIfAborted()
        url = objectURL = URL.createObjectURL(blob)
      } else if (!/^(blob:|data:image\/)/.test(url)) throw new Error('Remote textures require a trusted asset source')
      new THREE.ImageLoader().load(url, image => {
        cleanup()
        if (signal.aborted) return
        texture.image = image
        texture.needsUpdate = true
        onLoad?.(texture)
        resolve(true)
      }, undefined, fail)
    }
    void decode().catch(fail)
    return texture
  }
}

export function modelTextureReady(texture: THREE.Texture) {
  return textureCompletion.get(texture) ?? Promise.resolve(true)
}

export async function modelTexturesReady(textures: Iterable<THREE.Texture>) {
  const results = await Promise.all(Array.from(textures, modelTextureReady))
  return results.every(Boolean)
}

export function hasSmallOpaqueImage(image: unknown): boolean {
  if (typeof HTMLImageElement === 'undefined' || !(image instanceof HTMLImageElement)) return false
  const width = image.naturalWidth
  const height = image.naturalHeight
  // This is an optional bounded optimization, not a texture/rendering limit.
  if (!width || !height || width > 256 || height > 256) return false
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return false
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, width, height).data
    for (let alpha = 3; alpha < pixels.length; alpha += 4) {
      if (pixels[alpha] !== 255) return false
    }
    return true
  } catch {
    // A tainted/unreadable image keeps the existing two-pass rendering path.
    return false
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

