import { access, cp, realpath, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const output = join(root, ".next", "standalone");
const server = join(output, "server.js");
await access(server);
for (const directory of ["public", join(".next", "static")]) {
  const target = join(output, directory);
  const parent = await realpath(join(target, ".."));
  if (relative(root, parent) !== relative(root, join(target, ".."))) throw new Error("Unexpected standalone output directory");
  await rm(target, { recursive: true, force: true });
  await cp(join(root, directory), target, { recursive: true });
}
process.env.HOSTNAME ||= "127.0.0.1";
await import(pathToFileURL(server).href);
