import assert from "node:assert/strict";
import test from "node:test";
import { bindNotice, readIdentities } from "./oauth-identities.mts";
import { oauthBindURL, oauthProviders, settingsPath } from "./oauth-navigation.mts";
import { loadLocaleDictionary, readMessage } from "./locale-dictionaries.mts";
import { messageBundles, projectMessages, type MessageBundle } from "./route-messages.mts";
import { uiLocaleCodes } from "./ui-locale.mts";

test("bind links use the public API prefix, a known provider and the fixed settings return", () => {
  assert.deepEqual(oauthProviders.map(item => item.key).sort(), ["github", "google", "qq", "wechat"]);
  for (const { key } of oauthProviders) {
    const url = new URL(oauthBindURL("https://api.example.test/base", key));
    assert.equal(url.pathname, `/base/api/v1/auth/oauth/${key}/start`);
    assert.deepEqual([...url.searchParams], [["intent", "bind"], ["next", settingsPath]]);
  }
  assert.equal(oauthBindURL("https://api.example.test", "../admin" as "qq"), "");
  const notice = (query: string) => bindNotice(new URLSearchParams(query));
  assert.equal(notice("section=settings"), undefined);
  assert.deepEqual(notice("oauth_bound=github"), { provider: "github", key: "oauthBind.success", success: true });
  for (const query of ["oauth_bound=unknown", "oauth_bound=qq&oauth_bound=google", "oauth_bind_error=session&oauth_bound=qq"]) {
    assert.ok(!notice(query)?.success);
  }
});

test("identity snapshots accept disabled bindings and reject ambiguous or malformed authority flags", () => {
  const entry = { provider: "github" as const, displayName: "GitHub", enabled: false, bound: true,
    boundAt: "2026-12-27T08:15:00Z", canUnbind: false, externalDisplayName: "Fern" };
  const snapshot = { hasPassword: false, providers: [entry] };
  assert.equal(readIdentities(snapshot), snapshot);
  assert.throws(() => readIdentities({ ...snapshot, providers: [entry, entry] }));
  assert.throws(() => readIdentities({ ...snapshot, providers: [{ ...entry, canUnbind: "false" as unknown as boolean }] }));
  assert.throws(() => readIdentities({ ...snapshot, providers: [{ ...entry, boundAt: "invalid" }] }));
});

test("every route owns footer copy and account bundles own distinct binding errors in every language", async () => {
  const codes = ["already_bound_other", "provider_already_bound", "session", "cancelled", "provider", "unavailable"];
  for (const locale of uiLocaleCodes) {
    const { ownMessages } = await loadLocaleDictionary(locale);
    for (const bundle of Object.keys(messageBundles) as MessageBundle[]) {
      const selected = projectMessages(ownMessages, bundle);
      assert.ok(readMessage(selected, "footer.tagline"));
      if (bundle !== "accounts") assert.equal(selected.oauthBind, undefined);
    }
    const accounts = projectMessages(ownMessages, "accounts");
    const errors = codes.map(code => readMessage(accounts, bindNotice(new URLSearchParams({ oauth_bind_error: code }))!.key));
    assert.ok(errors.every(Boolean));
    assert.equal(new Set(errors).size, codes.length);
  }
});
