import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import test from "node:test";
import * as THREE from "three";
import type { AssetSource } from "../../lib/mcmods-exporter/renderer/types";
import type { StructureBlueprint } from "../../lib/mcmods-exporter/renderer/blueprint";

const rendererDirectory = new URL("../../lib/mcmods-exporter/renderer/", import.meta.url).href;
// Node's test runner requires explicit file extensions for the two bundler imports.
const scene = await readFile(new URL("structureScene.ts", rendererDirectory), "utf8");
const resolvedScene = scene.replace(/from '([^']+)'/g, (_, name: string) => {
  if (name === "three") return `from ${JSON.stringify(import.meta.resolve(name))}`;
  const suffix = name === "./minecraftBlockModel" || name === "./blueprint" ? ".ts" : "";
  return `from ${JSON.stringify(new URL(name + suffix, rendererDirectory).href)}`;
});
const { outputText } = ts.transpileModule(resolvedScene, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { buildStructureScene, disposeStructureGroup, setStructureMeshLayerView } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
const { buildMinecraftBlockModel, modelTexturesReady } = await import(new URL("minecraftBlockModel.ts", rendererDirectory).href);

function assets(files: Record<string, string | object>, textureURLs: Record<string, string>): AssetSource {
  return {
    has: path => Object.hasOwn(files, path) || Object.hasOwn(textureURLs, path),
    json: async <T,>(path: string) => {
      if (!Object.hasOwn(files, path)) throw Error("absent test JSON: " + path);
      return files[path] as T;
    },
    text: async path => {
      const file = files[path];
      if (typeof file !== "string") throw Error("absent test text: " + path);
      return file;
    },
    url: path => textureURLs[path],
  };
}

test("a stand-alone indexed entity OBJ renders without requesting a blockstate or imaginary textures", async () => {
  const objPath = "assets/test/models/entity/animal.obj";
  const bundle = assets({ [objPath]: "v 0 0 0\nv 1 0 0\nv 1 1 0\nf 1 2 3" }, {});
  const group = await buildMinecraftBlockModel(bundle, "test:animal", {}, undefined, undefined, { objPath });
  try {
    assert(group.getObjectByProperty("isMesh", true));
    assert.equal(new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3()).x, 16);
  } finally { disposeStructureGroup(group); }
});

test("OBJ materials load only indexed textures of materials used by the mesh", async t => {
  const requested: string[] = [];
  t.mock.method(THREE.ImageLoader.prototype, "load", function(this: THREE.ImageLoader, url: string) {
    requested.push(this.manager.resolveURL(url));
    return {} as HTMLImageElement;
  });
  const bundle = assets({
    "assets/test/blockstates/cube.json": { variants: { "": { model: "test:block/sample" } } },
    "assets/test/models/block/sample.json": { loader: "forge:obj", model: "test:block/sample" },
    "assets/test/models/block/sample.obj": "mtllib sample.mtl\nusemtl Front\nv 0 0 0\nv 1 0 0\nv 1 1 0\nf 1 2 3",
    "assets/test/models/block/sample.mtl": [
      "newmtl Front", "Kd 0.5 0.5 0.5", "map_Kd -s 2 3 1 panel front.png",
      "disp missing-displacement.png", "bump missing-bump.png", "map_Ks missing-specular.png",
      "newmtl Unused", "map_Kd extra.png",
    ].join("\n"),
  }, {
    "assets/test/models/block/panel front.png": "blob:front-texture",
    "assets/test/models/block/extra.png": "blob:unused-texture",
  });
  const group = await buildMinecraftBlockModel(bundle, "test:cube");
  try {
    assert.deepEqual(requested, ["blob:front-texture"]);
    const mesh = group.getObjectByProperty("isMesh", true) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhongMaterial>;
    assert.deepEqual(mesh.material.map?.repeat.toArray(), [2, 3]);
    assert.equal(mesh.material.displacementMap, null);
  } finally {
    disposeStructureGroup(group);
  }
});

