import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import ts from "typescript";
import type { Page } from "playwright";

const resolve = createRequire(import.meta.url).resolve;
const runtimeFiles = {
  react: ["react", "react"], "react/jsx-runtime": ["react", "react-jsx-runtime"],
  "react-dom": ["react-dom", "react-dom"], "react-dom/client": ["react-dom", "react-dom-client"],
  scheduler: ["scheduler", "scheduler"],
};
const runtime = Promise.all(Object.entries(runtimeFiles).map(async ([id, [pkg, name]]) => {
  const file = join(dirname(resolve(pkg + "/package.json")), "cjs", name + ".development.js");
  return [id, await readFile(file, "utf8")] as const;
}));

// Mount the repository's actual component with development React for scenarios
// (StrictMode replay, disabled props) that have no production-page control.
export async function mountComponents(page: Page, files: Record<string, string>, boundaries: Record<string, string>, setup: string) {
  const sources = new Map<string, string>(await runtime);
  const available = new Set([...sources.keys(), ...Object.keys(files), ...Object.keys(boundaries)]);
  for (const [id, file] of Object.entries(files)) {
    const url = new URL("../" + file, import.meta.url);
    const source = await readFile(url, "utf8");
    const code = ts.transpileModule(source, { fileName: file.replace(/\.mts$/, ".ts"), compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    // Check emitted requires, including lazy imports, without pulling in type-only dependencies.
    for (const { fileName } of ts.preProcessFile(code, true, true).importedFiles) {
      if (!available.has(fileName)) throw new Error(`Missing component test dependency: ${fileName} (from ${file})`);
    }
    sources.set(id, code);
  }
  for (const [id, source] of Object.entries(boundaries)) sources.set(id, source);
  const factories = [...sources].map(([id, code]) => JSON.stringify(id) + ": function(module, exports, require) {\n" + code + "\n}").join(",\n");
  await page.evaluate(`(() => {
    const process = {env:{NODE_ENV:"development"}}, modules = {${factories}}, cache = new Map();
    function require(id) {
      if (cache.has(id)) return cache.get(id).exports;
      if (!modules[id]) throw Error("Missing component test dependency: " + id);
      const mod = {exports:{}}; cache.set(id, mod); modules[id](mod, mod.exports, require); return mod.exports;
    }
    const React = require("react"), h=React.createElement;
    const host=document.createElement("main"); host.id="component-test"; document.body.append(host);
    const root=require("react-dom/client").createRoot(host,{onUncaughtError(error){host.textContent=String(error?.stack || error);}});
    ${setup}
  })()`);
}
