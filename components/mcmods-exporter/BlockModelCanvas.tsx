"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  buildMinecraftBlockModel,
  disposeStructureGroup,
  meshTextures,
  modelTextureReady,
  type AssetSource,
  type ExportedBlockEntityModel,
} from "@/lib/mcmods-exporter/renderer";
import { createRenderFrames } from "@/lib/mcmods-exporter/renderer/renderFrames.mts";
import { useI18n } from "@/app/_lib/i18n-provider";

type Props = {
  assetSource: AssetSource;
  blockId: string;
  blockEntityModel?: ExportedBlockEntityModel;
  blockState?: Record<string, unknown>;
  onFallback?: () => void;
  className?: string;
};

export function BlockModelCanvas({ assetSource, blockId, blockEntityModel, blockState, className, onFallback }: Props) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    const controller = new AbortController();
    let frames: ReturnType<typeof createRenderFrames> | undefined;
    let model: THREE.Group | undefined;
    setLoading(true);
    setError("");

    let renderer: THREE.WebGLRenderer | undefined;
    let controls: OrbitControls | undefined;
    let observer: ResizeObserver | undefined;
    const release = () => {
      if (frames) {
        controls?.removeEventListener("change", frames.request);
        frames.dispose();
      }
      observer?.disconnect();
      controls?.dispose();
      if (model) { disposeStructureGroup(model); model = undefined; }
      renderer?.dispose();
      renderer?.domElement.remove();
      renderer = undefined;
      controls = undefined;
      observer = undefined;
    };
    const normalizedState = Object.fromEntries(
      Object.entries(blockState ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
    void buildMinecraftBlockModel(assetSource, blockId, normalizedState, blockEntityModel, controller.signal).then((built) => {
      if (cancelled) { disposeStructureGroup(built); return; }
      model = built;
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 1000);
      const activeRenderer = new THREE.WebGLRenderer({ alpha: false, antialias: true });
      renderer = activeRenderer;
      activeRenderer.outputColorSpace = THREE.SRGBColorSpace;

      activeRenderer.setClearColor(0x18211d, 1);
      Object.assign(activeRenderer.domElement.style, { width: "100%", height: "100%", display: "block" });
      host.appendChild(activeRenderer.domElement);
      const activeControls = new OrbitControls(camera, activeRenderer.domElement);
      controls = activeControls;
      activeControls.enableDamping = true;
      activeControls.dampingFactor = 0.08;
      activeControls.target.set(0, 0, 0);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x52605a, 2.4));
      const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
      keyLight.position.set(4, 7, 5);
      scene.add(keyLight);
      const resize = () => {
        const width = Math.max(1, host.clientWidth);
        const height = Math.max(1, host.clientHeight);
        activeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        activeRenderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        frames?.request();
      };
      observer = new ResizeObserver(resize);
      observer.observe(host);
      resize();
      const bounds = new THREE.Box3().setFromObject(built);
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      built.position.sub(center);
      scene.add(built);
      const radius = Math.max(size.x, size.y, size.z, 1);
      camera.position.set(radius * 1.35, radius * 1.05, radius * 1.55);
      camera.near = Math.max(0.01, radius / 100);
      camera.far = radius * 100;
      camera.updateProjectionMatrix();
      camera.lookAt(0, 0, 0);
      activeControls.update();
      const renderFrames = createRenderFrames(() => {
        const changed = activeControls.update();
        activeRenderer.render(scene, camera);
        return changed;
      });
      frames = renderFrames;
      activeControls.addEventListener("change", renderFrames.request);
      const ready = [...meshTextures(built)].map(texture => modelTextureReady(texture).then(ok => {
        if (!cancelled) renderFrames.request();
        return ok;
      }));
      renderFrames.request();
      return Promise.all(ready).then(results => {
        if (cancelled) return;
        if (results.includes(false) || built.getObjectByProperty("name", "missing-texture")) setError("preview.texture");
        setLoading(false);
      });
    }).catch(() => {
      release();
      if (!cancelled) {
        setLoading(false);
        setError("preview.model");
      }
    });

    return () => {
      cancelled = true;
      controller.abort();
      release();
    };
  }, [assetSource, blockId, blockEntityModel, blockState, retry]);

  return <div className={className} style={{ minWidth: 0, minHeight: className ? undefined : 320, position: "relative", overflow: "hidden" }}>
    <div ref={hostRef} className="absolute inset-0" />
    {loading ? <div className="absolute inset-0 grid place-items-center bg-[var(--panel-subtle)] font-bold text-[var(--muted)]">{t("mods.exportImport.entry.loadingModel")}</div> : null}
    {error && <div role="alert" className="absolute inset-x-0 bottom-0 flex max-h-full flex-wrap items-center justify-center gap-2 overflow-auto bg-[var(--panel)] p-3 text-sm">
      <span>{t(error)}</span>
      <button type="button" className="button-secondary focus-ring" onClick={() => setRetry(value => value + 1)}>{t("common.retry")}</button>
      {onFallback && <button type="button" className="button-secondary focus-ring" onClick={onFallback}>2D</button>}
    </div>}
  </div>;
}
