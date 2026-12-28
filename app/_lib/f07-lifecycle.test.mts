import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import ts from "typescript";
import { scheduleVisible } from "./job-polling.mts";

const moduleURL = (code: string) => "data:text/javascript;base64," + Buffer.from(code).toString("base64");

async function compileComponent(path: string, modules: Record<string, string>) {
  const source = await readFile(new URL("../_components/" + path, import.meta.url), "utf8");
  let { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
  } });
  for (const [name, href] of Object.entries(modules)) outputText = outputText.replaceAll(JSON.stringify(name), JSON.stringify(href));
  return import(moduleURL(outputText));
}

function install(name: string, value: unknown) {
  const before = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  return () => {
    if (before) Object.defineProperty(globalThis, name, before);
    else Reflect.deleteProperty(globalThis, name);
  };
}

test("M-385 M-390 M-394 M-400 M-402 M-407 independent draft owners protect a real departure once and release separately", async t => {
  const navigation = new EventTarget();
  const document = new EventTarget();
  let prompts = 0;
  const window = Object.assign(new EventTarget(), { navigation, setTimeout, confirm: () => { prompts++; return false; } });
  const location = new URL("https://test.invalid/editor?draft=one");
  for (const [name, value] of Object.entries({ document, location, window })) t.after(install(name, value));
  const lifecycle = moduleURL("export const useLayoutEffect=setup=>setup(), useRef=current=>({current});");
  const { useDraftWarning } = await compileComponent("use-draft-warning.ts", {
    react: lifecycle, "../_lib/i18n-provider": moduleURL("export const useI18n=()=>({t:key=>key})"),
  });
  function canNavigate(path: string) {
    const event = Object.assign(new Event("navigate", { cancelable: true }), {
      destination: { url: new URL(path, location).href, sameDocument: true }, hashChange: false,
    });
    const allowed = navigation.dispatchEvent(event);
    if (allowed) {
      location.href = event.destination.url;
      navigation.dispatchEvent(new Event("currententrychange"));
    }
    return allowed;
  }
  const unloaded = () => window.dispatchEvent(Object.defineProperty(
    new Event("beforeunload", { cancelable: true }), "returnValue", { writable: true },
  ));
  const clean = useDraftWarning(false);
  assert.ok(unloaded());
  const inbox = useDraftWarning(true, true);
  assert.ok(canNavigate("?draft=one&tab=chats"));
  const editor = useDraftWarning(true);
  const reply = useDraftWarning(true);
  assert.ok(canNavigate("?draft=one&tab=chats&editLocale=ja-JP"));
  assert.equal(prompts, 0);
  assert.equal(canNavigate("?draft=other"), false);
  assert.equal(prompts, 1);
  editor();
  editor();
  clean();
  assert.equal(canNavigate("/teams"), false);
  assert.equal(prompts, 2);
  reply();
  assert.ok(canNavigate("?tab=notifications"));
  assert.equal(unloaded(), false);
  inbox();
  assert.ok(canNavigate("/teams"));
  assert.ok(unloaded());
  assert.equal(prompts, 2);
});

test("M-396 M-397 M-398 elapsed polls resume only once and cannot wake an unmounted view", async t => {
  const document = Object.assign(new EventTarget(), { hidden: true });
  const callbacks: Array<() => void> = [];
  t.after(install("document", document));
  t.after(install("window", { setTimeout: (callback: () => void) => { callbacks.push(callback); } }));
  const calls: string[] = [];
  const cancel = scheduleVisible(() => calls.push("removed"), 0);
  const done = scheduleVisible(() => calls.push("active"), 0);
  callbacks.forEach(callback => callback());
  await setImmediate();
  assert.deepEqual(calls, []);
  cancel();
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  document.dispatchEvent(new Event("visibilitychange"));
  await setImmediate();
  assert.deepEqual(calls, ["active"]);
  done();
});

test("M-412 an unmeasured bar exposes no numeric claim and measured transforms clamp at either boundary", async () => {
  const { ProgressBar } = await compileComponent("ui/progress-bar.tsx", { "react/jsx-runtime": import.meta.resolve("react/jsx-runtime") });
  for (const [value, expected] of [[-2, 0], [3, 3], [8, 5], [undefined, undefined], [NaN, undefined]]) {
    const { props } = ProgressBar({ label: "Quality", value, max: 5 });
    assert.equal(props.role, "progressbar");
    assert.equal(props["aria-label"], "Quality");
    assert.equal(props["aria-valuenow"], expected);
    assert.equal(props["aria-valuemax"], 5);
    assert.equal(props.children.props.style?.width, undefined);
    assert.equal(props.children.props.style?.transform, expected === undefined ? undefined : "scaleX(" + expected / 5 + ")");
  }
});
