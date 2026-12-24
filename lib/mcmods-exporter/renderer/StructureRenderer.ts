import { meshTextures } from './meshResources.mts'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js'
import { decodeBlueprint } from './decodeBlueprint'
import type { BlueprintBlock, StructureBlueprint } from './blueprint'
import {
  buildStructureScene,
  disposeStructureGroup,
  setStructureMeshLayerView,
  structureBlockAtInstance,
} from './structureScene'
import { modelTextureReady, modelTexturesReady } from './minecraftBlockModel'
import type { AssetSource, RendererProgress } from './types'
import {
  abortError,
  forwardAbort,
  structureBuildGate,
  throwIfAborted,
} from './structureLoadControl.mts'

export interface StructureRendererLoadResult {
  blueprint: StructureBlueprint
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

export interface StructureRendererOptions {
  background?: THREE.ColorRepresentation
  maxPixelRatio?: number
  autoRotate?: boolean
  showGrid?: boolean
  cullInvisibleFaces?: boolean
  onProgress?: (progress: RendererProgress) => void
  onSelectBlock?: (block: BlueprintBlock | null) => void
  onLoaded?: (result: StructureRendererLoadResult) => void
  onError?: (error: Error) => void
}

export type OutsideLayerMode = 'visible' | 'transparent' | 'hidden'

/**
 * Framework-independent Minecraft structure renderer.
 * Instantiate only in a browser/client component and always call dispose().
 */
export class StructureRenderer {
  readonly canvas: HTMLCanvasElement

  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(52, 1, 0.05, 10_000)
  private readonly renderer: THREE.WebGLRenderer
  private readonly controls: OrbitControls
  private readonly firstPersonControls: PointerLockControls
  private readonly observer: ResizeObserver
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointer = new THREE.Vector2()
  private structureGroup?: THREE.Group
  private grid?: THREE.GridHelper
  private selection?: THREE.Box3Helper
  private blueprint?: StructureBlueprint
  private frame = 0
  private layerView: [number, number, OutsideLayerMode, boolean, boolean] = [0, 0, 'visible', true, true]
  private loadGeneration = 0
  private loadController?: AbortController
  private disposed = false
  private visible = true
  private visibility?: IntersectionObserver
  private textures = new Set<THREE.Texture>()
  private pointerStart?: { x: number; y: number }
  private firstPerson = false
  private previousFrameTime = performance.now()
  private readonly pressedKeys = new Set<string>()

  constructor(
    private readonly host: HTMLElement,
    private assetSource: AssetSource,
    private readonly options: StructureRendererOptions = {},
  ) {
    this.scene.background = new THREE.Color(options.background ?? '#0d1310')
    // Let the viewer show its fallback when WebGL is disabled. Three logs a
    // console error before throwing if it has to create a missing context.
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' })
    if (!context) throw new Error('WebGL 2 is unavailable')
    this.renderer = new THREE.WebGLRenderer({ canvas, context })
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, options.maxPixelRatio ?? 2))
    this.canvas = this.renderer.domElement
    this.canvas.style.display = 'block'
    this.canvas.style.width = '100%'
    this.canvas.style.height = '100%'
    this.host.appendChild(this.canvas)

    this.scene.add(new THREE.HemisphereLight(0xeaf6ff, 0x29352d, 2.1))
    const key = new THREE.DirectionalLight(0xffffff, 2.2)
    key.position.set(40, 70, 35)
    this.scene.add(key)
    const fill = new THREE.DirectionalLight(0x8cc9ff, 0.8)
    fill.position.set(-35, 25, -20)
    this.scene.add(fill)

