import { access, cp, readFile, realpath, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// npm postbuild runs in the build tree before it is made available to readers.
// A failed copy never publishes the ready marker.
const root = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const output = join(root, ".next", "standalone");
const build = await readFile(join(root, ".next", "BUILD_ID"), "utf8");
await access(join(output, "server.js"));
for (const directory of ["public", join(".next", "static")]) {
  const target = join(output, directory);
  const parent = await realpath(join(target, ".."));
  if (relative(root, parent) !== relative(root, join(target, ".."))) throw new Error("Unexpected standalone output directory");
  await cp(join(root, directory), target, { recursive: true, force: false });
}
await writeFile(join(output, ".assets-ready"), build, { flag: "wx" });
