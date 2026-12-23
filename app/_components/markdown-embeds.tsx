/* eslint-disable @next/next/no-img-element */
import { isValidElement, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DRAWIO_ORIGIN, parseDrawioMessage, type DrawioEditorMessage } from "../_lib/drawio";
import { useI18n } from "../_lib/i18n-provider";
import { IconFont } from "./iconfont";
import type { sourceLineAttributes } from "./markdown-renderer";

export function DrawioDiagramPreview({ xml, sourcePosition }: { xml: string; sourcePosition: ReturnType<typeof sourceLineAttributes> }) {
  const { t } = useI18n();
  const [enabled, setEnabled] = useState(false);
  const [failed, setFailed] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [imageSrc, setImageSrc] = useState("");

  useEffect(() => {
    if (!enabled || imageSrc) return;
    const fail = () => { setEnabled(false); setFailed(true); };
    const timeout = window.setTimeout(fail, 15000);
    function receiveMessage(event: MessageEvent<unknown>) {
      if (event.origin !== DRAWIO_ORIGIN) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      const message = parseDrawioMessage<DrawioEditorMessage>(event.data);
      if (message?.error || message?.event === "error") { fail(); return; }
      if (message?.event === "init") {
        iframeRef.current?.contentWindow?.postMessage(
          JSON.stringify({
            action: "export",
            bg: "#ffffff",
            border: 0,
            format: "svg",
            xml,
          }),
          DRAWIO_ORIGIN,
        );
      }
      if (message?.event === "export" && message.data) {
        const image = drawioExportToImageSrc(message.data);
        if (!image) { fail(); return; }
        setImageSrc(image);
      }
    }

    window.addEventListener("message", receiveMessage);
    return () => { clearTimeout(timeout); window.removeEventListener("message", receiveMessage); };
  }, [enabled, xml, imageSrc]);

  if (!enabled) {
    return (
      <figure {...sourcePosition} className="drawio-preview">
        {failed && <p role="alert">{t("interaction.diagramError")}</p>}
        <details><summary className="focus-ring cursor-pointer">{t("interaction.source")}</summary><pre className="overflow-auto">{xml}</pre></details>
        <button className="button-secondary focus-ring" onClick={() => { setFailed(false); setEnabled(true); }} type="button">
          {failed ? t("common.retry") : DRAWIO_ORIGIN === "https://embed.diagrams.net" ? t("tools.playground.sendDiagramPreview") : t("interaction.sendDiagram", { origin: DRAWIO_ORIGIN })}
        </button>
      </figure>
    );
  }

  return (
    <figure {...sourcePosition} className="drawio-preview">
      {imageSrc ? (
        <img alt={t("tools.playground.diagramPreviewAlt")} src={imageSrc} onError={() => { setImageSrc(""); setEnabled(false); setFailed(true); }} />
      ) : (
        <span className="drawio-preview-loading">{t("tools.playground.diagramLoading")}</span>
      )}
      {!imageSrc && <iframe
        onError={() => { setFailed(true); setEnabled(false); }}
        ref={iframeRef}
        src={drawioPreviewUrl()}
        title="draw.io diagram exporter"
        referrerPolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin"
      />}
    </figure>
  );
}

export function GeoGebraZoomEmbed({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [expandedViewport, setExpandedViewport] = useState({ height: 900, width: 1600 });
  const src = findIframeSource(children);
  const expandedDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!expanded) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    const node = expandedDialog.current;
    node?.showModal();
    const updateViewport = () => setExpandedViewport(geoGebraViewport());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    updateViewport();
    document.body.style.overflow = "hidden";
    window.addEventListener("resize", updateViewport);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      node?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
      window.removeEventListener("resize", updateViewport);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [expanded]);

  return (
    <>
      <span className="markdown-embed markdown-geogebra-embed">
        {children}
        {src ? <button className="button-secondary focus-ring geogebra-expand-button" title={t("tools.playground.expandGeoGebra")} type="button" onClick={() => { setExpandedViewport(geoGebraViewport()); setExpanded(true); }}><IconFont name="expand" fallback={t("tools.playground.expandGeoGebra")} /></button> : null}
      </span>
      {expanded && src ? createPortal(
        <dialog ref={expandedDialog} className="fixed inset-0 m-auto max-h-[96dvh] w-[calc(100%_-_2rem)] max-w-none bg-transparent p-0 backdrop:bg-black/70" aria-label={t("tools.playground.geogebraExpanded")} onCancel={() => setExpanded(false)} onMouseDown={(event) => { if (event.target === event.currentTarget) setExpanded(false); }}>
          <section className="flex h-[min(92vh,1200px)] w-full flex-col overflow-hidden rounded-lg bg-[var(--panel)] shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
            <header className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3"><h2 className="font-bold">{t("tools.playground.geogebraExpanded")}</h2><button className="button-secondary focus-ring" type="button" onClick={() => setExpanded(false)}>{t("common.close")}</button></header>
            <iframe
              className="min-h-0 w-full flex-1 border-0"
              allowFullScreen
              src={geoGebraSourceForViewport(src, expandedViewport)}
              title={t("tools.playground.geogebraExpanded")}
              referrerPolicy="strict-origin-when-cross-origin"
              sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
            />
          </section>
        </dialog>,
        document.body,
      ) : null}
    </>
  );
}

function geoGebraViewport() {
  if (typeof window === "undefined") return { height: 900, width: 1600 };
  return {
    height: Math.max(540, Math.floor(window.innerHeight * 0.88) - 72),
    width: Math.max(960, Math.floor(window.innerWidth - 48)),
  };
}

function geoGebraSourceForViewport(src: string, viewport: { height: number; width: number }) {
  const interactiveSource = src
    .replace(/\/width\/\d+\/height\/\d+/, `/width/${viewport.width}/height/${viewport.height}`)
    .replace("/rc/false", "/rc/true")
    .replace("/sdz/false", "/sdz/true")
    .replace(/\/at\/[^/?#]+/, "/at/preferred");
  if (interactiveSource.includes("/szb/")) {
    return interactiveSource.replace(/\/szb\/(?:true|false)/, "/szb/true");
  }
  return interactiveSource.replace("/smb/", "/szb/true/smb/");
}

function findIframeSource(node: ReactNode): string {
  if (Array.isArray(node)) {
    for (const child of node) {
      const src = findIframeSource(child);
      if (src) return src;
    }
    return "";
  }
  if (!isValidElement(node)) return "";
  const props = node.props as { children?: ReactNode; src?: unknown };
  if (node.type === "iframe" && typeof props.src === "string") return props.src;
  return findIframeSource(props.children);
}

function drawioPreviewUrl() {
  const params = new URLSearchParams({
    embed: "1",
    proto: "json",
    spin: "1",
    libraries: "0",
    noExitBtn: "1",
    noSaveBtn: "1",
    saveAndExit: "0",
    chrome: "0",
    ui: "min",
  });
  return `${DRAWIO_ORIGIN}/?${params.toString()}`;
}

function drawioExportToImageSrc(data: string) {
  const trimmed = data.trim();
  if (/^data:image\/(?:svg\+xml|png)[;,]/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("<svg")) return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
  return "";
}

