// Runs in a second process on the frontend's loopback network. It survives
// the application exiting, so a truncated response cannot pass the check.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";

export async function exerciseDrain({ origin, port, signal }) {
  const ssr = Promise.withResolvers(), logo = Promise.withResolvers(), release = Promise.withResolvers();
  const entered = Promise.all([ssr.promise, logo.promise]);
  const url = "/site-assets/site-logo-drain0001.png";
  const api = createServer(async (req, res) => {
    if (req.url === "/api/v1/site/config") {
      ssr.resolve();
      await release.promise;
      return res.end(JSON.stringify({ data: { siteName: "Completed during drain" } }));
    }
    if (req.url.endsWith("/logo-upload-access")) return res.writeHead(204).end();
    if (req.url.endsWith("/logo")) {
      const data = [];
      for await (const chunk of req) data.push(chunk);
      assert.equal((await sharp(Buffer.concat(data)).metadata()).format, "webp");
      logo.resolve();
      await release.promise;
      return res.writeHead(201).end(JSON.stringify({ data: { url } }));
    }
    if (req.url === "/entered") {
      await entered;
      return res.end("ready");
    }
    res.writeHead(404).end();
  });
  api.listen(port, "127.0.0.1");
  await once(api, "listening");
  const deadline = AbortSignal.timeout(20000);
  const get = (path, init) => fetch(origin + path, { signal: deadline, ...init });
  try {
    while (!await get("/api/live").then(r => r.ok, () => false)) await delay(50, undefined, { signal: deadline });
    const form = new FormData();
    const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: "red" } }).png().toBuffer();
    form.set("file", new Blob([png], { type: "image/png" }), "logo.png");
    await Promise.all([
      get("/login").then(async response => {
        assert.equal(response.status, 200);
        const html = await response.text();
        assert.match(html, /Completed during drain/);
        assert.match(html, /<\/html>\s*$/);
      }),
      get("/api/site-logo", { method: "POST", headers: { Authorization: "SiteLogo smoke" }, body: form }).then(async response => {
        assert.equal(response.status, 201);
        assert.deepEqual(await response.json(), { url });
      }),
      (async () => {
        await Promise.race([entered, delay(15000, undefined, { ref: false }).then(() => { throw new Error("Missing in-flight requests"); })]);
        if (signal) await signal();
        // A fresh TCP connection must be refused after SIGTERM before we
        // release either request. A timeout or a 503 is not sufficient.
        for (;;) {
          try {
            const live = await get("/api/live", { headers: { Connection: "close" } });
            await live.body?.cancel();
          } catch (error) {
            if (error.cause?.code === "ECONNREFUSED") break;
            if (error.cause?.code !== "ECONNRESET" && error.cause?.code !== "UND_ERR_SOCKET") throw error;
          }
          await delay(15, undefined, { signal: deadline });
        }
        release.resolve();
      })(),
    ]);
  } finally {
    release.resolve();
    api.close();
    api.closeAllConnections();
  }
}

if (process.env.CONTAINER_DRAIN === "1") await exerciseDrain({ origin: "http://127.0.0.1:3000", port: 18080 });
