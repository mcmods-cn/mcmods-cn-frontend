"use client";

import { Dialog } from "./ui/dialog";
import { Button } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
import { cropImageHeader, inPixelBudget, maxCropBytes, validateCrop } from "../_lib/crop-image.mts";
import { useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";

export type CropOutputSpec = { key: string; width: number; height: number; type?: "image/png" | "image/webp"; quality?: number };
export type AspectCropOutput = { files: Map<string, File>; previewUrl: string };

type Crop = { x: number; y: number; width: number; height: number };
type ImageSize = { width: number; height: number };

const canvasWidth = 760;
const canvasHeight = 480;
const canvasPadding = 24;

type CropDialogProps = {
  file?: File;
  aspectWidth: number;
  aspectHeight: number;
  minimumWidth?: number;
  minimumHeight?: number;
  outputs: CropOutputSpec[];
  onCancel: () => void;
  onConfirm: (output: AspectCropOutput) => void;
};

export function AspectImageCropDialog(props: CropDialogProps) {
  return props.file ? <CropSession {...props} file={props.file} /> : null;
}

function CropSession({ file, aspectWidth, aspectHeight, minimumWidth = 1, minimumHeight = 1, outputs, onCancel, onConfirm }:
  CropDialogProps & { file: File }) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<ImageBitmap | undefined>(undefined);
  const dragRef = useRef<{ pointerId: number; offsetX: number; offsetY: number } | undefined>(undefined);
  const [decoded, setDecoded] = useState<{ file: File; size?: ImageSize; error?: string }>();
  const [selection, setCrop] = useState<Crop>();
  const [exportError, setExportError] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = decoded?.file === file ? decoded : undefined;
  const imageSize = current?.size;
  const crop = imageSize && selection;
  const error = current?.error ? t(current.error, { size: `${minimumWidth} × ${minimumHeight}` })
    : exportError && crop ? t("resourceEditor.cropFailed") : "";

  useLayoutEffect(() => {
    dragRef.current = undefined;
    let cancelled = false;
    async function load(source: File) {
      if (source.size > maxCropBytes) return "editorFlow.cropBudget";
      const info = cropImageHeader(await source.arrayBuffer());
      if (!info || cancelled) return "resourceEditor.cropInvalid";
      if (!inPixelBudget(info.width, info.height)) return "editorFlow.cropBudget";
      // Decoding the file freezes the default animation frame for preview and export.
      const bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
      const { width, height } = bitmap;
      if (cancelled || !inPixelBudget(width, height) || width < minimumWidth || height < minimumHeight) {
        bitmap.close();
        return inPixelBudget(width, height) ? "resourceEditor.cropTooSmall" : "editorFlow.cropBudget";
      }
      imageRef.current = bitmap;
      setDecoded({ file: source, size: { width, height } });
      setCrop(maximumAspectCrop(width, height, aspectWidth, aspectHeight));
    }
    void load(file).catch(() => "resourceEditor.cropInvalid").then(reason => {
      if (cancelled) return;
      setBusy(false);
      setExportError(false);
      if (reason) {
        setCrop(undefined);
        setDecoded({ file, error: reason });
      }
    });
    return () => {
      cancelled = true;
      imageRef.current?.close();
      imageRef.current = undefined;
    };
  }, [aspectHeight, aspectWidth, file, minimumHeight, minimumWidth]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const preview = previewRef.current;
    const image = imageRef.current;
    if (!canvas || !preview || !image || !imageSize || !crop) return;
    const draw = () => {
      const context = prepareCanvas(canvas, canvasWidth, canvasHeight);
      const detail = prepareCanvas(preview, aspectWidth, aspectHeight);
      if (!context || !detail) return;
      const transform = imageTransform(imageSize);
      context.drawImage(image, transform.x, transform.y, transform.width, transform.height);
      const visible = cropToCanvas(crop, transform);
      context.fillStyle = "rgba(9, 14, 12, .62)";
      context.beginPath();
      context.rect(transform.x, transform.y, transform.width, transform.height);
      context.rect(visible.x, visible.y, visible.width, visible.height);
      context.fill("evenodd");
      context.strokeStyle = "#fff";
      context.lineWidth = 2;
      context.strokeRect(visible.x, visible.y, visible.width, visible.height);
      drawThirds(context, visible);
      detail.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, aspectWidth, aspectHeight);
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    window.addEventListener("resize", draw);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", draw);
    };
  }, [crop, imageSize, aspectWidth, aspectHeight]);


  async function confirm() {
    const image = imageRef.current;
    if (!image || !crop || busy) return;
    setBusy(true);
    setExportError(false);
    try {
      const files = new Map<string, File>();
      for (const output of outputs) {
        if (!inPixelBudget(output.width, output.height) || output.width * aspectHeight !== output.height * aspectWidth) {
          throw new Error("Invalid output dimensions");
        }
        const canvas = document.createElement("canvas");
        canvas.width = output.width;
        canvas.height = output.height;
        const context = canvas.getContext("2d", { alpha: true });
        if (!context) throw new Error("Canvas unavailable");
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = "high";
        context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, output.width, output.height);
        const type = output.type ?? "image/png";
        const blob = await validateCrop(await canvasBlob(canvas, type, output.quality), type, output.width, output.height);
        if (imageRef.current !== image) return;
        const extension = type === "image/webp" ? "webp" : "png";
        files.set(output.key, new File([blob], `crop-${output.width}x${output.height}.${extension}`, { type }));
      }
      const preview = files.values().next().value as File | undefined;
      if (!preview) throw new Error("Preview unavailable");
      onConfirm({ files, previewUrl: URL.createObjectURL(preview) });
    } catch {
      if (imageRef.current === image) setExportError(true);
    } finally {
      if (imageRef.current === image) setBusy(false);
    }
  }

  function move(event: React.PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (busy || !drag || drag.pointerId !== event.pointerId || !imageSize || !crop) return;
    const point = eventCanvasPoint(event, event.currentTarget);
    const transform = imageTransform(imageSize);
    const imageX = (point.x - transform.x) / transform.scale;
    const imageY = (point.y - transform.y) / transform.scale;
    setCrop({ ...crop, x: clamp(imageX - drag.offsetX, 0, imageSize.width - crop.width), y: clamp(imageY - drag.offsetY, 0, imageSize.height - crop.height) });
  }

  function resizeCrop(scalePercent: number) {
    if (!imageSize || !crop) return;
    const maximum = maximumAspectCrop(imageSize.width, imageSize.height, aspectWidth, aspectHeight);
    const minimumCropWidth = Math.min(maximum.width, Math.max(minimumWidth, minimumHeight * aspectWidth / aspectHeight));
    const targetWidth = clamp(maximum.width * scalePercent / 100, minimumCropWidth, maximum.width);
    setCrop(resizeAspectCropAroundCenter(crop, targetWidth, imageSize, aspectWidth / aspectHeight));
  }

  const maximumCrop = imageSize ? maximumAspectCrop(imageSize.width, imageSize.height, aspectWidth, aspectHeight) : undefined;
  const minimumCropWidth = maximumCrop ? Math.min(maximumCrop.width, Math.max(minimumWidth, minimumHeight * aspectWidth / aspectHeight)) : 0;
  const minimumScale = maximumCrop ? Math.ceil(minimumCropWidth / maximumCrop.width * 100) : 100;
  const cropScale = crop && maximumCrop ? Math.round(crop.width / maximumCrop.width * 100) : 100;

  const dismiss = () => { if (!busy) onCancel(); };
  return <Dialog aria-label={t("editorFlow.cropTitle")} className="crop-dialog" onDismiss={dismiss} dismissOnBackdrop={false}>
    <header className="flex items-start justify-between gap-4">
      <div>
        <h2>{t("editorFlow.cropTitle")} · {aspectWidth} ∶ {aspectHeight}</h2>
        <p className="mt-1 text-sm text-[var(--muted)]">{t("resourceEditor.cropDescription")} {t("editorFlow.cropFirst")}</p>
      </div>
      <IconButton icon="close" label={t("common.close")} disabled={busy} onClick={dismiss} />
    </header>
    {error && <p className="editor-error" role="alert">{error}</p>}
    {!current && <p role="status">{t("common.loading")}</p>}
    {crop && <div className="grid min-w-0 gap-3">
      <div className="focus-group crop-checker">
        <canvas tabIndex={0} aria-label={t("interaction.pan")} className="block w-full cursor-move touch-none"
          style={{ aspectRatio: `${canvasWidth}/${canvasHeight}` }} ref={canvasRef}
            onKeyDown={event => {
              if (!crop || !imageSize || busy || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
              event.preventDefault();
              const step = event.shiftKey ? 10 : 1;
              const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
              const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
              setCrop({ ...crop, x: clamp(crop.x + dx, 0, imageSize.width - crop.width), y: clamp(crop.y + dy, 0, imageSize.height - crop.height) });
            }}
            onLostPointerCapture={() => { dragRef.current = undefined; }} onPointerCancel={() => { dragRef.current = undefined; }} onPointerMove={move}
            onPointerDown={(event) => {
              if (busy || dragRef.current || !event.isPrimary || event.button !== 0) return;
              const point = eventCanvasPoint(event, event.currentTarget);
              const transform = imageTransform(imageSize);
              const x = (point.x - transform.x) / transform.scale;
              const y = (point.y - transform.y) / transform.scale;
              if (x < crop.x || x > crop.x + crop.width || y < crop.y || y > crop.y + crop.height) return;
              dragRef.current = { pointerId: event.pointerId, offsetX: x - crop.x, offsetY: y - crop.y };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerUp={event => {
              if (dragRef.current?.pointerId === event.pointerId) dragRef.current = undefined;
            }} />
      </div>
      <div className="flex items-center gap-3">
        <canvas className="crop-checker w-16 shrink-0 sm:w-24" style={{ aspectRatio: `${aspectWidth}/${aspectHeight}` }}
          ref={previewRef} aria-label={t("editorFlow.cropPreview")} />
        <div className="grid min-w-0 flex-1 gap-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <output className="text-sm tabular-nums">X {Math.round(crop.x)} / Y {Math.round(crop.y)} · {cropScale}%</output>
            <div className="flex gap-1">
              <IconButton icon="grid" label={t("editorFlow.cropCenter")} disabled={busy}
                onClick={() => setCrop({ ...crop, x: (imageSize.width - crop.width) / 2, y: (imageSize.height - crop.height) / 2 })} />
              <IconButton icon="reset" label={t("editorFlow.cropReset")} disabled={busy} onClick={() => setCrop(maximumCrop)} />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <IconButton icon="zoomOut" label={t("editorFlow.cropZoomOut")} disabled={busy || cropScale >= 100}
              onClick={() => resizeCrop(cropScale + 5)} />
            <input className="min-w-0 flex-1" aria-label={t("resourceEditor.cropScale")} disabled={busy}
              max={100} min={minimumScale} step={1} type="range" value={cropScale}
              onChange={event => resizeCrop(Number(event.target.value))} />
            <IconButton icon="zoomIn" label={t("editorFlow.cropZoomIn")} disabled={busy || cropScale <= minimumScale}
              onClick={() => resizeCrop(cropScale - 5)} />
          </div>
        </div>
      </div>
      <p className="text-xs text-[var(--muted)]">{t("resourceEditor.cropHint", { output: outputs.map(item => [item.width + " × " + item.height, item.type === "image/webp" ? "WebP" : "PNG"].join(" ")).join(", "), size: `${minimumWidth} × ${minimumHeight}` })}</p>
    </div>}
    <footer className="flex flex-wrap justify-end gap-3">
      <Button disabled={busy} onClick={dismiss}>{t("common.cancel")}</Button>
      <Button variant="primary" busy={busy} disabled={!crop} onClick={() => void confirm()}>{t("resourceEditor.cropConfirm")}</Button>
    </footer>
  </Dialog>;
}

function prepareCanvas(canvas: HTMLCanvasElement, width: number, height: number) {
  const bounds = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(bounds.width * window.devicePixelRatio));
  const h = Math.max(1, Math.round(bounds.height * window.devicePixelRatio));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.setTransform(w / width, 0, 0, h / height, 0, 0);
  context.clearRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  return context;
}

function maximumAspectCrop(width: number, height: number, aspectWidth: number, aspectHeight: number): Crop {
  const ratio = aspectWidth / aspectHeight;
  const cropWidth = width / height > ratio ? height * ratio : width;
  const cropHeight = cropWidth / ratio;
  return { x: (width - cropWidth) / 2, y: (height - cropHeight) / 2, width: cropWidth, height: cropHeight };
}

function imageTransform(image: ImageSize) {
  const scale = Math.min((canvasWidth - canvasPadding * 2) / image.width, (canvasHeight - canvasPadding * 2) / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return { scale, width, height, x: (canvasWidth - width) / 2, y: (canvasHeight - height) / 2 };
}

function cropToCanvas(crop: Crop, transform: ReturnType<typeof imageTransform>) {
  return { x: transform.x + crop.x * transform.scale, y: transform.y + crop.y * transform.scale, width: crop.width * transform.scale, height: crop.height * transform.scale };
}

function drawThirds(context: CanvasRenderingContext2D, crop: ReturnType<typeof cropToCanvas>) {
  context.save();
  context.strokeStyle = "rgba(255,255,255,.5)";
  context.lineWidth = 1;
  for (let index = 1; index <= 2; index += 1) {
    const x = crop.x + crop.width * index / 3;
    const y = crop.y + crop.height * index / 3;
    context.beginPath(); context.moveTo(x, crop.y); context.lineTo(x, crop.y + crop.height); context.stroke();
    context.beginPath(); context.moveTo(crop.x, y); context.lineTo(crop.x + crop.width, y); context.stroke();
  }
  context.restore();
}

function resizeAspectCropAroundCenter(crop: Crop, width: number, image: ImageSize, ratio: number): Crop {
  const height = width / ratio;
  const centerX = crop.x + crop.width / 2;
  const centerY = crop.y + crop.height / 2;
  return {
    x: clamp(centerX - width / 2, 0, image.width - width),
    y: clamp(centerY - height / 2, 0, image.height - height),
    width,
    height,
  };
}

function eventCanvasPoint(event: React.PointerEvent<HTMLCanvasElement>, canvas: HTMLCanvasElement) {
  const bounds = canvas.getBoundingClientRect();
  return { x: (event.clientX - bounds.left) * canvasWidth / bounds.width, y: (event.clientY - bounds.top) * canvasHeight / bounds.height };
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Image encoding failed")), type, quality));
}

function clamp(value: number, minimum: number, maximum: number) { return Math.min(maximum, Math.max(minimum, value)); }