function opaqueTextures(t: import("node:test").TestContext, alpha = 255) {
  class Picture { naturalWidth = 1; naturalHeight = 1; }
  const pixels = { drawImage() {}, getImageData: () => ({ data: [0, 0, 0, alpha] }) };
  Reflect.set(globalThis, "HTMLImageElement", Picture);
  Reflect.set(globalThis, "document", { createElement: () => ({ getContext: () => pixels }) });
  t.after(() => { Reflect.deleteProperty(globalThis, "HTMLImageElement"); Reflect.deleteProperty(globalThis, "document"); });
  t.mock.method(THREE.ImageLoader.prototype, "load", (_url: string, load: (image: Picture) => void) => {
    const image = new Picture();
    queueMicrotask(() => load(image));
    return image as HTMLImageElement;
  });
}

test("a fully occluded modeled state creates no fallback block or draw call", async t => {
  opaqueTextures(t);
  const bundle = assets({
    "assets/test/blockstates/solid.json": { variants: { "": { model: "test:block/solid" } } },
    "assets/test/models/block/solid.json": { parent: "minecraft:block/cube_all", textures: { all: "test:block/panel" } },
    "assets/test/blockstates/panel.json": { variants: { "": { model: "test:block/panel" } } },
    "assets/test/models/block/panel.json": {
      elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { east: { texture: "test:block/panel", cullface: "east" } } }],
    },
  }, { "assets/test/textures/block/panel.png": "blob:panel" });
  const blueprint: StructureBlueprint = {
    format: "normalized_json", name: "two blocks", size: [2, 1, 1], paletteSize: 2, blockEntityCount: 0, entityCount: 0, warnings: [],
    blocks: [
      { position: [0, 0, 0], state: { id: "test:panel", properties: {} } },
      { position: [1, 0, 0], state: { id: "test:solid", properties: {} } },
    ],
  };
  const visible = await buildStructureScene(bundle, blueprint, undefined, { cullInvisibleFaces: false });
  const culled = await buildStructureScene(bundle, blueprint);
  try {
    assert.equal(visible.modeledStateCount, 2);
    assert.equal(culled.modeledStateCount, 2);
    assert.equal(culled.culledFaceInstances, 2);
    assert.equal(culled.fallbackBlockCount, 0);
    assert.deepEqual(culled.missingStates, []);
    assert.equal(culled.drawCallCount, 5 * 3);
    assert.ok(culled.drawCallCount < visible.drawCallCount);
    assert.equal(culled.instanceCount, visible.instanceCount - 2);
  } finally {
    disposeStructureGroup(visible.group);
    disposeStructureGroup(culled.group);
  }
});

test("slicing stacked modeled blocks exposes both cut faces and restores full-model culling", async t => {
  opaqueTextures(t);
  const face = (cullface: string) => ({ texture: "test:block/slab", cullface });
  const bundle = assets({
    "assets/test/blockstates/slab.json": { variants: { "": { model: "test:block/slab" } } },
    "assets/test/models/block/slab.json": { elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { up: face("up"), down: face("down") } }] },
  }, { "assets/test/textures/block/slab.png": "blob:slab" });
  const blueprint: StructureBlueprint = {
    format: "normalized_json", name: "stack", size: [1, 3, 1], paletteSize: 1, blockEntityCount: 0, entityCount: 0, warnings: [],
    blocks: [0, 1, 2].map(y => ({ position: [0, y, 0], state: { id: "test:slab", properties: {} } })),
  };
  const built = await buildStructureScene(bundle, blueprint);
  const meshes: THREE.InstancedMesh[] = [];
  built.group.traverse((mesh: THREE.Object3D) => { if (mesh instanceof THREE.InstancedMesh) meshes.push(mesh); });
  const mainFaces = () => meshes.reduce((count, mesh) => count + mesh.count, 0);
  try {
    assert.equal(mainFaces(), 2);
    for (const mode of ["hidden", "transparent"] as const) {
      for (const mesh of meshes) setStructureMeshLayerView(mesh, blueprint.blocks, 1, 1, mode, true, true);
      assert.equal(mainFaces(), 2, "top and bottom of the middle block appear at the cut");
      const cuts = meshes.filter(mesh => mesh.count && mesh.userData.structureInstanceData.boundaryDirection);
      assert.deepEqual(cuts.map(mesh => mesh.userData.structureInstanceData.boundaryDirection).sort(), [-1, 1]);
      for (const mesh of cuts) assert.deepEqual([...mesh.userData.structureActiveBlockIndices], [1]);
    }
    for (const mesh of meshes) setStructureMeshLayerView(mesh, blueprint.blocks, 0, 2, "visible", true, true);
    assert.equal(mainFaces(), 2);
    assert.ok(meshes.filter(mesh => mesh.userData.structureInstanceData.boundaryDirection).every(mesh => mesh.count === 0));
  } finally {
    disposeStructureGroup(built.group);
  }
});

