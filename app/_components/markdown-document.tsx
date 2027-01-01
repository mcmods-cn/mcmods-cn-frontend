"use client";

/* eslint-disable @next/next/no-img-element */
import { use, isValidElement, memo, type ReactNode, useContext, useEffect, useMemo, useId, useRef, useState, useSyncExternalStore } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import type { PhrasingContent, Root as MdastRoot } from "mdast";
import type { Processor } from "unified";
import remarkDirective from "remark-directive";
import remarkEmoji from "remark-emoji";
import { prepareMarkdownDefinitions, remarkDetailsDirective, remarkSiteGfm } from "../_lib/markdown-syntax.mts";
import { useSiteMarkdownConfig } from "../_lib/site-markdown-config";
import remarkMath from "remark-math";
import type { PluggableList } from "unified";
import { API_BASE_URL, apiRequest } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { remarkHeadingIndex, type MarkdownTocItem } from "../_lib/markdown-toc.mts";
import { escapeMarkdownMarkerLiterals } from "../_lib/markdown-markers.mts";
import { replaceMarkdownTextNodes, replaceStickerTokensInTree } from "../_lib/sticker-markdown.mts";
import { loadStickerCatalog, stickerCatalogKey, type StickerCatalogItem } from "../_lib/sticker-api";
import { protectCustomSyntax, rehypeMcmodsExtensions } from "../_lib/markdown-extensions.mts";
import { DrawioDiagramPreview, GeoGebraZoomEmbed } from "./markdown-embeds";
import { MarkdownReference, ReferenceContext } from "./markdown-references";

import type { MarkdownRendererProps } from "./markdown-renderer";

let math: Promise<typeof import("rehype-katex")> | undefined;
let highlight: Promise<typeof import("rehype-highlight")> | undefined;

// Only block directives are supported. The inline colon tokenizer would
// otherwise consume Minecraft IDs and sticker codes before the remark pass.
function blockDirectives(this: Processor) {
  const extensions = this.data().micromarkExtensions ??= [];
  const start = extensions.length;
  remarkDirective.call(this);
  for (const extension of extensions.slice(start)) delete extension.text;
}

let mainlandChinaRequest: Promise<boolean> | null = null;

const emptyReferencePath: readonly string[] = [];
const noStickers = new Map<string, StickerCatalogItem>();
const MarkdownDocument = memo(ReactMarkdown);

