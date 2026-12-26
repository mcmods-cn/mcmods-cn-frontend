import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { checkPublicBuild, deploymentVersion } from "./build-policy.mts";
import { resolvePublicDeploymentConfig } from "./deployment-env.mts";
import { assertPublic, checkRendering } from "../../scripts/check-build.mjs";
import { apiImageURL } from "./api-image-url.mts";
import { oauthProviderRedirect } from "./oauth-navigation.mts";
import { GET } from "../authentication-write-config/route.ts";

test("production public origin registry rejects private hosts, custom cluster domains and unknown build inputs", () => {
  const config = { apiBaseURL: "https://api.example.test", siteURL: "https://www.example.test" };
  const env = { NODE_ENV: "production" };
  checkPublicBuild(config, env);
  for (const host of ["api", "127.1", "10.0.0.1", "0x7f000001", "[::1]", "api.default.svc.region", "api.cluster.local", "api.private.custom.invalid"]) {
    for (const key of ["apiBaseURL", "siteURL", "yggdrasilAPIRoot"]) {
      assert.throws(() => checkPublicBuild(resolvePublicDeploymentConfig({ ...config, [key]: "https://" + host }, "production"), env));
    }
    for (const name of ["IMAGE", "MEDIA", "CONNECT", "FONT"]) {
      assert.throws(() => checkPublicBuild(config, { ...env, ["NEXT_PUBLIC_CSP_" + name + "_ORIGINS"]: "https://" + host }));
    }
  }
  assert.throws(() => checkPublicBuild(config, { ...env, NEXT_PUBLIC_INTERNAL_API_BASE_URL: "https://secret.test" }));
  assert.throws(() => checkPublicBuild(config, { ...env, NEXT_PUBLIC_ICONFONT_SYMBOL_URL: "https://secret.test/i.js" }));
  checkPublicBuild(config, { ...env, PUBLIC_ORIGIN_ALLOWLIST: "https://api.example.test,https://www.example.test,https://cdn.test", NEXT_PUBLIC_CSP_IMAGE_ORIGINS: "https://cdn.test" });
});

test("runtime origin never enters worker, images, OAuth or browser source", async t => {
  const env = process.env;
  const sentinel = "private-" + crypto.randomUUID() + ".example";
  process.env = { ...env, INTERNAL_API_BASE_URL: "http://" + sentinel, NODE_ENV: "production", NEXT_PUBLIC_API_BASE_URL: "https://api.example.test/proxy" };
  t.after(() => { process.env = env; });
  for (const file of ["app/_lib/api.ts", "app/_lib/api-image-url.mts", "app/login/provider/page.tsx", "app/authentication-write-config/route.ts", "public/authentication-write-worker.js", "proxy.ts"]) {
    const source = await readFile(file, "utf8");
    assertPublic(source, [sentinel, "server-api-url"]);
  }
  assert.throws(() => assertPublic(encodeURIComponent("http://" + sentinel), [sentinel]));
  const config = GET();
  const { apiBaseURL } = await config.json();
  assert.equal(apiBaseURL, "https://api.example.test/proxy");
  assert.equal(apiImageURL("/image"), apiBaseURL + "/image");
  assert.equal(apiImageURL("https://api.default.svc.private/i"), "");
  assert.equal(apiImageURL("https://" + sentinel + "/i"), "");
  assert.equal(apiImageURL("https://oss.mcmods.cn/i"), "https://oss.mcmods.cn/i");
  assert.equal(oauthProviderRedirect(apiBaseURL, "github", "/admin"), apiBaseURL + "/api/v1/auth/oauth/github/start?next=%2Fadmin");
});

test("release guards reject unstable identifiers, uncoordinated ISR and mismatched action keys", () => {
  assert.equal(deploymentVersion({}), undefined);
  assert.equal(deploymentVersion({ NEXT_DEPLOYMENT_ID: "release-2" }), "release-2");
  assert.throws(() => deploymentVersion({ NEXT_DEPLOYMENT_ID: "../zone" }));
  assert.throws(() => deploymentVersion({ NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: "short" }));
  const key = Buffer.alloc(32, 1).toString("base64");
  deploymentVersion({ NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: key });
  const dynamic = { routes: {}, dynamicRoutes: {} };
  const actions = { node: { save: {} }, edge: {}, encryptionKey: key };
  assert.throws(() => checkRendering(dynamic, actions, ""));
  checkRendering(dynamic, actions, key);
  checkRendering({ ...dynamic, routes: { "/icon.svg": { initialRevalidateSeconds: false } } }, actions, key);
  assert.throws(() => checkRendering({ ...dynamic, routes: { "/icon.svg": { initialRevalidateSeconds: 60 } } }, actions, key));
  assert.throws(() => checkRendering({ ...dynamic, routes: { "/favicon.ico": { initialRevalidateSeconds: false } } }, actions, key));
  assert.throws(() => checkRendering({ ...dynamic, routes: { "/login": { initialRevalidateSeconds: 300 } } }, actions, key));
});
