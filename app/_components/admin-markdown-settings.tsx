"use client";

import { useAdminDirty } from "./admin-navigation";
import { invalidateSiteMarkdownConfig } from "../_lib/site-markdown-config";
import { useState } from "react";
import { apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import { MarkdownRendererConfig, normalizeMarkdownConfig } from "../_lib/markdown-config";
import { InlineMessage, cleanError } from "./admin-console-shared";

export function MarkdownConfigPanel({ initialConfig, token }: { initialConfig: MarkdownRendererConfig; token: string }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(() => normalizeMarkdownConfig(initialConfig));
  const [base, setBase] = useState(draft);
  useAdminDirty(JSON.stringify(draft) !== JSON.stringify(base));
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const toggles: Array<keyof MarkdownRendererConfig> = [
    "core",
    "abbreviations",
    "emoji",
    "footnotes",
    "subscript",
    "superscript",
    "taskLists",
    "katex",
    "expandTabs",
    "imageSize",
    "plantUML",
    "codeHighlight",
    "enhancedTables",
    "collapsibleBlocks",
    "alertBlocks",
    "toc",
  ];

  async function saveMarkdownConfig() {
    setSaving(true);
    setMessage("");
    try {
      const saved = await apiRequest<MarkdownRendererConfig>(
        "/api/v1/admin/config/markdown",
        { method: "PUT", body: JSON.stringify(normalizeMarkdownConfig(draft)) },
        token,
      );
      const snapshot = normalizeMarkdownConfig(saved);
      setBase(snapshot); setDraft(snapshot);
      invalidateSiteMarkdownConfig();
      setMessage(t("admin.markdown.configSaved"));
    } catch (error) {
      setMessage(cleanError(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset disabled={saving} className="grid min-w-0 gap-4">
      <section className="surface rounded-lg p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">{t("admin.markdown.title")}</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">{t("admin.markdown.description")}</p>
          </div>
          <button className="button-primary focus-ring" disabled={saving} type="button" onClick={saveMarkdownConfig}>
            {saving ? t("admin.saving") : t("admin.markdown.save")}
          </button>
        </div>
        {message ? <InlineMessage text={message} /> : null}
      </section>

      <section className="surface rounded-lg p-4">
        <h3 className="mb-3 font-bold">{t("admin.markdown.parserSwitches")}</h3>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {toggles.map((key) => (
            <label key={key} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] p-3 text-sm font-semibold">
              <span>{t(`admin.markdown.parsers.${key}`)}</span>
              <input
                checked={Boolean(draft[key])}
                type="checkbox"
                onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.checked }))}
              />
            </label>
          ))}
        </div>
      </section>

      <section className="surface rounded-lg p-4">
        <h3 className="mb-3 font-bold">{t("admin.markdown.options")}</h3>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <label className="text-sm font-semibold">
            {t("admin.markdown.tabSize")}
            <input className="field mt-2" min={1} max={8} type="number" value={draft.tabSize} onChange={(event) => setDraft((current) => ({ ...current, tabSize: Number(event.target.value) }))} />
          </label>
          <label className="text-sm font-semibold xl:col-span-2">
            {t("admin.markdown.plantUMLServer")}
            <input className="field mt-2" readOnly value="/plantuml" />
            <span className="mt-2 block text-xs font-normal leading-5 text-[var(--muted)]">{t("admin.markdown.plantUMLServerHint")}</span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">
              {t("admin.markdown.tocMinDepth")}
              <input className="field mt-2" min={1} max={6} type="number" value={draft.tocMinDepth} onChange={(event) => setDraft((current) => ({ ...current, tocMinDepth: Number(event.target.value) }))} />
            </label>
            <label className="text-sm font-semibold">
              {t("admin.markdown.tocMaxDepth")}
              <input className="field mt-2" min={1} max={6} type="number" value={draft.tocMaxDepth} onChange={(event) => setDraft((current) => ({ ...current, tocMaxDepth: Number(event.target.value) }))} />
            </label>
          </div>
        </div>
      </section>
    </fieldset>
  );
}