export function MarkdownRenderer({ markdown, emptyText, referencePath = emptyReferencePath, commentFloorLinks = false, documentOutline }: MarkdownRendererProps) {
  const { locale, t } = useI18n();
  const [isMainlandChina, setIsMainlandChina] = useState(true);
  const instance = useId();
  const headingPrefix = commentFloorLinks || referencePath.length ? `md-${instance}-` : "";
  const hasVideo = /\[(?:video|vedio):/i.test(markdown);
  const codes = useMemo(() => {
    const matches = markdown.matchAll(/\[sticker:([a-z0-9][a-z0-9_-]{0,47}:[a-z0-9][a-z0-9_-]{0,47})]/g);
    const found = new Set<string>();
    for (const match of matches) { found.add(match[1]); if (found.size >= 50) break; }
    return [...found].join(",");
  }, [markdown]);
  const [catalog, setCatalog] = useState<{ key: string; index?: Map<string, StickerCatalogItem> }>();
  const [attempt, setAttempt] = useState(0);
  const key = locale + ":" + codes + ":" + attempt;
  const stickers = catalog?.key === key ? catalog.index ?? noStickers : noStickers;
  const failed = codes && catalog?.key === key && !catalog.index;
  const placeholder = t(catalog?.key !== key ? "common.loading" : failed ? "common.loadFailed" : "common.stickerMissing");
  const normalized = useSiteMarkdownConfig();
  const { preparedSource, abbreviations } = useMemo(() => {
    const source = normalized.expandTabs ? markdown.replaceAll("\t", " ".repeat(normalized.tabSize)) : markdown;
    const { text, abbreviations } = prepareMarkdownDefinitions(escapeMarkdownMarkerLiterals(source), normalized, protectCustomSyntax);
    return { preparedSource: text, abbreviations };
  }, [markdown, normalized]);
  const wantMath = normalized.katex && markdown.includes("$");
  const wantCode = normalized.codeHighlight && /(?:^|\n)[^\n]*(?:\x60{3,}|~{3,})\s*[\w+-]+/.test(markdown);
  if (wantMath) math ??= import("rehype-katex");
  if (wantCode) highlight ??= import("rehype-highlight");
  const rehypeKatex = wantMath ? use(math!).default : undefined;
  const rehypeHighlight = wantCode ? use(highlight!).default : undefined;
  const detailsTitle = t("tools.playground.detailsTitle");
  const remarkPlugins = useMemo(() => {
    const plugins: PluggableList = [() => remarkStickerTokens(stickers, placeholder)];
    if (commentFloorLinks) plugins.push(remarkCommentFloorLinks);
    plugins.push([remarkSiteGfm, normalized]);
    if (normalized.collapsibleBlocks) plugins.push(blockDirectives, [remarkDetailsDirective, detailsTitle]);
    if (normalized.emoji) plugins.push(remarkEmoji);
    if (normalized.katex) plugins.push(remarkMath);
    plugins.push([remarkHeadingIndex, { ...normalized, headingPrefix,
      ...(documentOutline && { toc: false, anchors: documentOutline.anchors }),
    }]);
    return plugins;
  }, [placeholder, headingPrefix, stickers, commentFloorLinks, normalized, detailsTitle, documentOutline]);
  const rehypePlugins = useMemo(() => {
    const plugins: PluggableList = [];
    if (rehypeKatex) plugins.push([rehypeKatex, { output: "mathml", trust: false }]);
    if (rehypeHighlight) plugins.push(rehypeHighlight);
    plugins.push(() => rehypeMcmodsExtensions(normalized, abbreviations, isMainlandChina));
    return plugins;
  }, [normalized, abbreviations, isMainlandChina, rehypeKatex, rehypeHighlight]);

  useEffect(() => {
    let cancelled = false;
    if (!hasVideo) return;
    if (!mainlandChinaRequest) {
      mainlandChinaRequest = apiRequest<{ isMainlandChina: boolean }>("/api/v1/location")
        .then((location) => location.isMainlandChina)
        .catch(() => {
          mainlandChinaRequest = null;
          return true;
        });
    }
    void mainlandChinaRequest.then((value) => {
      if (!cancelled) setIsMainlandChina(value);
    });
    return () => {
      cancelled = true;
    };
  }, [hasVideo]);

  useEffect(() => {
    if (!codes) return;
    const controller = new AbortController();
    loadStickerCatalog(locale, controller.signal, codes.split(",")).then(result => {
      if (controller.signal.aborted) return;
      const index = new Map<string, StickerCatalogItem>();
      for (const pack of result.packs) for (const item of pack.stickers) index.set(stickerCatalogKey(pack.code, item.code), item);
      setCatalog({ key, index });
    }).catch(() => { if (!controller.signal.aborted) setCatalog({ key }); });
    return () => controller.abort();
  }, [codes, locale, key]);

  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!documentOutline || !root.current) return;
    // Index the actual rendered headings, including extensions and duplicate slugs.
    const headings = root.current.querySelectorAll<HTMLElement>("h2[id],h3[id],h4[id],h5[id],h6[id]");
    documentOutline.onChange(Array.from(headings, el => ({ id: el.id, text: el.textContent ?? "" })));
  }, [documentOutline, preparedSource, remarkPlugins]);

  if (!markdown.trim()) return <p className="text-[var(--muted)]">{emptyText}</p>;

  return (
    <div ref={root} className="markdown-preview markdown-preview-grid">
      {failed && <button type="button" className="button-secondary" onClick={() => setAttempt(n => n + 1)}>{t("common.retry")}</button>}
      <MarkdownBody markdown={preparedSource} referencePath={referencePath} rehypePlugins={rehypePlugins} remarkPlugins={remarkPlugins} />
    </div>
  );
}

