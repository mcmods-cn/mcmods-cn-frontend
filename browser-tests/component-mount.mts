import { readFile, stat } from "node:fs/promises";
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

const compilerOptions = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
};
const compiled = new Map<string, { version: string; code: string; dependencies: string[] }>();
let hits = 0, misses = 0;
process.once("exit", () => {
  if (hits + misses) console.log("mount transpilation", { hits, misses, hitRate: hits / (hits + misses) });
});
async function componentSource(url: URL) {
  const info = await stat(url, { bigint: true });
  const version = [info.mtimeNs, info.ctimeNs, info.size, info.ino].join(":");
  const key = JSON.stringify([url.href, ts.version, compilerOptions]);
  const cached = compiled.get(key);
  if (cached?.version === version) { hits++; return cached; }
  misses++;
  const code = ts.transpileModule(await readFile(url, "utf8"), {
    fileName: url.pathname.replace(/\.mts$/, ".ts"), compilerOptions,
  }).outputText;
  const result = { version, code, dependencies: ts.preProcessFile(code, true, true).importedFiles.map(item => item.fileName) };
  compiled.set(key, result);
  return result;
}

// Mount the repository's actual component with development React for scenarios
// (StrictMode replay, disabled props) that have no production-page control.
export async function mountComponents(page: Page, files: Record<string, string>, boundaries: Record<string, string>, setup: string) {
  const sources = new Map<string, string>(await runtime);
  // Use the actual shared controls when a mounted surface imports them.
  // Keep application boundaries explicit, including test-specific overrides.
  const controls: Record<string, string> = {
    "./use-draft-warning": "use-draft-warning.ts",
    "../_components/use-draft-warning": "use-draft-warning.ts",
    "./ui/progress-bar": "ui/progress-bar.tsx",
    "./read-failure": "read-failure.tsx",
    "./use-deadline": "../_lib/use-deadline.ts", "../_lib/use-deadline": "../_lib/use-deadline.ts",
    "./api-error.mts": "../_lib/api-error.mts", "../_lib/api-error.mts": "../_lib/api-error.mts",
    "../../_lib/anchor-frame": "../_lib/anchor-frame.ts",
    "./ui/action-disclosure": "ui/action-disclosure.tsx",
    "../ui/icon-button": "ui/icon-button.tsx", "../ui/compact-locale-tabs": "ui/compact-locale-tabs.tsx",
    "./controls": "ui/controls.tsx",
    "./use-sliding-indicator": "ui/use-sliding-indicator.ts", "./ui/use-sliding-indicator": "ui/use-sliding-indicator.ts",
    "./ui/controls": "ui/controls.tsx", "./ui/icon-button": "ui/icon-button.tsx",
    "./ui/icon": "ui/icon.tsx", "./icon": "ui/icon.tsx", "./icon-button": "ui/icon-button.tsx",
    "./ui/tooltip": "ui/tooltip.tsx", "./tooltip": "ui/tooltip.tsx", "./ui/section-nav": "ui/section-nav.tsx",
    "./ui/dialog": "ui/dialog.tsx", "./picker-dialog": "picker-dialog.tsx", "../picker-dialog": "picker-dialog.tsx", "./picker-dialog-focus": "picker-dialog-focus.ts",
  };
  const dependenciesToMount = new Map(Object.entries(files));
  for (const [id, file] of dependenciesToMount) {
    const url = new URL("../" + file, import.meta.url);
    const { code, dependencies } = await componentSource(url);
    for (const fileName of dependencies) {
      if (sources.has(fileName) || dependenciesToMount.has(fileName) || Object.hasOwn(boundaries, fileName)) continue;
      if (Object.hasOwn(controls, fileName)) dependenciesToMount.set(fileName, "app/_components/" + controls[fileName]);
      else if (fileName === "next/link" && file.endsWith("ui/icon-button.tsx")) sources.set(fileName, 'module.exports="a";');
      else throw new Error(`Missing component test dependency: ${fileName} (from ${file})`);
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
    const root=require("react-dom/client").createRoot(host,{identifierPrefix:"mount-",onUncaughtError(error){host.textContent=String(error?.stack || error);}});
    ${setup}
  })()`);
}
