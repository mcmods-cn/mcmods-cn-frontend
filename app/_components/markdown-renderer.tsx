"use client";

/* eslint-disable @next/next/no-img-element */
import { isValidElement, memo, type ReactNode, useContext, useEffect, useMemo, useId, useState, useSyncExternalStore } from "react";
import ReactMarkdown, { type Components, type ExtraProps } from "react-markdown";
import type { PhrasingContent, Root as MdastRoot } from "mdast";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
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

type MarkdownRendererProps = {
  markdown: string;
  emptyText: string;
  referencePath?: readonly string[];
  commentFloorLinks?: boolean;
};

let mainlandChinaRequest: Promise<boolean> | null = null;

const emptyReferencePath: readonly string[] = [];
const stickerIndexes = new WeakMap<object, ReadonlyMap<string, StickerCatalogItem>>();
const noStickers = new Map<string, StickerCatalogItem>();
const MarkdownDocument = memo(ReactMarkdown);

export function MarkdownRenderer({ markdown, emptyText, referencePath = emptyReferencePath, commentFloorLinks = false }: MarkdownRendererProps) {
  const { locale, t } = useI18n();
  const [isMainlandChina, setIsMainlandChina] = useState(true);
  const instance = useId();
  const headingPrefix = commentFloorLinks || referencePath.length ? `md-${instance}-` : "";
  const hasVideo = /\[(?:video|vedio):/i.test(markdown);
  const hasStickers = markdown.includes("[sticker:");
  const [catalogIndex, setCatalogIndex] = useState<{ locale: string; index: ReadonlyMap<string, StickerCatalogItem> }>();
  const stickers = hasStickers && catalogIndex?.locale === locale ? catalogIndex.index : noStickers;
  const normalized = useSiteMarkdownConfig();
  const { preparedSource, abbreviations } = useMemo(() => {
    const source = normalized.expandTabs ? markdown.replaceAll("\t", " ".repeat(normalized.tabSize)) : markdown;
    const { text, abbreviations } = prepareMarkdownDefinitions(escapeMarkdownMarkerLiterals(source), normalized, protectCustomSyntax);
    return { preparedSource: text, abbreviations };
  }, [markdown, normalized]);
  const detailsTitle = t("tools.playground.detailsTitle");
  const remarkPlugins = useMemo(() => {
    const plugins: PluggableList = [() => remarkStickerTokens(stickers)];
    if (commentFloorLinks) plugins.push(remarkCommentFloorLinks);
    plugins.push([remarkSiteGfm, normalized]);
    if (normalized.collapsibleBlocks) plugins.push(remarkDirective, [remarkDetailsDirective, detailsTitle]);
    if (normalized.emoji) plugins.push(remarkEmoji);
    if (normalized.katex) plugins.push(remarkMath);
    plugins.push([remarkHeadingIndex, { ...normalized, headingPrefix }]);
    return plugins;
  }, [headingPrefix, stickers, commentFloorLinks, normalized, detailsTitle]);
  const rehypePlugins = useMemo(() => {
    const plugins: PluggableList = [];
    if (normalized.katex) plugins.push([rehypeKatex, { output: "mathml", trust: false }]);
    if (normalized.codeHighlight) plugins.push(rehypeHighlight);
    plugins.push(() => rehypeMcmodsExtensions(normalized, abbreviations, isMainlandChina));
    return plugins;
  }, [normalized, abbreviations, isMainlandChina]);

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
    if (!hasStickers) return;
    let cancelled = false;
    void loadStickerCatalog(locale).then((catalog) => {
      if (cancelled) return;
      let index = stickerIndexes.get(catalog);
      if (!index) {
        const next = new Map<string, StickerCatalogItem>();
        for (const pack of catalog.packs) {
          for (const sticker of pack.stickers) next.set(stickerCatalogKey(pack.code, sticker.code), sticker);
        }
        index = next;
        stickerIndexes.set(catalog, index);
      }
      setCatalogIndex({ locale, index });
    }).catch(() => { if (!cancelled) setCatalogIndex(undefined); });
    return () => { cancelled = true; };
  }, [locale, hasStickers]);

  if (!markdown.trim()) return <p className="text-[var(--muted)]">{emptyText}</p>;

  return (
    <div className="markdown-preview markdown-preview-grid">
      <MarkdownBody markdown={preparedSource} referencePath={referencePath} rehypePlugins={rehypePlugins} remarkPlugins={remarkPlugins} />
    </div>
  );
}

function remarkStickerTokens(stickers: ReadonlyMap<string, StickerCatalogItem>) {
  return (tree: MdastRoot) => {
    replaceStickerTokensInTree(tree, (packCode, stickerCode) => stickers.get(stickerCatalogKey(packCode, stickerCode)));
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
  return <ReferenceContext.Provider value={context}>
    <MarkdownDocument components={markdownComponents} rehypePlugins={rehypePlugins} remarkPlugins={remarkPlugins} skipHtml>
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
                <a className="text-[var(--accent)] underline-offset-4 hover:underline" href={`#${item.id}`}>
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
  h1: ({ node, ...props }) => <h1 {...props} {...sourceLineAttributes(node)} />,
  h2: ({ node, ...props }) => <h2 {...props} {...sourceLineAttributes(node)} />,
  h3: ({ node, ...props }) => <h3 {...props} {...sourceLineAttributes(node)} />,
  h4: ({ node, ...props }) => <h4 {...props} {...sourceLineAttributes(node)} />,
  h5: ({ node, ...props }) => <h5 {...props} {...sourceLineAttributes(node)} />,
  h6: ({ node, ...props }) => <h6 {...props} {...sourceLineAttributes(node)} />,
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
  img: function MarkdownImage({ src, alt, width, height, className }) {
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
    return isSafeHref(safeSrc) ? (
      <img loading="lazy" decoding="async"
        alt={typeof alt === "string" ? alt : ""}
        className="max-w-full rounded-lg border border-[var(--line)]"
        height={typeof height === "number" || typeof height === "string" ? height : undefined}
        src={renderedSrc}
        width={typeof width === "number" || typeof width === "string" ? width : undefined}
      />
    ) : null;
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
      {copyError ? <p role="alert" className="px-3 text-sm text-[var(--red)]">{copyError}</p> : null}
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
  return Boolean(href && /^(https?:\/\/|\/(?!\/)|#)/i.test(href.trim()));
}

function markdownAssetURL(value?: string) {
  if (!value) return "";
  return value.startsWith("/api/") ? `${API_BASE_URL}${value}` : value;
}