test("cover texture readiness waits for the material map and rejects failed or disposed assets", async t => {
  let resolveImage!: (image: HTMLImageElement) => void;
  let rejectImage!: (reason: Error) => void;
  t.mock.method(THREE.ImageLoader.prototype, "load", function(_url: string, onLoad: typeof resolveImage, _progress: unknown, onError: typeof rejectImage) {
    resolveImage = onLoad;
    rejectImage = onError;
    return {} as HTMLImageElement;
  });
  const bundle = assets({}, { "assets/minecraft/textures/block/oak_planks.png": "blob:chest" });
  for (const outcome of ["load", "error", "dispose"]) {
    const group = await buildMinecraftBlockModel(bundle, "minecraft:chest");
    try {
      const mesh = group.getObjectByProperty("isMesh", true) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
      assert.ok(mesh.material.map);
      let settled = false;
      const ready = modelTexturesReady([mesh.material.map]).then((ok: boolean) => { settled = true; return ok; });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(settled, false);
      if (outcome === "load") resolveImage({} as HTMLImageElement);
      if (outcome === "error") rejectImage(new Error("fixture texture unavailable"));
      if (outcome === "dispose") disposeStructureGroup(group);
      assert.equal(await ready, outcome === "load");
    } finally {
      disposeStructureGroup(group);
    }
  }
});

