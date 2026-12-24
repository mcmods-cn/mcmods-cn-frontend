'use client'

import { useEffect, useRef, useState } from 'react'
import {
  StructureRenderer,
  type AssetSource,
  type BlueprintBlock,
  type RendererProgress,
  type StructureRendererLoadResult,
  type OutsideLayerMode,
} from '@/lib/mcmods-exporter/renderer'
import { useI18n } from '@/app/_lib/i18n-provider'

export interface StructureCanvasSource {
  /** Must change whenever name or bytes change. */
  key: string
  name: string
  load: (signal?: AbortSignal) => Promise<Uint8Array>
}

export interface StructureCanvasProps {
  assetSource: AssetSource
  source: StructureCanvasSource
  className?: string
  autoRotate?: boolean
  showGrid?: boolean
  onLoaded?: (result: StructureRendererLoadResult) => void
  onRenderedCover?: (cover: Blob, signal: AbortSignal) => void | Promise<void>
  onSelectBlock?: (block: BlueprintBlock | null) => void
  layerMin?: number
  layerMax?: number
  outsideLayerMode?: OutsideLayerMode
  showContextBelow?: boolean
  showContextAbove?: boolean
  firstPerson?: boolean
  cullInvisibleFaces?: boolean
}

/**
 * Thin Next.js client wrapper. Production pages should dynamically import this
 * component with ssr:false so Three.js and NBT parsers stay out of the server bundle.
 */
export function StructureCanvas({
  assetSource,
  source,
  className,
  autoRotate = false,
  showGrid = true,
  onLoaded,
  onRenderedCover,
  onSelectBlock,
  layerMin = 0,
  layerMax = Number.MAX_SAFE_INTEGER,
  outsideLayerMode = 'visible',
  showContextBelow = true,
  showContextAbove = true,
  firstPerson = false,
  cullInvisibleFaces = true,
}: StructureCanvasProps) {
  const { locale, t } = useI18n()
  const hostRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<StructureRenderer | null>(null)
  const layerViewRef = useRef({ min: layerMin, max: layerMax, mode: outsideLayerMode, showContextBelow, showContextAbove })
  const onLoadedRef = useRef(onLoaded)
  const onRenderedCoverRef = useRef(onRenderedCover)
  const onSelectBlockRef = useRef(onSelectBlock)
  const firstPersonRef = useRef(firstPerson)
  const [progress, setProgress] = useState<RendererProgress>()
  const [error, setError] = useState<{ code: string; limit?: number }>()
  const [retry, setRetry] = useState(0)
  const view = useRef({ showGrid, autoRotate, cullInvisibleFaces })

  useEffect(() => {
    view.current = { showGrid, autoRotate, cullInvisibleFaces }
    const renderer = rendererRef.current
    renderer?.setAutoRotate(autoRotate)
    renderer?.setGridVisible(showGrid)
    void renderer?.setCulling(cullInvisibleFaces).catch(() => {
      // The renderer reports the failure through onError, including disposal.
    })
  }, [autoRotate, showGrid, cullInvisibleFaces])

  useEffect(() => {
    onLoadedRef.current = onLoaded
    onRenderedCoverRef.current = onRenderedCover
    onSelectBlockRef.current = onSelectBlock
  }, [onLoaded, onRenderedCover, onSelectBlock])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let cancelled = false
    const controller = new AbortController()
    setError(undefined)
    setProgress({ finishedStates: 0, totalStates: 0, currentState: '' })
    let renderer: StructureRenderer | undefined
    function failed(reason: unknown) {
      if (cancelled || (reason instanceof DOMException && reason.name === 'AbortError')) return
      if (rendererRef.current === renderer) rendererRef.current = null
      renderer?.dispose()
      renderer = undefined
      setProgress(undefined)
      const { code, limit } = (reason ?? {}) as { code?: string; limit?: number }
      setError({ code: code && ['volume', 'blocks', 'format', 'budget'].includes(code) ? code : 'unavailable', limit })
    }
    source.load(controller.signal)
      .then((bytes) => {
        if (cancelled) return
        const activeRenderer = new StructureRenderer(host, assetSource, {
          ...view.current,
          onProgress: (value) => { if (!cancelled) setProgress(value) },
          onLoaded: (value) => {
            if (!cancelled) {
              setProgress(undefined)
              onLoadedRef.current?.(value)
              if (onRenderedCoverRef.current) {
                activeRenderer.captureImage()
                  .then((cover) => { if (!cancelled) return onRenderedCoverRef.current?.(cover, controller.signal) })
                  .catch(() => undefined)
              }
            }
          },
          onSelectBlock: (block) => { if (!cancelled) onSelectBlockRef.current?.(block) },
          onError: failed,
        })
        renderer = activeRenderer
        activeRenderer.setFirstPerson(firstPersonRef.current)
        rendererRef.current = activeRenderer
        return activeRenderer.load(bytes, source.name, controller.signal)
      })
      .then(() => {
        if (cancelled || !renderer) return
        const layer = layerViewRef.current
        renderer.setLayerView(layer.min, layer.max, layer.mode, layer.showContextBelow, layer.showContextAbove)
      })
      .catch(failed)
    return () => {
      cancelled = true
      controller.abort()
      rendererRef.current = null
      renderer?.dispose()
    }
  }, [assetSource, source, source.key, source.name, retry])

  useEffect(() => {
    layerViewRef.current = { min: layerMin, max: layerMax, mode: outsideLayerMode, showContextBelow, showContextAbove }
    rendererRef.current?.setLayerView(layerMin, layerMax, outsideLayerMode, showContextBelow, showContextAbove)
  }, [layerMin, layerMax, outsideLayerMode, showContextBelow, showContextAbove])

  useEffect(() => {
    firstPersonRef.current = firstPerson
    rendererRef.current?.setFirstPerson(firstPerson)
  }, [firstPerson])

  const percent = progress?.totalStates
    ? Math.round(progress.finishedStates / progress.totalStates * 100)
    : 0

  return (
    <div className={className} style={{ position: 'relative', minWidth: 0, minHeight: className ? undefined : 480, overflow: 'hidden' }}>
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      {progress && (
        <div style={overlayStyle} role="status">
          <strong>{progress.totalStates ? t('mods.exportImport.renderer.building', { percent }) : t('mods.exportImport.renderer.reading')}</strong>
          {progress.totalStates > 0 && <code>{progress.currentState}</code>}
        </div>
      )}
      {error && (
        <div style={overlayStyle} role="alert">
          <strong>{t('mods.exportImport.renderer.failed')}</strong>
          <span>{t(`preview.${error.code}`, { limit: (error.limit ?? 0).toLocaleString(locale) })}</span>
          <button className="button-secondary focus-ring" type="button" onClick={() => setRetry(value => value + 1)}>{t('common.retry')}</button>
        </div>
      )}
    </div>
  )
}

const overlayStyle = {
  position: 'absolute',
  inset: 0,
  display: 'grid',
  gridTemplateColumns: 'minmax(0,1fr)',
  minWidth: 0,
  maxHeight: '100%',
  overflow: 'auto',
  overflowWrap: 'anywhere',
  alignContent: 'safe center',
  justifyItems: 'center',
  gap: 10,
  padding: 24,
  background: 'rgba(10, 15, 12, .88)',
  color: '#e7eee9',
  textAlign: 'center',
} as const
