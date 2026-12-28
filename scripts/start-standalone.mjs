import { access, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const output = join(root, ".next", "standalone");
const server = join(output, "server.js");
await access(server);
const build = await readFile(join(output, ".next", "BUILD_ID"), "utf8");
if (build !== await readFile(join(output, ".assets-ready"), "utf8")) throw new Error("Build assets are incomplete. Run npm run build.");
await Promise.all([access(join(output, "public", "favicon.svg")), access(join(output, ".next", "static", "chunks"))]);
process.env.HOSTNAME ||= "127.0.0.1";
await import(pathToFileURL(server).href);
