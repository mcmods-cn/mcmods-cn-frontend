"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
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
  blockstatePath?: string;
  objPath?: string;
  modelPath?: string;
  label?: string;
  blockEntityModel?: ExportedBlockEntityModel;
  blockState?: Record<string, unknown>;
  onFallback?: () => void;
  className?: string;
};

export function BlockModelCanvas({ assetSource, blockId, blockEntityModel, blockState, className, onFallback, blockstatePath, objPath, modelPath, label }: Props) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);

  const fail = useEffectEvent((key: string) => {
    setLoading(false);
    if (onFallback && key === "preview.model") onFallback();
    else setError(key);
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    const controller = new AbortController();
    let frames: ReturnType<typeof createRenderFrames> | undefined;
    let model: THREE.Group | undefined;
    let hadGeometry = false;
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
      renderer?.forceContextLoss();
      renderer?.domElement.remove();
      renderer = undefined;
      controls = undefined;
      observer = undefined;
    };
    const normalizedState = Object.fromEntries(
      Object.entries(blockState ?? {}).filter(([, value]) => ["string", "boolean", "number"].includes(typeof value))
        .map(([key, value]) => [key, String(value)]),
    );
    void buildMinecraftBlockModel(assetSource, blockId, normalizedState, blockEntityModel, controller.signal, { blockstatePath, objPath, modelPath }).then((built) => {
      if (cancelled) { disposeStructureGroup(built); return; }
      model = built;
      built.traverseVisible(child => {
        if (child instanceof THREE.Mesh && child.geometry.getAttribute("position")?.count >= 3) hadGeometry = true;
      });
      if (!hadGeometry) throw new Error("Empty model");
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, 1, 0.01, 1000);
      const activeRenderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
      renderer = activeRenderer;
      activeRenderer.outputColorSpace = THREE.SRGBColorSpace;

      activeRenderer.setClearAlpha(0);
      const canvas = activeRenderer.domElement;
      canvas.addEventListener("webglcontextlost", event => {
        event.preventDefault();
        if (!cancelled) { frames?.dispose(); setLoading(false); setError("preview.model"); }
      }, { signal: controller.signal });
      canvas.tabIndex = 0;
      canvas.setAttribute("aria-label", label || blockId);
      canvas.setAttribute("role", "img");
      canvas.className = "focus-ring";
      Object.assign(activeRenderer.domElement.style, { width: "100%", height: "100%", display: "block" });
      host.appendChild(activeRenderer.domElement);
      const activeControls = new OrbitControls(camera, activeRenderer.domElement);
      controls = activeControls;
      const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
      const updateMotion = () => { activeControls.enableDamping = !motion.matches; };
      updateMotion();
      motion.addEventListener("change", updateMotion, { signal: controller.signal });
      canvas.addEventListener("keydown", event => {
        const step = Math.PI / 12;
        const orbit = new THREE.Spherical().setFromVector3(camera.position.clone().sub(activeControls.target));
        switch (event.key) {
          case "ArrowLeft": orbit.theta -= step; break;
          case "ArrowRight": orbit.theta += step; break;
          case "ArrowUp": orbit.phi -= step; break;
          case "ArrowDown": orbit.phi += step; break;
          case "+": case "=": orbit.radius /= 1.1; break;
          case "-": orbit.radius *= 1.1; break;
          default: return;
        }
        event.preventDefault();
        orbit.phi = THREE.MathUtils.clamp(orbit.phi, 0.01, Math.PI - 0.01);
        camera.position.setFromSpherical(orbit).add(activeControls.target);
        activeControls.update();
      }, { signal: controller.signal });
      activeControls.enablePan = false;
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
      // Fit the entire bounding sphere, including corners swept during orbit.
      const radius = Math.max(size.length() / 2, 0.01);
      const halfFov = THREE.MathUtils.degToRad(camera.fov / 2);
      const distance = radius * 1.04 / Math.sin(Math.atan(Math.tan(halfFov) * Math.min(1, camera.aspect)));
      camera.position.set(1.35, 1.05, 1.55).setLength(distance);
      activeControls.minDistance = radius * 0.25;
      activeControls.maxDistance = radius * 20;
      camera.near = radius / 100;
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
      const textures = [...meshTextures(built)];
      const ready = textures.map(texture => modelTextureReady(texture).then(ok => {
        if (!cancelled) renderFrames.request();
        return ok;
      }));
      renderFrames.request();
      return Promise.all(ready).then(results => {
        if (cancelled) return;
        if (results.includes(false) || built.getObjectByProperty("name", "missing-texture")) {
          // Preserve orbit and the usable geometry when only a texture failed.
          const failed = new Set(textures.filter((_, i) => !results[i]));
          built.traverse(child => {
            if (!(child instanceof THREE.Mesh)) return;
            for (const material of [child.material].flat()) {
              for (const [key, value] of Object.entries(material)) {
                if (value instanceof THREE.Texture && failed.has(value)) {
                  material[key] = null;
                  material.needsUpdate = true;
                }
              }
            }
          });
          failed.forEach(texture => texture.dispose());
          renderFrames.request();
          return fail("preview.texture");
        }
        setLoading(false);
      });
    }).catch(() => {
      controller.abort();
      release();
      if (!cancelled && hadGeometry) { setLoading(false); setError("preview.model"); }
      else if (!cancelled) fail("preview.model");
    });

    return () => {
      cancelled = true;
      controller.abort();
      release();
    };
  }, [assetSource, blockId, blockEntityModel, blockState, retry, blockstatePath, objPath, modelPath, label]);

  return <div className={className} style={{ minWidth: 0, minHeight: className ? undefined : 320, position: "relative" }}>
    <div ref={hostRef} className="absolute inset-0" />
    {loading ? <div className="absolute inset-0 grid place-items-center bg-[var(--panel-subtle)] font-bold text-[var(--muted)]">{t("mods.exportImport.entry.loadingModel")}</div> : null}
    {error && <div role="alert" className="absolute inset-x-0 bottom-0 flex max-h-full flex-wrap items-center justify-center gap-2 overflow-auto bg-[var(--panel)] p-3 text-sm">
      <span>{t(error)}</span>
      <button type="button" className="button-secondary focus-ring" onClick={() => setRetry(value => value + 1)}>{t("common.retry")}</button>
    </div>}
  </div>;
}
