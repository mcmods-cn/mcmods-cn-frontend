"use client";

import { useSearchParams } from "next/navigation";
import { updateLocation } from "../_lib/page-location.mts";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { plantUmlPreview } from "../_lib/plantuml-preview.mts";
import { useToolPreview } from "./use-tool-preview";
import { useSiteMarkdownConfig } from "../_lib/site-markdown-config";

type ViewMode = "edit" | "preview";

export function ToolsPlantUML() {
  const { t } = useI18n();
  const { plantUML } = useSiteMarkdownConfig();
  const [previous, setPrevious] = useState<string>();
  const [failed, setFailed] = useState("");
  const [source, setSource] = useState(() => t("tools.plantuml.defaultSource"));
  const viewMode: ViewMode = useSearchParams().get("view") === "preview" ? "preview" : "edit";
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const preview = useToolPreview(viewMode, source, 400);
  const previewUrl = useMemo(() => plantUML && preview ? plantUmlPreview(preview) : "", [plantUML, preview]);
  const tooLong = source.length > 32768 || Boolean(plantUML && preview?.trim() && !previewUrl);

  async function copySource() {
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(source);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
      setCopyError(true);
    }
  }

  function resetExample() {
    if (source !== t("tools.plantuml.defaultSource")) setPrevious(source);
    setSource(t("tools.plantuml.defaultSource"));
  }

  return (
    <main className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      <nav className="mx-auto max-w-7xl px-4 pt-4"><Link className="focus-ring font-bold text-[var(--accent)]" href="/tools">← {t("tools.title")}</Link></nav>

      <section className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[var(--accent)]">{t("tools.plantuml.kicker")}</p>
            <h1>{t("tools.plantuml.title")}</h1>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("tools.plantuml.description")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className="button-secondary focus-ring" type="button" onClick={resetExample}>
              {t("tools.plantuml.reset")}
            </button>
            {previous !== undefined && <button type="button" className="button-secondary focus-ring" onClick={() => { setSource(previous); setPrevious(undefined); }}>{t("social.undo")}</button>}
            <button className="button-secondary focus-ring" type="button" onClick={copySource}>
              {copied ? t("tools.plantuml.copied") : t("tools.plantuml.copySource")}
            </button>
            {previewUrl && !tooLong && failed !== previewUrl && preview === source ? (
              <a className="button-primary focus-ring" href={previewUrl} rel="noreferrer" target="_blank">
                {t("tools.plantuml.openSvg")}
              </a>
            ) : null}
          </div>
          <div className="grid grid-cols-2 rounded-lg border border-[var(--line)] bg-[var(--panel)] p-1 md:hidden">
            {(["edit", "preview"] as const).map((mode) => (
              <button
                key={mode}
                className={`focus-ring rounded-md px-4 py-2 text-sm font-bold ${
                  viewMode === mode ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--muted)]"
                }`}
                type="button"
                aria-pressed={viewMode === mode}
                onClick={() => { if (mode !== viewMode) updateLocation({ view: mode }); }}
              >
                {t(mode === "edit" ? "tools.plantuml.edit" : "tools.plantuml.preview")}
              </button>
            ))}
          </div>
        </div>

        {!plantUML && <p role="status">{t("interaction.proxy")}</p>}
        {tooLong && <p role="alert">{t("interaction.longDiagram")}</p>}
        {copyError ? <p role="alert" className="mb-4 text-sm font-bold text-[var(--red)]">{t("common.copyFailed")}</p> : null}
        <div className="grid grid-cols-1 min-h-[calc(100vh-15rem)] gap-4 md:grid-cols-[0.9fr_1.1fr]">
          <section className={`${viewMode === "preview" ? "hidden md:flex" : "flex"} surface min-w-0 min-h-[28rem] flex-col rounded-lg`}>
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
              <h2 className="font-bold">{t("tools.plantuml.editorTitle")}</h2>
              <span className="text-xs font-semibold text-[var(--muted)]">{t("tools.plantuml.charCount", { count: source.length })}</span>
            </div>
            <textarea
              aria-label={t("tools.plantuml.editorTitle")}
              className="m-1 min-h-0 flex-1 resize-none bg-transparent p-3 font-mono text-sm leading-6"
              spellCheck={false}
              value={source}
              onChange={(event) => setSource(event.target.value)}
            />
          </section>

          <section className={`${viewMode === "edit" ? "hidden md:flex" : "flex"} surface min-w-0 min-h-[28rem] flex-col rounded-lg`}>
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
              <h2 className="font-bold">{t("tools.plantuml.previewTitle")}</h2>
              <span className="text-xs font-semibold text-[var(--muted)]">{t("tools.plantuml.svgPreview")}</span>
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-[var(--panel-subtle)] p-4">
              {failed && failed === previewUrl ? <p role="alert">{t("interaction.diagramError")} <button className="button-secondary focus-ring" onClick={() => setFailed("")} type="button">{t("common.retry")}</button></p> : previewUrl && !tooLong ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  alt={t("tools.plantuml.previewAlt")}
                  className="mx-auto max-w-full rounded-lg border border-[var(--line)] bg-white p-4"
                  key={previewUrl} onError={() => setFailed(previewUrl)} src={previewUrl}
                />
              ) : (
                <p className="text-sm text-[var(--muted)]">{t("tools.plantuml.empty")}</p>
              )}
            </div>
          </section>
        </div>
      </section>
    </main>
  );
}