function remarkStickerTokens(stickers: ReadonlyMap<string, StickerCatalogItem>, placeholder: string) {
  return (tree: MdastRoot) => {
    replaceStickerTokensInTree(tree, (packCode, stickerCode) => stickers.get(stickerCatalogKey(packCode, stickerCode)), placeholder);
  };
}

function remarkCommentFloorLinks() {
  return (tree: MdastRoot) => {
    replaceMarkdownTextNodes(tree, (value) => {
      const pattern = /(^|[^\d])([1-9]\d{0,8})楼/g;
      const children: PhrasingContent[] = [];
      let lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(value))) {
        const numberStart = match.index + match[1].length;
        if (numberStart > lastIndex) children.push({ type: "text", value: value.slice(lastIndex, numberStart) });
        children.push({
          type: "link",
          url: `#floor-${match[2]}`,
          data: { hProperties: { className: ["comment-floor-link"] } },
          children: [{ type: "text", value: `${match[2]}楼` }],
        });
        lastIndex = pattern.lastIndex;
      }
      if (!children.length) return null;
      if (lastIndex < value.length) children.push({ type: "text", value: value.slice(lastIndex) });
      return children;
    });
  };
}

function MarkdownBody({
  markdown,
  rehypePlugins,
  remarkPlugins,
  referencePath,
}: {
  markdown: string;
  rehypePlugins: PluggableList;
  remarkPlugins: PluggableList;
  referencePath: readonly string[];
}) {
  const { ready, user, generation, token } = useAuthSnapshot();
  const actorKey = `${user?.id || "guest"}:${generation}`;
  const parent = useContext(ReferenceContext);
  const slots = useMemo(() => parent?.slots ?? new Set<string>(), [parent]);
  const context = useMemo(() => ({ actorKey, referencePath, slots, ready, token }), [actorKey, referencePath, slots, ready, token]);
  const components = useMemo(() => {
    const headings: Components = {};
    for (const tag of ["h1", "h2", "h3", "h4", "h5", "h6"] as const) {
      const rank = Math.min(6, Number(tag.slice(1)) + 1 + referencePath.length);
      const Heading = ("h" + rank) as "h2";
      headings[tag] = ({ node, ...props }) => <Heading {...props} {...sourceLineAttributes(node)} />;
    }
    return { ...markdownComponents, ...headings };
  }, [referencePath.length]);
  return <ReferenceContext.Provider value={context}>
    <MarkdownDocument components={components} rehypePlugins={rehypePlugins} remarkPlugins={remarkPlugins} skipHtml>
      {markdown}
    </MarkdownDocument>
  </ReferenceContext.Provider>;
}

function MarkdownTableOfContents({ headings }: { headings: string }) {
  const { t } = useI18n();
  const normalized = useSiteMarkdownConfig();
  const tocItems = JSON.parse(headings) as MarkdownTocItem[];
  return (
        <nav className="rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 text-sm">
          <p className="mb-2 font-bold">{t("tools.playground.tableOfContents")}</p>
          <ol className="space-y-1">
            {tocItems.map((item) => (
              <li key={item.id} style={{ paddingLeft: `${Math.max(0, item.depth - normalized.tocMinDepth) * 16}px` }}>
                <a className="target-link inline-flex min-h-11 items-center break-words text-[var(--accent)] underline-offset-4 hover:underline" href={`#${item.id}`}>
                  {item.text}
                </a>
              </li>
            ))}
          </ol>
        </nav>
  );
}

