"use client";

import { Dialog } from "./ui/dialog";
import { Button } from "./ui/controls";
import { IconButton } from "./ui/icon-button";
import {
  centeredCrop, cropHandles, cropImageHeader, dragCrop, inPixelBudget, maxCropBytes, moveCrop, validateCrop,
  type Crop, type CropBounds, type CropHandle,
} from "../_lib/crop-image.mts";
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { useI18n } from "../_lib/i18n-provider";

export type CropOutputSpec = { key: string; width: number; height: number; type?: "image/png" | "image/webp"; quality?: number };
export type AspectCropOutput = { files: Map<string, File>; previewUrl: string };

type CropDialogProps = {
  file?: File;
  aspectWidth: number;
  aspectHeight: number;
  allowGif?: boolean;
  minimumWidth?: number;
  minimumHeight?: number;
  outputs: CropOutputSpec[];
  onCancel: () => void;
  onConfirm: (output: AspectCropOutput) => void;
};

export function AspectImageCropDialog(props: CropDialogProps) {
  return props.file ? <CropSession {...props} file={props.file} /> : null;
}

function CropSession({ file, allowGif, aspectWidth, aspectHeight, minimumWidth = 1, minimumHeight = 1, outputs, onCancel, onConfirm }:
  CropDialogProps & { file: File }) {
  const { t } = useI18n();
  const imageRef = useRef<ImageBitmap | undefined>(undefined);
  const [decoded, setDecoded] = useState<{ file: File; image?: ImageBitmap; error?: string }>();
  const [selection, setCrop] = useState<Crop>();
  const [exportError, setExportError] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = decoded?.file === file ? decoded : undefined;
  const image = current?.image;
  const crop = image && selection;
  const ratio = aspectWidth / aspectHeight;
  const minWidth = Math.max(minimumWidth, minimumHeight * ratio);
  const error = current?.error ? t(current.error, { size: `${minimumWidth} × ${minimumHeight}` })
    : exportError && crop ? t("resourceEditor.cropFailed") : "";

  useLayoutEffect(() => {
    let cancelled = false;
    async function load(source: File) {
      if (source.size > maxCropBytes) return "editorFlow.cropBudget";
      const info = cropImageHeader(await source.arrayBuffer());
      if (!info || (info.type === "image/gif" && !allowGif) || cancelled) return "resourceEditor.cropInvalid";
      if (!inPixelBudget(info.width, info.height)) return "editorFlow.cropBudget";
      // Decoding the file freezes the default animation frame for preview and export.
      const bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
      const { width, height } = bitmap;
      if (cancelled || !inPixelBudget(width, height) || width < minWidth || height * ratio < minWidth) {
        bitmap.close();
        return inPixelBudget(width, height) ? "resourceEditor.cropTooSmall" : "editorFlow.cropBudget";
      }
      imageRef.current = bitmap;
      setDecoded({ file: source, image: bitmap });
      setCrop(centeredCrop({ width, height, minWidth, ratio }));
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
  }, [allowGif, file, minWidth, ratio]);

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

  const dismiss = () => { if (!busy) onCancel(); };
  const title = useId();
  const instructions = useId();
  return <Dialog aria-labelledby={title} className="crop-dialog" onDismiss={dismiss} dismissOnBackdrop={false}>
    <header className="flex items-start justify-between gap-3">
      <div>
        <h2 id={title}>{t("editorFlow.cropTitle")} · {aspectWidth} ∶ {aspectHeight}</h2>
        <p id={instructions} className="mt-1 text-sm text-[var(--muted)]">{t("resourceEditor.cropDescription")}</p>
      </div>
      <IconButton icon="close" label={t("common.close")} disabled={busy} onClick={dismiss} />
    </header>
    {error && <p className="editor-error" role="alert">{error}</p>}
    {!current && <p role="status">{t("common.loading")}</p>}
    {crop && image && <CropFrame {...{ image, crop, setCrop, busy, instructions }}
      bounds={{ width: image.width, height: image.height, minWidth, ratio }} />}
    <footer className="flex flex-wrap items-center justify-end gap-3">
      {crop && <p className="w-full text-xs leading-5 text-[var(--muted)] md:min-w-48 md:flex-1">
        {t("resourceEditor.cropHint", {
          output: outputs.map(item => `${item.width} × ${item.height} ${item.type === "image/webp" ? "WebP" : "PNG"}`).join(", "),
          size: `${minimumWidth} × ${minimumHeight}`,
        })} {t("editorFlow.cropFirst")}
      </p>}
      <Button disabled={busy} onClick={dismiss}>{t("common.cancel")}</Button>
      <Button variant="primary" busy={busy} disabled={!crop} onClick={() => void confirm()}>{t("resourceEditor.cropConfirm")}</Button>
    </footer>
  </Dialog>;
}

type Drag = {
  id: number;
  handle: CropHandle | "move";
  start: Crop;
  clientX: number;
  clientY: number;
  scaleX: number;
  scaleY: number;
};

function CropFrame({ image, bounds, crop, setCrop, busy, instructions }: {
  image: ImageBitmap;
  bounds: CropBounds;
  crop: Crop;
  setCrop: (crop: Crop) => void;
  busy: boolean;
  instructions: string;
}) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const latest = useRef(crop);
  const [active, setActive] = useState<Drag["handle"]>();
  const maximum = centeredCrop(bounds);
  const increment = maximum.width / 20;
  const resize = (delta: number) => setCrop(centeredCrop(bounds, crop.width + delta, crop));
  const readout = useId();

  // Only the small preview changes during a gesture. Never paint the overlay
  // into the image or the exported surface, including transparent pixels.
  useLayoutEffect(() => {
    const stage = canvas.current!;
    const sample = preview.current!;
    const draw = () => {
      sizeCanvas(stage);
      sizeCanvas(sample);
      drawCanvas(stage, image);
      drawCanvas(sample, image, latest.current);
    };
    const observer = new ResizeObserver(draw);
    observer.observe(stage);
    observer.observe(sample);
    window.addEventListener("resize", draw);
    stage.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", draw);
    };
  }, [image]);
  useLayoutEffect(() => {
    latest.current = crop;
    drawCanvas(preview.current!, image, crop);
  }, [crop, image]);

  function start(event: PointerEvent<HTMLDivElement>) {
    if (busy || drag.current || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    const rect = canvas.current!.getBoundingClientRect();
    const scaleX = image.width / rect.width;
    const scaleY = image.height / rect.height;
    const { clientX, clientY, pointerId: id } = event;
    const handle = (event.target as HTMLElement).dataset.handle as CropHandle | undefined;
    const x = (clientX - rect.left) * scaleX;
    const y = (clientY - rect.top) * scaleY;
    const outside = x < crop.x || x > crop.x + crop.width || y < crop.y || y > crop.y + crop.height;
    const origin = !handle && outside ? moveCrop(crop, bounds, x - crop.x - crop.width / 2, y - crop.y - crop.height / 2) : crop;
    canvas.current!.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(id);
    drag.current = { id, handle: handle ?? "move", start: origin, clientX, clientY, scaleX, scaleY };
    setActive(drag.current.handle);
    setCrop(origin);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (busy || !d || d.id !== event.pointerId) return;
    setCrop(dragCrop(d.start, bounds, d.handle, (event.clientX - d.clientX) * d.scaleX, (event.clientY - d.clientY) * d.scaleY));
  }

  function stop(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId !== drag.current?.id) return;
    drag.current = null;
    setActive(undefined);
  }

  const frameStyle = {
    "--crop-x": crop.x / image.width * 100 + "%",
    "--crop-y": crop.y / image.height * 100 + "%",
    "--crop-w": crop.width / image.width * 100 + "%",
    "--crop-h": crop.height / image.height * 100 + "%",
  } as CSSProperties;

  return <div className="crop-workspace" style={{ "--source-ratio": image.width / image.height } as CSSProperties}>
    <div className="crop-stage crop-checker">
      <div className="crop-image focus-group" style={frameStyle} data-drag={active}
        onPointerDown={start} onPointerMove={move} onPointerUp={stop} onLostPointerCapture={stop} onPointerCancel={stop}>
        <canvas ref={canvas} tabIndex={0} aria-label={t("resourceEditor.cropScale")} aria-describedby={instructions + " " + readout}
          aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown + -"
          onKeyDown={event => {
            if (busy || drag.current || event.ctrlKey || event.metaKey) return;
            const step = event.shiftKey ? 10 : 1;
            const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
            const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
            if (dx || dy) {
              if (event.altKey) resize(dx - dy);
              else setCrop(moveCrop(crop, bounds, dx, dy));
            } else if (event.key === "+" || event.key === "=") resize(increment);
            else if (event.key === "-") resize(-increment);
            else return;
            event.preventDefault();
          }} />
        <div className="crop-mask" aria-hidden="true" />
        <div className="crop-frame" aria-hidden="true">
          <span className="crop-guides" />
          {cropHandles.map(handle => <span className="crop-handle" data-handle={handle}
            data-active={active === handle || undefined} key={handle} />)}
        </div>
      </div>
    </div>
    <div className="crop-tools">
      <canvas className="crop-checker" ref={preview} aria-label={t("editorFlow.cropPreview")} style={{ aspectRatio: bounds.ratio }} />
      <div className="grid min-w-0 gap-2">
        <div className="text-sm font-semibold">{t("editorFlow.cropPreview")}</div>
        <output id={readout} aria-live={active ? "off" : "polite"} className="text-xs leading-5 tabular-nums text-[var(--muted)]">
          X {Math.round(crop.x)} / Y {Math.round(crop.y)} · {Math.round(crop.width / maximum.width * 100)}%
          <br />{Math.round(crop.width)} × {Math.round(crop.height)} px
        </output>
        <div className="flex flex-wrap gap-1">
          <IconButton icon="collapse" label={t("editorFlow.cropShrink")} disabled={busy || crop.width <= bounds.minWidth}
            onClick={() => resize(-increment)} />
          <IconButton icon="expand" label={t("editorFlow.cropGrow")} disabled={busy || crop.width >= maximum.width}
            onClick={() => resize(increment)} />
          <IconButton icon="grid" label={t("editorFlow.cropCenter")} disabled={busy}
            onClick={() => setCrop(centeredCrop(bounds, crop.width))} />
          <IconButton icon="reset" label={t("editorFlow.cropReset")} disabled={busy} onClick={() => setCrop(maximum)} />
        </div>
      </div>
    </div>
  </div>;
}

function sizeCanvas(canvas: HTMLCanvasElement) {
  const width = Math.max(1, Math.round(canvas.clientWidth * window.devicePixelRatio));
  const height = Math.max(1, Math.round(canvas.clientHeight * window.devicePixelRatio));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
}

function drawCanvas(canvas: HTMLCanvasElement, image: ImageBitmap, crop?: Crop) {
  const { width, height } = canvas;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, width, height);
  context.imageSmoothingQuality = "high";
  if (crop) context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, width, height);
  else context.drawImage(image, 0, 0, width, height);
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Image encoding failed")), type, quality));
}
