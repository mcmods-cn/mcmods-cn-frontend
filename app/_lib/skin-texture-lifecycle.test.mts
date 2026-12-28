import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import * as THREE from "three";
import ts from "typescript";
import { skinPreviewAppearance } from "./skin-preview.mts";

const dataModule = (source: string) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;

// Exercise the production effect; only hooks, texture transport and GPU/browser
// boundaries are controlled. Texture.dispose is the real Three lifecycle event.
async function startPreview(autoRotate = true) {
  const key = `skin-preview-${crypto.randomUUID()}`;
  const effects: Array<() => void | (() => void)> = [];
  const skin = Promise.withResolvers<THREE.Texture>();
  const cape = Promise.withResolvers<THREE.Texture>();
  const host = { clientWidth: 320, clientHeight: 320, appendChild() {} };
  const gpu = { draws: 0, controls: undefined as THREE.EventDispatcher<{ change: object }> | undefined };
  const frames = new Map<number, FrameRequestCallback>();
  let sequence = 0;
  Reflect.set(globalThis, key, { effects, host, skin, cape, gpu });
  const hooks = dataModule(`const f=globalThis[${JSON.stringify(key)}];export const useEffect=(fn)=>f.effects.push(fn);export const useRef=(value)=>({current:value===null?f.host:value});export const useState=(value)=>[value,()=>{}];`);
  const three = dataModule(`export * from ${JSON.stringify(import.meta.resolve("three"))};const f=globalThis[${JSON.stringify(key)}];export class WebGLRenderer{domElement={style:{},remove(){}};setPixelRatio(){}setClearColor(){}setSize(){}render(){f.gpu.draws++}dispose(){}};export class TextureLoader{loadAsync(url){return f[url].promise;}};`);
  const controls = dataModule(`import {EventDispatcher} from ${JSON.stringify(import.meta.resolve("three"))};export class OrbitControls extends EventDispatcher{constructor(){super();globalThis[${JSON.stringify(key)}].gpu.controls=this;}target={set(){}};update(){return false;}dispose(){}};`);
  const i18n = dataModule("export const useI18n=()=>({t:(key)=>key});");
  const url = new URL("../../components/minecraft-skin/SkinViewerCanvas.tsx", import.meta.url);
  const source = (await readFile(url, "utf8"))
    .replace('from "react"', `from ${JSON.stringify(hooks)}`)
    .replace('from "three"', `from ${JSON.stringify(three)}`)
    .replace('from "three/examples/jsm/controls/OrbitControls.js"', `from ${JSON.stringify(controls)}`)
    .replace('from "@/lib/mcmods-exporter/renderer/renderFrames.mts"', `from ${JSON.stringify(new URL("../../lib/mcmods-exporter/renderer/renderFrames.mts", import.meta.url).href)}`)
    .replace('from "@/app/_lib/skin-texture-access.mts"', `from ${JSON.stringify(new URL("./skin-texture-access.mts", import.meta.url).href)}`)
    .replace('from "@/app/_lib/i18n-provider"', `from ${JSON.stringify(i18n)}`);
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
    .replace('from "react/jsx-runtime"', `from ${JSON.stringify(import.meta.resolve("react/jsx-runtime"))}`);
  const original = new Map<string, unknown>();
  let intersect: (value: boolean) => void = () => {};
  const motion = Object.assign(new EventTarget(), { matches: false });
  const page = Object.assign(new EventTarget(), { hidden: false });
  for (const [name, value] of Object.entries({ window: { devicePixelRatio: 1, matchMedia: () => motion },
    document: page, IntersectionObserver: class {
      constructor(callback: (items: { isIntersecting: boolean }[]) => void) {
        intersect = isIntersecting => callback([{ isIntersecting }]);
      }
      observe() { intersect(true); }
      disconnect() {}
    }, ResizeObserver: class { observe() {} disconnect() {} }, requestAnimationFrame: (fn: FrameRequestCallback) => { frames.set(++sequence, fn); return sequence; }, cancelAnimationFrame: (id: number) => frames.delete(id) })) {
    original.set(name, Reflect.get(globalThis, name));
    Reflect.set(globalThis, name, value);
  }
  try {
    const { SkinViewerCanvas } = await import(dataModule(output));
    SkinViewerCanvas({ skinUrl: "skin", capeUrl: "cape", autoRotate });
    const cleanups = effects.map((effect) => effect());
    return { skin, cape, gpu, frames, page, motion, intersect: (value: boolean) => intersect(value), tick(time: number) {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach(callback => callback(time));
    }, close() {
      for (const cleanup of cleanups) cleanup?.();
      for (const [name, value] of original) {
        if (value === undefined) Reflect.deleteProperty(globalThis, name); else Reflect.set(globalThis, name, value);
      }
      Reflect.deleteProperty(globalThis, key);
    } };
  } catch (error) {
    for (const [name, value] of original) {
      if (value === undefined) Reflect.deleteProperty(globalThis, name); else Reflect.set(globalThis, name, value);
    }
    Reflect.deleteProperty(globalThis, key);
    throw error;
  }
}