test("a stationary block draws once, wakes for a late material texture and releases its frame", async t => {
  const key = `block-render-${crypto.randomUUID()}`;
  const texture = new THREE.Texture();
  const group = new THREE.Group();
  group.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: texture })));
  const loaded = Promise.withResolvers<boolean>();
  const effects: Array<() => () => void> = [];
  const pending = new Map<number, FrameRequestCallback>();
  const state = { draws: 0, contextReleased: false, host: { clientWidth: 320, clientHeight: 320, appendChild() {} }, group, loaded, effects };
  const moduleURL = (code: string) => `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
  const fixture = `const f = globalThis[${JSON.stringify(key)}];`;
  Reflect.set(globalThis, key, state);
  t.after(() => { Reflect.deleteProperty(globalThis, key); });
  let sequence = 0;
  const globals = {
    window: { devicePixelRatio: 1, matchMedia: () => ({ matches: false, addEventListener() {} }) },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn: FrameRequestCallback) => { pending.set(++sequence, fn); return sequence; },
    cancelAnimationFrame: (frame: number) => pending.delete(frame),
  };
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (old) Object.defineProperty(globalThis, name, old); else Reflect.deleteProperty(globalThis, name); });
  }
  const assets = `export { meshTextures, disposeMeshResources as disposeStructureGroup } from ${JSON.stringify(new URL("meshResources.mts", rendererDirectory).href)};
    ${fixture} export const buildMinecraftBlockModel = async () => f.group; export const modelTextureReady = () => f.loaded.promise;`;
  const modules: Record<string, string> = {
    react: moduleURL(`${fixture} export const useEffect=fn=>f.effects.push(fn), useEffectEvent=fn=>fn, useRef=()=>({current:f.host}), useState=x=>[x,()=>{}];`),
    three: moduleURL(`export * from ${JSON.stringify(import.meta.resolve("three"))}; ${fixture}
      export class WebGLRenderer { domElement={style:{},remove(){},setAttribute(){},addEventListener(){}}; setPixelRatio(){} setClearAlpha(){} setSize(){} render(){ f.draws++; } dispose(){} forceContextLoss(){ f.contextReleased = true; } }`),
    "three/examples/jsm/controls/OrbitControls.js": moduleURL(`import {EventDispatcher} from ${JSON.stringify(import.meta.resolve("three"))}; export class OrbitControls extends EventDispatcher { target={set(){}}; update(){return false;} dispose(){} }`),
    "@/app/_lib/i18n-provider": moduleURL('export const useI18n=()=>({t:key=>key});'),
    "@/lib/mcmods-exporter/renderer": moduleURL(assets),
    "@/lib/mcmods-exporter/renderer/renderFrames.mts": new URL("renderFrames.mts", rendererDirectory).href,
    "react/jsx-runtime": import.meta.resolve("react/jsx-runtime"),
  };
  const source = await readFile(new URL("../../components/mcmods-exporter/BlockModelCanvas.tsx", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const { BlockModelCanvas } = await import(moduleURL(compiled.replace(/from "([^"]+)"/g, (_, name: string) => `from ${JSON.stringify(modules[name])}`)));
  BlockModelCanvas({ blockId: "minecraft:stone", assetSource: {} });
  const close = effects[0]();
  const draw = () => {
    const frames = [...pending.values()];
    pending.clear();
    frames.forEach(callback => callback(0));
  };
  try {
    await new Promise(resolve => setImmediate(resolve));
    for (let frame = 0; frame < 120; frame++) draw();
    assert.equal(state.draws, 1);
    assert.equal(pending.size, 0);
    loaded.resolve(true);
    await loaded.promise;
    draw();
    assert.equal(state.draws, 2);
    assert.equal(pending.size, 0);
  } finally { close(); }
  assert.equal(state.contextReleased, true);
});

for (const [height, alpha] of [[16, 255], [8, 255], [16, 128]]) {
  test(`indexed cube parent with height ${height} and alpha ${alpha} occludes only a fully covered face`, async t => {
    opaqueTextures(t, alpha);
    const bundle = assets({
      "assets/test/blockstates/left.json": { variants: { "": { model: "test:block/left" } } },
      "assets/test/models/block/left.json": {
        elements: [{ from: [0, 0, 0], to: [16, 16, 16], faces: { east: { texture: "test:block/panel", cullface: "east" } } }],
      },
      "assets/test/blockstates/right.json": { variants: { "": { model: "test:block/right" } } },
      "assets/test/models/block/right.json": { parent: "minecraft:block/cube_all", textures: { all: "test:block/panel" } },
      "assets/minecraft/models/block/cube_all.json": {
        elements: [{ from: [0, 0, 0], to: [16, height, 16], faces: { west: { texture: "#all" } } }],
      },
    }, { "assets/test/textures/block/panel.png": "blob:panel" });
    const blueprint: StructureBlueprint = {
      format: "normalized_json", name: "coverage", size: [2, 1, 1], paletteSize: 2, blockEntityCount: 0, entityCount: 0, warnings: [],
      blocks: [
        { position: [0, 0, 0], state: { id: "test:left", properties: {} } },
        { position: [1, 0, 0], state: { id: "test:right", properties: {} } },
      ],
    };
    const built = await buildStructureScene(bundle, blueprint);
    try {
      assert.equal(built.modeledStateCount, 2);
      assert.equal(built.culledFaceInstances, height === 16 && alpha === 255 ? 1 : 0);
      assert.equal(built.instanceCount + built.culledFaceInstances, 2);
    } finally { disposeStructureGroup(built.group); }
  });
}

test("multipart custom loaders preserve valid children, inherited textures, glow and per-face tint", async t => {
  t.mock.method(THREE.ImageLoader.prototype, "load", () => ({} as HTMLImageElement));
  const bundle = assets({
    "assets/test/blockstates/machine.json": { multipart: [
      { apply: { model: "test:block/absent" } },
      { when: { AND: [{ lit: true }, { OR: [{ facing: "north|east" }, { active: "true" }] }] },
        apply: { type: "forge:composite", models: [{ model: "test:block/body", y: 90 }] } },
      { when: { lit: "false" }, apply: { model: "test:block/lamp" } },
    ] },
    "assets/test/models/block/body.json": { loader: "neoforge:composite", textures: { metal: "test:block/metal" },
      children: { cap: "test:block/lamp", broken: "test:block/missing", nested: {
        loader: "forge:separate_transforms", base: { parent: "minecraft:block/cube_all", textures: { all: "#metal" } },
      } } },
    "assets/test/models/block/lamp.json": { loader: "mekanism:custom", elements: [
      { from: [1,1,1], to: [15,15,15], faces: { north: { texture: "#metal", tint: "#45a371", emissive: true } } },
    ] },
  }, { "assets/test/textures/block/metal.png": "blob:metal" });
  const model = await buildMinecraftBlockModel(bundle, "test:machine", { lit: "true", facing: "east" });
  try {
    assert.equal(model.children.length, 1);
    assert.equal(model.children[0].rotation.y, -Math.PI / 2);
    const lamp = model.getObjectByName("cap")!.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    assert.equal(lamp.material.color.getHex(), 0x45a371);
    assert.equal(lamp.material.emissive.getHex(), 0x45a371);
    assert.equal(lamp.material.emissiveMap, lamp.material.map);
    assert.equal(model.getObjectByName("nested")?.children.length, 6);
  } finally { disposeStructureGroup(model); }
});

test("a missing mesh falls through to the variant OBJ, and missing geometry rejects cleanly", async () => {
  const objPath = "compat/mekanism/transmitter.obj";
  const bundle = assets({ [objPath]: "v 0 0 0\nv 1 0 0\nv 1 1 0\nf 1 2 3" }, {});
  const model = await buildMinecraftBlockModel(bundle, "mekanism:transmitter", {}, {
    modelAvailable: true, variants: [{ variantId: "default", meshPath: "missing.mesh.json", uvComplete: true, textures: [], objPath }],
  });
  try { assert(model.getObjectByProperty("isMesh", true)); } finally { disposeStructureGroup(model); }
  await assert.rejects(buildMinecraftBlockModel(bundle, "test:empty"), /geometry/);
});

test("missing texture references and unmapped entity UVs preserve the actual geometry", async () => {
  const modelPath = "assets/test/models/block/machine.json";
  const bundle = assets({
    [modelPath]: { parent: "minecraft:block/cube_all", textures: { all: "test:block/absent" } },
  }, {});
  const block = await buildMinecraftBlockModel(bundle, "test:machine", {}, undefined, undefined, { modelPath });
  try {
    const meshes = block.getObjectsByProperty("name", "missing-texture") as THREE.Mesh[];
    assert.equal(meshes.length, 6);
    assert(meshes.every(mesh => mesh.geometry.getAttribute("position").count === 4));
  } finally { disposeStructureGroup(block); }
  const vertices = [[0,0,0],[1,0,0],[1,1,0],[0,1,0]].map(position => ({ position, normal: [0,0,1] }));
  const entity = await buildMinecraftBlockModel(bundle, "test:machine", {}, {
    modelAvailable: true, variants: [{ variantId: "default", uvComplete: false, textures: [], quadCount: 1,
      uvSpace: "atlas", uvOrigin: "top_left", mesh: { schema_version: "mcmods-uv-quad-mesh/v1", coordinate_space: "block_units",
        uv_space: "atlas", uv_origin: "top_left", faces: [{ vertices }] } }],
  });
  try {
    const mesh = entity.getObjectByName("missing-texture") as THREE.Mesh;
    assert.equal(mesh.geometry.getAttribute("position").count, 4);
    assert.equal(mesh.geometry.getAttribute("uv"), undefined);
  } finally { disposeStructureGroup(entity); }
});