    this.controls = new OrbitControls(this.camera, this.canvas)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.autoRotate = options.autoRotate ?? false
    this.controls.autoRotateSpeed = 0.55
    this.firstPersonControls = new PointerLockControls(this.camera, this.canvas)
    this.controls.addEventListener('change', this.invalidate)
    this.firstPersonControls.addEventListener('change', this.invalidate)

    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    this.resize()
    this.canvas.addEventListener('pointerdown', this.handlePointerDown)
    this.canvas.addEventListener('pointerup', this.handlePointerUp)
    this.canvas.addEventListener('contextmenu', this.preventContextMenu)
    window.addEventListener('keydown', this.handleKeyDown)
    window.addEventListener('keyup', this.handleKeyUp)
    window.addEventListener('blur', this.handleBlur)
    this.visibility = new IntersectionObserver(([entry]) => {
      this.visible = entry.isIntersecting
      if (this.visible) this.invalidate()
      else { cancelAnimationFrame(this.frame); this.frame = 0 }
    })
    this.visibility.observe(host)
  }

  setAssetSource(source: AssetSource) {
    this.assetSource = source
  }

  load(input: Uint8Array, name: string, signal?: AbortSignal) {
    return this.build(loadSignal => decodeBlueprint(input, name, loadSignal), false, signal)
  }

  async setCulling(enabled: boolean) {
    if (enabled === (this.options.cullInvisibleFaces !== false)) return
    this.options.cullInvisibleFaces = enabled
    const blueprint = this.blueprint
    if (blueprint && !this.loadController) await this.build(async () => blueprint, true)
  }

  private async build(decode: (signal: AbortSignal) => Promise<StructureBlueprint>, reuse: boolean, signal?: AbortSignal): Promise<StructureRendererLoadResult> {
    if (this.disposed) throw new Error('StructureRenderer 已释放')
    this.loadController?.abort(abortError('结构加载已被新任务替换'))
    const controller = new AbortController()
    this.loadController = controller
    const detachExternalSignal = forwardAbort(signal, controller)
    const loadSignal = controller.signal
    const generation = ++this.loadGeneration
    this.clearStructure()

    try {
      return await structureBuildGate.run(loadSignal, async () => {
        throwIfAborted(loadSignal)
        const blueprint = await decode(loadSignal)
        throwIfAborted(loadSignal)
        this.blueprint = blueprint
        if (!reuse) this.fitCamera()
        this.createGrid(blueprint.size)
        let culling: boolean
        let built: Awaited<ReturnType<typeof buildStructureScene>>
        for (;;) {
          culling = this.options.cullInvisibleFaces !== false
          built = await buildStructureScene(this.assetSource, blueprint, (finished, total, state) => {
            if (generation !== this.loadGeneration || this.disposed || loadSignal.aborted) return
            this.options.onProgress?.({ finishedStates: finished, totalStates: total, currentState: state })
          }, {
            cullInvisibleFaces: culling,
            signal: loadSignal,
          })
          if (generation !== this.loadGeneration || this.disposed || loadSignal.aborted) {
            disposeStructureGroup(built.group)
            throw abortError('结构加载已被新任务替换')
          }
          if (culling === (this.options.cullInvisibleFaces !== false)) break
          disposeStructureGroup(built.group)
        }
        this.structureGroup = built.group
        this.scene.add(built.group)
        this.trackStructureTextures(built.group)
        if (reuse) this.setLayerView(...this.layerView)
        else this.setLayerView(0, Math.max(0, blueprint.size[1] - 1), 'visible')
        const result: StructureRendererLoadResult = {
          blueprint,
          modeledStateCount: built.modeledStateCount,
          fallbackStateCount: built.fallbackStateCount,
          fallbackBlockCount: built.fallbackBlockCount,
          cullableFaceInstances: built.cullableFaceInstances,
          renderedCullableFaceInstances: built.renderedCullableFaceInstances,
          culledFaceInstances: built.culledFaceInstances,
          drawCallCount: built.drawCallCount,
          instanceCount: built.instanceCount,
          contextCapacity: built.contextCapacity,
          trackedInstanceBytes: built.trackedInstanceBytes,
          missingStates: built.missingStates,
        }
        this.options.onLoaded?.(result)
        return result
      })
    } catch (reason) {
      const error = reason instanceof Error ? reason : new Error(String(reason))
      if (generation === this.loadGeneration && !this.disposed) this.clearStructure()
      if (error.name !== 'AbortError') this.options.onError?.(error)
      throw error
    } finally {
      detachExternalSignal()
      if (this.loadController === controller) this.loadController = undefined
    }
  }

  setAutoRotate(enabled: boolean) {
    this.options.autoRotate = enabled
    this.controls.autoRotate = enabled
    this.invalidate()
  }

  setGridVisible(visible: boolean) {
    this.options.showGrid = visible
    if (this.grid) {
      this.grid.visible = visible
      this.invalidate()
    }
  }

  setLayerView(minLayer: number, maxLayer: number, outsideMode: OutsideLayerMode = 'transparent', showBelow = true, showAbove = true) {
    if (!this.structureGroup || !this.blueprint) return
    this.layerView = [minLayer, maxLayer, outsideMode, showBelow, showAbove]
    this.structureGroup.traverse((object) => {
      if (object instanceof THREE.InstancedMesh && !object.userData.layerContext) {
        setStructureMeshLayerView(object, this.blueprint!.blocks, minLayer, maxLayer, outsideMode, showBelow, showAbove)
      }
    })
    this.invalidate()
  }

  resetCamera() {
    if (!this.blueprint) return
    const size = this.blueprint.size
    const center = new THREE.Vector3(size[0] / 2, size[1] / 2, size[2] / 2)
    const radius = Math.max(2, Math.hypot(size[0], size[1], size[2]) / 2)
    this.controls.target.copy(center)
    this.camera.near = Math.max(0.02, radius / 1000)
    this.camera.far = Math.max(1000, radius * 20)
    this.camera.position.copy(center).add(
      new THREE.Vector3(1.25, 0.9, 1.25).normalize().multiplyScalar(radius * 2.35),
    )
    this.camera.updateProjectionMatrix()
    this.controls.minDistance = Math.max(0.5, radius * 0.05)
    this.controls.maxDistance = radius * 12
    this.controls.update()
    this.invalidate()
  }

  setFirstPerson(enabled: boolean) {
    this.firstPerson = enabled
    if (!enabled) this.pressedKeys.clear()
    this.controls.enabled = !enabled
    if (!enabled && this.firstPersonControls.isLocked) this.firstPersonControls.unlock()
    this.canvas.style.cursor = enabled ? 'crosshair' : 'grab'
    this.invalidate()
  }

  async captureImage(width = 1210, height = 750, type = 'image/webp', quality = 0.88): Promise<Blob> {
    const group = this.structureGroup
    if (!group) throw new Error('Structure is not ready')
    const camera = this.camera.clone()
    const ready = await modelTexturesReady(this.textures)
    if (this.disposed || this.structureGroup !== group) throw abortError()
    if (!ready) throw new Error('Cover textures could not be loaded')
    const previousLayers = this.layerView
    const target = new THREE.WebGLRenderTarget(width, height, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
    })
    target.texture.colorSpace = THREE.SRGBColorSpace
    const previousTarget = this.renderer.getRenderTarget()
    const gridVisible = this.grid?.visible
    const selectionVisible = this.selection?.visible
    const pixels = new Uint8Array(width * height * 4)
    try {
      if (this.grid) this.grid.visible = false
      if (this.selection) this.selection.visible = false
      if (previousLayers[2] !== 'visible') this.setLayerView(0, 0, 'visible')
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      this.renderer.setRenderTarget(target)
      this.renderer.render(this.scene, camera)
      this.renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
    } finally {
      this.renderer.setRenderTarget(previousTarget)
      if (previousLayers[2] !== 'visible') this.setLayerView(...previousLayers)
      if (this.grid && gridVisible !== undefined) this.grid.visible = gridVisible
      if (this.selection && selectionVisible !== undefined) this.selection.visible = selectionVisible
      target.dispose()
      this.invalidate()
    }

    const output = document.createElement('canvas')
    output.width = width
    output.height = height
    const context = output.getContext('2d')
    if (!context) throw new Error('Canvas 2D context is unavailable')
    const image = context.createImageData(width, height)
    const rowBytes = width * 4
    for (let sourceY = 0; sourceY < height; sourceY++) {
      const targetY = height - sourceY - 1
      image.data.set(pixels.subarray(sourceY * rowBytes, (sourceY + 1) * rowBytes), targetY * rowBytes)
    }
    context.putImageData(image, 0, 0)
    const blob = await canvasToBlob(output, type, quality)
    if (this.disposed || this.structureGroup !== group) throw abortError()
    return blob
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.loadController?.abort(abortError('StructureRenderer 已释放'))
    this.loadController = undefined
    this.loadGeneration++
    cancelAnimationFrame(this.frame)
    this.visibility?.disconnect()
    this.observer.disconnect()
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown)
    this.canvas.removeEventListener('pointerup', this.handlePointerUp)
    this.canvas.removeEventListener('contextmenu', this.preventContextMenu)
    window.removeEventListener('keydown', this.handleKeyDown)
    window.removeEventListener('keyup', this.handleKeyUp)
    window.removeEventListener('blur', this.handleBlur)
    if (this.firstPersonControls.isLocked) this.firstPersonControls.unlock()
	this.firstPersonControls.disconnect()
    this.firstPersonControls.removeEventListener('change', this.invalidate)
    this.controls.removeEventListener('change', this.invalidate)
    this.controls.dispose()
    this.clearStructure()
    this.renderer.dispose()
    this.canvas.remove()
  }

  private readonly handlePointerDown = (event: PointerEvent) => {
	if (this.firstPerson) {
		if (event.button !== 0) return
		event.preventDefault()
		if (!this.firstPersonControls.isLocked) {
			this.firstPersonControls.lock()
		} else {
			this.selectBlockAt(0, 0)
		}
		this.pointerStart = undefined
		return
	}
    if (event.button !== 0) {
      this.pointerStart = undefined
      return
    }
    this.pointerStart = { x: event.clientX, y: event.clientY }
  }

  private readonly preventContextMenu = (event: Event) => event.preventDefault()
  private readonly handleKeyDown = (event: KeyboardEvent) => {
	if (this.firstPerson) { this.pressedKeys.add(event.code); this.invalidate() }
  }
  private readonly handleKeyUp = (event: KeyboardEvent) => this.pressedKeys.delete(event.code)
  private readonly handleBlur = () => this.pressedKeys.clear()

  private readonly handlePointerUp = (event: PointerEvent) => {
    if (this.firstPerson) return
    if (event.button !== 0) {
      this.pointerStart = undefined
      return
    }
    if (!this.structureGroup || !this.pointerStart) return
    const moved = Math.hypot(event.clientX - this.pointerStart.x, event.clientY - this.pointerStart.y)
    this.pointerStart = undefined
    if (moved > 4) return

    const bounds = this.canvas.getBoundingClientRect()
    this.selectBlockAt(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1,
    )
  }

  private selectBlockAt(pointerX: number, pointerY: number) {
    if (!this.structureGroup) return
    this.pointer.set(pointerX, pointerY)
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const hit = this.raycaster.intersectObject(this.structureGroup, true)
      .find((entry) => entry.object instanceof THREE.InstancedMesh && entry.instanceId !== undefined)
    this.disposeSelection()
    if (!hit || hit.instanceId === undefined) {
      this.options.onSelectBlock?.(null)
      return
    }
    const block = this.blueprint && hit.object instanceof THREE.InstancedMesh
      ? structureBlockAtInstance(hit.object, hit.instanceId, this.blueprint.blocks)
      : undefined
    if (!block) return
    this.selection = new THREE.Box3Helper(
      new THREE.Box3(
        new THREE.Vector3(...block.position),
        new THREE.Vector3(block.position[0] + 1, block.position[1] + 1, block.position[2] + 1),
      ),
      0xffd45f,
    )
    this.scene.add(this.selection)
    this.invalidate()
    this.options.onSelectBlock?.(block)
  }

  private resize() {
    const width = Math.max(1, this.host.clientWidth)
    const height = Math.max(1, this.host.clientHeight)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.invalidate()
  }

  private fitCamera() {
    this.resetCamera()
  }

  private createGrid(size: [number, number, number]) {
    const gridSize = Math.max(size[0], size[2], 1)
    this.grid = new THREE.GridHelper(gridSize, Math.min(Math.ceil(gridSize), 96), 0x53705a, 0x26352b)
    this.grid.position.set(size[0] / 2, -0.01, size[2] / 2)
    this.grid.visible = this.options.showGrid ?? true
    this.scene.add(this.grid)
    this.invalidate()
  }

  private clearStructure() {
    this.textures.clear()
    this.disposeSelection()
    if (this.structureGroup) {
      this.structureGroup.removeFromParent()
      disposeStructureGroup(this.structureGroup)
      this.structureGroup = undefined
    }
    if (this.grid) {
      this.grid.removeFromParent()
      this.grid.geometry.dispose()
      const materials = Array.isArray(this.grid.material) ? this.grid.material : [this.grid.material]
      materials.forEach((material) => material.dispose())
      this.grid = undefined
    }
    this.blueprint = undefined
    this.options.onSelectBlock?.(null)
    this.invalidate()
  }

  private disposeSelection() {
    if (!this.selection) return
    this.selection.removeFromParent()
    this.selection.geometry.dispose()
    const materials = Array.isArray(this.selection.material) ? this.selection.material : [this.selection.material]
    materials.forEach((material) => material.dispose())
    this.selection = undefined
    this.invalidate()
  }

  private readonly invalidate = () => {
    if (!this.disposed && this.visible && !this.frame) this.frame = requestAnimationFrame(this.animate)
  }

  private trackStructureTextures(group: THREE.Group) {
    this.textures = meshTextures(group)
    for (const texture of this.textures) void modelTextureReady(texture).then(this.invalidate)
  }

  private animate = () => {
    this.frame = 0
    if (this.disposed || !this.visible) return
    const now = performance.now()
    const delta = Math.min(0.05, Math.max(0, (now - this.previousFrameTime) / 1000))
    this.previousFrameTime = now
    if (this.firstPerson && this.firstPersonControls.isLocked) {
      const speed = (this.pressedKeys.has('ShiftLeft') || this.pressedKeys.has('ShiftRight')) ? 18 : 8
      const forward = Number(this.pressedKeys.has('KeyW')) - Number(this.pressedKeys.has('KeyS'))
      const right = Number(this.pressedKeys.has('KeyD')) - Number(this.pressedKeys.has('KeyA'))
      if (forward) this.firstPersonControls.moveForward(forward * speed * delta)
      if (right) this.firstPersonControls.moveRight(right * speed * delta)
      if (this.pressedKeys.has('Space')) this.camera.position.y += speed * delta
      if (this.pressedKeys.has('ControlLeft') || this.pressedKeys.has('ControlRight')) this.camera.position.y -= speed * delta
      if (forward || right || this.pressedKeys.has('Space') || this.pressedKeys.has('ControlLeft') || this.pressedKeys.has('ControlRight')) this.invalidate()
    } else {
      if (this.controls.update()) this.invalidate()
    }
    this.renderer.render(this.scene, this.camera)
    if (this.controls.autoRotate && this.controls.enabled) this.invalidate()
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Failed to encode rendered structure image'))
    }, type, quality)
  })
}
