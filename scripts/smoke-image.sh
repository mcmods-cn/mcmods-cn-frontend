#!/usr/bin/env bash
set -euo pipefail
ref=$1
arch=$2
docker pull "$ref"
test "$(docker inspect --format '{{.Architecture}}' "$ref")" = "$arch"
test "$(docker inspect --format '{{.Config.User}}' "$ref")" = "1001:1001"
id=$(docker run -d --read-only --cap-drop ALL --security-opt no-new-privileges \
  --tmpfs /tmp:rw,nosuid,nodev,noexec,uid=1001,gid=1001 \
  --tmpfs /app/.next/cache:rw,nosuid,nodev,noexec,uid=1001,gid=1001 \
  -e INTERNAL_API_BASE_URL=http://127.0.0.1:18080 -e HOSTNAME=0.0.0.0 "$ref")
trap 'docker rm -f "$id" >/dev/null' EXIT
docker cp "$id:/app/.next/BUILD_ID" evidence/BUILD_ID
docker cp "$id:/app/.next/static" evidence/static
docker exec -i "$id" node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { access, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
assert.equal(process.getuid(), 1001);
assert.equal(process.getgid(), 1001);
await assert.rejects(access("/app/.env"));
await writeFile("/app/.next/cache/write-check", "1");
const api = createServer(async (req,res) => {
  if (req.url === "/api/v1/site/config") return res.end(JSON.stringify({data:{siteName:"Container test"}}));
  if (req.url.endsWith("/logo-upload-access")) return res.writeHead(204).end();
  if (req.url.endsWith("/logo")) {
    const data = [];
    for await (const chunk of req) data.push(chunk);
    assert.equal((await sharp(Buffer.concat(data)).metadata()).format, "webp");
    return res.writeHead(201).end(JSON.stringify({data:{url:"/site-assets/site-logo-abc123xyz.png"}}));
  }
  res.writeHead(404).end();
});
api.listen(18080, "127.0.0.1");
const get = (path, options) => fetch("http://127.0.0.1:3000" + path, options);
for (let n = 0; n < 50; n++) {
  if (await get("/api/live").then(r => r.ok, () => false)) break;
  await delay(200);
}
assert.equal((await get("/api/ready")).status, 200);
const html = await get("/login");
assert.match(await html.text(), /Container test/);
assert.match(html.headers.get("cache-control"), /no-store/);
const form = new FormData();
form.set("file", new Blob([await sharp({create:{width:32,height:32,channels:3,background:"red"}}).png().toBuffer()],{type:"image/png"}), "logo.png");
assert.equal((await get("/api/site-logo", {method:"POST",headers:{Authorization:"SiteLogo smoke"},body:form})).status, 201);
assert.equal((await get("/_next/image?url=%2Ffavicon.ico&w=64&q=75")).status, 200);
await writeFile("/tmp/mcmods-draining", "1");
assert.equal((await get("/api/ready")).status, 503);
assert.equal((await get("/api/live")).status, 200);
api.close();
JS
docker stop --time 40 "$id"
code=$(docker inspect --format '{{.State.ExitCode}}' "$id")
[[ "$code" == 0 || "$code" == 143 ]]