for (const late of [false, true]) test(`failed appearance pair releases ${late ? "late" : "already loaded"} texture without waiting for unmount`, async () => {
  const preview = await startPreview();
  const texture = new THREE.Texture();
  let disposals = 0;
  texture.addEventListener("dispose", () => disposals++);
  try {
    if (late) { preview.cape.reject(new Error("Synthetic cape unavailable")); await setImmediate(); }
    preview.skin.resolve(texture);
    await setImmediate();
    if (!late) { preview.cape.reject(new Error("Synthetic cape unavailable")); await setImmediate(); }
    assert.equal(disposals, 1);
  } finally { preview.close(); }
  assert.equal(disposals, 1, "unmount must not dispose the same texture twice");
});

test("a stationary avatar draws on texture arrival and camera changes and then sleeps", async () => {
  const preview = await startPreview(false);
  try {
    preview.skin.resolve(new THREE.Texture());
    preview.cape.resolve(new THREE.Texture());
    await setImmediate();
    preview.tick(0);
    assert.equal(preview.gpu.draws, 1);
    for (let frame = 1; frame <= 120; frame++) preview.tick(frame * 16);
    assert.equal(preview.gpu.draws, 1);
    assert.equal(preview.frames.size, 0);
    preview.gpu.controls!.dispatchEvent({ type: "change" });
    preview.gpu.controls!.dispatchEvent({ type: "change" });
    preview.tick(2000);
    assert.equal(preview.gpu.draws, 2);
    assert.equal(preview.frames.size, 0);
  } finally { preview.close(); }
});

test("auto rotation keeps scheduling frames until the avatar is disposed", async () => {
  const preview = await startPreview();
  try {
    preview.skin.resolve(new THREE.Texture());
    preview.cape.resolve(new THREE.Texture());
    await setImmediate();
    for (let frame = 0; frame < 5; frame++) preview.tick(frame * 16);
    assert.equal(preview.gpu.draws, 5);
    preview.intersect(false);
    preview.tick(100);
    assert.equal(preview.frames.size, 0);
    assert.equal(preview.gpu.draws, 5);
    preview.intersect(true);
    preview.tick(120);
    assert.equal(preview.gpu.draws, 6);
    preview.page.hidden = true;
    preview.page.dispatchEvent(new Event("visibilitychange"));
    preview.tick(150);
    assert.equal(preview.frames.size, 0);
    preview.page.hidden = false;
    preview.motion.matches = true;
    preview.page.dispatchEvent(new Event("visibilitychange"));
    preview.tick(220);
    assert.equal(preview.gpu.draws, 7);
    assert.equal(preview.frames.size, 0);
    preview.motion.matches = false;
    preview.motion.dispatchEvent(new Event("change"));
    preview.tick(310);
    assert.equal(preview.frames.size, 1);
  } finally { preview.close(); }
  assert.equal(preview.frames.size, 0);
});

test("a cape uses the selected skin's arm model and keeps the requested cape", () => {
  const slim = { kind: "skin", model: "slim", textureHash: "slim" } as const;
  const standard = { kind: "skin", model: "default", textureHash: "standard" } as const;
  const worn = { kind: "cape", model: "default", textureHash: "worn" } as const;
  const cape = { ...worn, textureHash: "new" };
  assert.deepEqual(skinPreviewAppearance({ skin: slim, cape: worn }, cape), { skin: slim, cape, model: "slim" });
  assert.deepEqual(skinPreviewAppearance({ skin: slim, cape: worn }, standard), { skin: standard, cape: worn, model: "default" });
  assert.deepEqual(skinPreviewAppearance(null, cape), { skin: undefined, cape, model: "default" });
});

test("textures resolving after unmount are disposed once without drawing", async () => {
  const preview = await startPreview();
  const textures = [new THREE.Texture(), new THREE.Texture()];
  const disposals = [0, 0];
  textures.forEach((texture, i) => texture.addEventListener("dispose", () => disposals[i]++));
  preview.close();
  preview.skin.resolve(textures[0]); preview.cape.resolve(textures[1]);
  await setImmediate();
  assert.deepEqual(disposals, [1, 1]); assert.equal(preview.gpu.draws, 0);
  assert.equal(preview.frames.size, 0);
});
