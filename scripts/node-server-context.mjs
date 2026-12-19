// Next resolves the server-only marker internally. Node tests run in the server graph.
import { registerHooks } from "node:module";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const resolve = createRequire(import.meta.url).resolve;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier !== "server-only") return nextResolve(specifier, context);
    return { shortCircuit: true, url: pathToFileURL(resolve("next/dist/compiled/server-only/empty.js")).href };
  },
});
