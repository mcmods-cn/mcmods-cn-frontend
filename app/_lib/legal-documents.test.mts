import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { effectiveDate, legalVersion, loadLegalDocuments, sectionIds } from "./legal-documents.mts";
import { loadLocaleDictionary, readMessage, type Messages } from "./locale-dictionaries.mts";
import { bundleForPath, projectMessages } from "./route-messages.mts";
import { uiLocaleCodes } from "./ui-locale.mts";
import { siteDocument } from "./site-document.mts";

test("public documents omit only the repeated page title and preserve authored headings", () => {
  const page = { code: "terms", locale: "zh-CN", title: "服务条款", bodyMarkdown: "# 服务条款\r\n\r\n概要\r\n\r\n## 1. 范围" };
  assert.equal(siteDocument("terms", page)?.bodyMarkdown, "概要\n\n## 1. 范围");
  assert.equal(siteDocument("terms", { ...page, title: "新版条款" })?.bodyMarkdown, "# 服务条款\n\n概要\n\n## 1. 范围");
  assert.equal(siteDocument("terms", { ...page, bodyMarkdown: "## 服务条款\n\n正文" })?.bodyMarkdown, "## 服务条款\n\n正文");
  assert.equal(siteDocument("terms", { ...page, bodyMarkdown: "# 服务条款" })?.bodyMarkdown, "# 服务条款");
});

test("both legal documents have complete, distinct translations at the same stable anchors", async () => {
  assert.equal(effectiveDate, "2026-12-30");
  assert.equal(legalVersion, "v1.0");
  assert.equal(uiLocaleCodes.length, 8);
  const paragraphs = new Set<string>();
  for (const locale of uiLocaleCodes) {
    const documents = await loadLegalDocuments(locale);
    for (const kind of ["terms", "privacy"] as const) {
      const { summary, sections } = documents[kind];
      const ids = Object.keys(sections);
      assert.deepEqual(ids, sectionIds[kind], locale);
      assert(ids.length >= 9 && ids.length === new Set(ids).size);
      assert(summary.length > 35);
      const fullText = [summary, ...Object.values(sections).flat()].join(" ");
      assert.doesNotMatch(fullText, /(?<!\p{L})(?:TODO|TBD|FIXME|placeholder)(?!\p{L})|lorem ipsum|待补|待補|\ufffd|\{(?!site\})/iu, locale);
      if (!locale.startsWith("zh") && locale !== "ja-JP") assert.doesNotMatch(fullText, /\p{Script=Han}/u, locale);
      if (locale === "ja-JP") assert.doesNotMatch(fullText, /隐私|服务|信息|我们|条款|請勿|帳號|账号/);
      for (const [id, [title, ...body]] of Object.entries(sections)) {
        assert.match(id, /^[a-z][a-z-]*$/);
        assert(title.trim() && body.length >= 2);
        for (const paragraph of body) {
          assert(paragraph.trim().length >= 12, locale + " " + id);
          assert(!paragraphs.has(paragraph), "duplicated legal paragraph in " + locale + " " + id);
          paragraphs.add(paragraph);
          if (locale === "ja-JP") assert.match(paragraph, /[ぁ-ん]/);
        }
      }
      for (const marker of ["{site}", "Lv.1", "Lv.30", "OAuth", ...(kind === "terms"
        ? ["Modrinth", "CurseForge", "Minecraft", "Mojang", "Microsoft", "DMCA", "EULA"]
        : ["OSS", "SMTP", "365", "IP"])]) assert(fullText.includes(marker), locale + " " + marker);
    }
  }
});

function keys(messages: Messages, prefix = ""): string[] {
  return Object.entries(messages).flatMap(([name, item]): string[] =>
    typeof item === "string" ? [prefix + name] : keys(item, prefix + name + ".")).sort();
}

test("legal navigation has eight-locale key parity and keeps legal copy out of login", async t => {
  const reference = keys((await loadLocaleDictionary("en-US")).ownMessages);
  for (const locale of uiLocaleCodes) {
    const { ownMessages } = await loadLocaleDictionary(locale);
    assert.deepEqual(keys(ownMessages), reference, locale);
    const login = projectMessages(ownMessages, bundleForPath("/login"));
    const bytes = Buffer.from(JSON.stringify(login));
    const compressed = gzipSync(bytes).length;
    t.diagnostic(`${locale} · ${reference.length} keys · ${bytes.length} bytes · ${compressed} gzip`);
    assert(bytes.length < 14500 && compressed < 6000, locale);
    assert(!Object.hasOwn(login, "legal"));
    const agreement = readMessage(login, "login.agreement")!;
    for (const kind of ["terms", "privacy"] as const) {
      const nav = readMessage(login, "footer." + kind);
      assert(nav?.trim());
      assert.equal(agreement.split("{" + kind + "}").length, 2);
      const legal = projectMessages(ownMessages, bundleForPath("/site-affairs/" + kind));
      assert(readMessage(legal, "legal.toc")?.trim());
      assert.equal(readMessage(legal, "footer." + kind), nav);
      assert(!bytes.includes((await loadLegalDocuments(locale))[kind].summary));
    }
  }
});
