import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

test("Markdown parser runtime and type imports are direct locked dependencies", async () => {
  const manifest = JSON.parse(await readFile("package.json", "utf8"));
  const lock = JSON.parse(await readFile("package-lock.json", "utf8")).packages;
  for (const file of ["markdown-syntax.mts", "markdown-code-boundaries.mts", "markdown-toc.mts", "../_components/markdown-renderer.tsx", "../_components/markdown-document.tsx"]) {
    const source = await readFile(new URL(file, import.meta.url), "utf8");
    for (const { fileName } of ts.preProcessFile(source).importedFiles) {
      if (fileName.startsWith(".")) continue;
      const name = fileName.split("/").slice(0, fileName.startsWith("@") ? 2 : 1).join("/");
      const dependency = ["mdast", "hast", "unist"].includes(name) ? "@types/" + name : name;
      const group = dependency.startsWith("@types/") ? "devDependencies" : "dependencies";
      assert.ok(manifest[group][dependency], file + " requires " + dependency);
      assert.equal(lock[""][group][dependency], manifest[group][dependency]);
      assert.ok(lock["node_modules/" + dependency]);
    }
  }
});