const markdownComponents: Components = {
  nav: ({ node }) => <MarkdownTableOfContents headings={String(node?.properties.dataHeadings ?? "[]")} />,
  p: ({ node, ...props }) => <p {...props} {...sourceLineAttributes(node)} />,
  ul: ({ node, ...props }) => <ul {...props} {...sourceLineAttributes(node)} />,
  ol: ({ node, ...props }) => <ol {...props} {...sourceLineAttributes(node)} />,
  li: ({ node, ...props }) => <li {...props} {...sourceLineAttributes(node)} />,
  blockquote: ({ node, ...props }) => <blockquote {...props} {...sourceLineAttributes(node)} />,
  a: ({ href, children }) =>
    isSafeHref(href) ? (
      <a
        className="font-semibold text-[var(--accent)] underline underline-offset-4"
        href={markdownAssetURL(href)}
        rel="noreferrer"
        target={href?.startsWith("http") ? "_blank" : undefined}
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  table: function MarkdownTable({ node, children }) {
    const { t } = useI18n();
    return <div {...sourceLineAttributes(node)} role="region" aria-label={t("interaction.table")} tabIndex={0}
      className="focus-ring min-w-0 max-w-full overflow-x-auto overscroll-x-contain">
      <table className="w-full min-w-96 text-left text-sm">{children}</table>
    </div>;
  },
  th: ({ children }) => <th className="border-b border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2">{children}</th>,
  td: ({ children }) => <td className="border-b border-[var(--line)] px-3 py-2">{children}</td>,
  pre: ({ node, children }) => {
    if (!isValidElement<{ children?: ReactNode; className?: string }>(children)) return <pre>{children}</pre>;
    const language = /language-(\S+)/.exec(children.props.className ?? "")?.[1] ?? "text";
    const code = reactNodeToText(children).replace(/\n$/, "");
    const sourcePosition = sourceLineAttributes(node);
    if (language.toLowerCase() === "drawio") return <DrawioDiagramPreview key={code} sourcePosition={sourcePosition} xml={code} />;
    return <CopyableCodeBlock code={code} language={language} sourcePosition={sourcePosition}>{children.props.children}</CopyableCodeBlock>;
  },
  time: ({ dateTime, className, children }) =>
    String(className ?? "").includes("markdown-local-time") && dateTime ? (
      <LocalizedMarkdownTime fallback={reactNodeToText(children)} instant={dateTime} />
    ) : (
      <time className={className} dateTime={dateTime}>{children}</time>
    ),
  span: function MarkdownSpan({ className, children }) {
    const context = useContext(ReferenceContext);
    const classes = String(className ?? "");
    const referenceId = reactNodeToText(children).trim().toLowerCase();
    if (classes.includes("markdown-geogebra-embed")) return <GeoGebraZoomEmbed>{children}</GeoGebraZoomEmbed>;
    const kind = classes.match(/markdown-(blueprint|intro|recipe)-reference/)?.[1];
    if (context?.ready && kind) return <MarkdownReference key={context.actorKey + kind + referenceId} publicId={referenceId} kind={kind} context={context} />;
    return <span className={className}>{children}</span>;
  },
  img: function MarkdownImage({ src, alt, width, height, className, node }) {
    const [broken, setBroken] = useState("");
    const { t } = useI18n();
    const safeSrc = typeof src === "string" ? src : "";
    const renderedSrc = markdownAssetURL(safeSrc);
    const isMcIcon = safeSrc.startsWith("/mc-icons/") || String(className ?? "").includes("mc-icon-image");
    const isSticker = String(className ?? "").includes("markdown-sticker");
    if (isSticker) {
      return isSafeHref(safeSrc) ? <img alt={typeof alt === "string" ? alt : ""} className="markdown-sticker" width={48} height={48} loading="lazy" decoding="async" src={renderedSrc} title={typeof alt === "string" ? alt : ""} /> : <span>{t("tools.playground.stickerUnavailable")}</span>;
    }
    if (isMcIcon) {
      return isSafeHref(safeSrc) ? (
        <img alt={typeof alt === "string" ? alt : ""} className="mc-icon-image" width={16} height={16} loading="lazy" decoding="async" src={renderedSrc} />
      ) : null;
    }
    const label = typeof alt === "string" ? alt : "";
    const w = Number(width) || (Number(height) ? Math.round(Number(height) * 16 / 9) : 640);
    const h = Number(height) || Math.round(w * 9 / 16);
    if (!isSafeHref(safeSrc) || broken === renderedSrc) {
      const source = node?.properties.dataPlantSource;
      return typeof source === "string"
        ? <CopyableCodeBlock code={source} language="plantuml" sourcePosition={sourceLineAttributes(node)}>{source}</CopyableCodeBlock>
        : <span role="status" className="inline-flex max-w-full items-center justify-center rounded-lg bg-[var(--panel-subtle)] p-2 text-sm" style={{ width: w, aspectRatio: w + "/" + h }}>{label} · {t("common.loadFailed")}</span>;
    }
    return <img loading="lazy" decoding="async" alt={label} className="max-w-full rounded-lg border border-[var(--line)] object-contain"
      width={w} height={h} style={{ aspectRatio: w + "/" + h }} src={renderedSrc} onError={() => setBroken(renderedSrc)} />;
  },
};

export function sourceLineAttributes(node?: ExtraProps["node"]) {
  const startLine = node?.position?.start?.line;
  const endLine = node?.position?.end?.line;
  return {
    ...(typeof startLine === "number" ? { "data-source-start-line": startLine } : {}),
    ...(typeof endLine === "number" ? { "data-source-end-line": endLine } : {}),
  };
}

function CopyableCodeBlock({ children, code, language, sourcePosition }: { children: ReactNode; code: string; language: string; sourcePosition: ReturnType<typeof sourceLineAttributes> }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyError("");
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch { setCopyError(t("common.copyFailed")); }
  }

  return (
    <figure {...sourcePosition} className="markdown-codeblock">
      <figcaption>
        <span>{language}</span>
        <button className="focus-ring" type="button" onClick={copyCode}>
          {copied ? t("tools.playground.codeCopied") : t("tools.playground.copyCode")}
        </button>
      </figcaption>
      {copyError ? <p role="alert" className="bg-[var(--danger-soft)] px-3 py-2 text-sm text-[var(--danger)]">{copyError}</p> : null}
      <pre tabIndex={0} className="focus-ring">
        <span aria-hidden="true" className="line-numbers">{code.split("\n").map((_, index) => index + 1).join("\n")}</span>
        <code className={`language-${language}`}>{children}</code>
      </pre>
    </figure>
  );
}

function reactNodeToText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number" || typeof node === "bigint") return String(node);
  if (Array.isArray(node)) return node.map(reactNodeToText).join("");
  if (typeof node === "object" && "props" in node) {
    const props = node.props as { children?: ReactNode };
    return reactNodeToText(props.children);
  }
  return "";
}

function LocalizedMarkdownTime({ fallback, instant }: { fallback: string; instant: string }) {
  const { locale } = useI18n();
  const text = useSyncExternalStore(
    () => () => undefined,
    () => {
    const date = new Date(instant);
      if (Number.isNaN(date.getTime())) return fallback;
      return new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZoneName: "short",
      hour12: false,
      }).format(date);
    },
    () => fallback,
  );
  return <time className="markdown-local-time" dateTime={instant} title={fallback}>{text}</time>;
}

function isSafeHref(href?: string) {
  return Boolean(href && !/[\\\u0000-\u001f]/.test(href) && /^(https?:\/\/|\/(?!\/)|#)/i.test(href.trim()));
}

function markdownAssetURL(value?: string) {
  if (!value) return "";
  return value.startsWith("/api/") ? `${API_BASE_URL}${value}` : value;
}
