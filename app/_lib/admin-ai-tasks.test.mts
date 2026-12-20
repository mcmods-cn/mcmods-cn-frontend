import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

test("the translation poller continues after retrying and renders each backend status", async () => {
  const key = "ai-poll-" + crypto.randomUUID();
  const states = ["retrying", "completed"];
  const requests: string[] = [];
  Reflect.set(globalThis, key, (url: string, init: RequestInit) => {
    requests.push(url);
    if (init.method === "POST") return Promise.resolve({ id: "job/1" });
    return Promise.resolve({ status: states.shift(), result: { items: [{ key: "item", text: "translated" }] } });
  });
  try {
    const source = (await readFile(new URL("./admin-ai-tasks.ts", import.meta.url), "utf8"))
      .replace('import { apiRequest } from "./api";', `const apiRequest = globalThis[${JSON.stringify(key)}];`)
      .replace('from "./job-polling.mts"', `from ${JSON.stringify(new URL("./job-polling.mts", import.meta.url).href)}`);
    const compiled = ts.transpileModule(source.replace('import { createAITask } from "./verified-intent";',
      'const createAITask = (token, body, signal) => apiRequest("/api/v1/admin/ai/tasks", { method: "POST", body: JSON.stringify(body), signal }, token);'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    const { runAITranslationTask, aiTaskStatuses, aiTaskStatusLabel } = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
    assert.deepEqual(await runAITranslationTask("actor", "i18n_translation_completion", {}, new AbortController().signal), { items: [{ key: "item", text: "translated" }] });
    assert.deepEqual(requests, ["/api/v1/admin/ai/tasks", "/api/v1/admin/ai/tasks/job%2F1", "/api/v1/admin/ai/tasks/job%2F1"]);
    assert.ok(aiTaskStatuses.includes("retrying"));
    assert.equal(aiTaskStatusLabel("retrying", (label: string) => label), "admin.ai.taskStatuses.retrying");
  } finally { Reflect.deleteProperty(globalThis, key); }
});
