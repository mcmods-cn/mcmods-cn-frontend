import { plantUmlPreview } from "./plantuml-preview.mts";
import type { Element, ElementContent, Root as HastRoot, Text } from "hast";
import { visit } from "unist-util-visit";
import type { MarkdownRendererConfig } from "../_lib/markdown-config.ts";
import { decodeMarkdownMarker, restoreMarkdownMarkerLiterals } from "../_lib/markdown-markers.mts";

const iconSyntaxPattern = /\[icon:([a-zA-Z0-9_-]+)(?:=([^\],]+))?(?:,([^\]]+))?\]/g;
const videoSyntaxPattern = /\[(?:vedio|video):(?:[^\]\r\n]*\])?/gi;
const geogebraSyntaxPattern = /\[GeoGebra:(?:[^\]\r\n]*\])?/gi;
const timeSyntaxPattern = /\[time:utc[+-]\d{1,2}(?::?\d{2})?;\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}]/gi;
const blueprintSyntaxPattern = /\[bluemap:([a-z0-9]{9})]/gi;
const introSyntaxPattern = /\[intro:([a-z0-9]{9})]/gi;
const recipeSyntaxPattern = /\[recipe:([a-z0-9]{9})]/gi;
const iconMarkerStart = "\uE000MCICON_";
const videoMarkerStart = "\uE000MCVIDEO_";
const geogebraMarkerStart = "\uE000MCGEOGEBRA_";
const timeMarkerStart = "\uE000MCTIME_";
const blueprintMarkerStart = "\uE000MCBLUEPRINT_";
const introMarkerStart = "\uE000MCINTRO_";
const recipeMarkerStart = "\uE000MCRECIPE_";
const customMarkerEnd = "\uE001";

export function rehypeMcmodsExtensions(config: MarkdownRendererConfig, abbreviations: Map<string, string>, isMainlandChina: boolean) {
  return (tree: HastRoot) => {
    const protectedText = new WeakSet<Text>();
    const matcher = markdownTokenMatcher(config, abbreviations);

    visit(tree, "element", (node) => {
      if (["a", "code", "pre", "annotation", "script", "style"].includes(node.tagName)) {
        visit(node, "text", child => { protectedText.add(child); });
      }
      if (config.imageSize && node.tagName === "img") {
        applyImageSize(node);
      }
      if (config.alertBlocks && node.tagName === "blockquote") {
        applyAlertBlock(node);
      }
      if (config.plantUML && node.tagName === "pre") {
        applyPlantUML(node, config.plantUMLServer);
      }
    });

    visit(tree, "text", (node, index, parent) => {
      if (protectedText.has(node) || !parent || index === undefined) return;
      if (parent.type === "element" && ["a", "code", "pre", "annotation", "script", "style"].includes(parent.tagName)) return;
      const replacements = splitTextNode(node.value, matcher, abbreviations, isMainlandChina);
      if (!replacements) return;
      parent.children.splice(index, 1, ...replacements);
      if (parent.type === "element" && parent.tagName === "p" && replacements.some(isMarkdownReferenceNode)) {
        parent.tagName = "div";
        parent.properties.className = ["markdown-reference-line"];
      }
      return index + replacements.length;
    });
    // A user-provided marker becomes ordinary text only after markers created
    // by protectCustomSyntax have been interpreted.
    visit(tree, "text", (node) => {
      if (protectedText.has(node)) {
        node.value = node.value.replace(/\uE000MC(?:ICON|VIDEO|GEOGEBRA|TIME|BLUEPRINT|INTRO|RECIPE)_([^\uE001]+)\uE001/g,
          (marker, payload: string) => decodeMarkdownMarker(payload) ?? marker);
      }
      node.value = restoreMarkdownMarkerLiterals(node.value);
    });
  };
}

function markdownTokenMatcher(config: MarkdownRendererConfig, abbreviations: Map<string, string>) {
  const marker = (group: string, start: string) => `${start}(?<${group}>[^${customMarkerEnd}]+)${customMarkerEnd}`;
  const tokens = [...abbreviations.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  const patterns = [
    marker("protectedIcon", iconMarkerStart),
    marker("protectedVideo", videoMarkerStart),
    marker("protectedGeogebra", geogebraMarkerStart),
    marker("protectedTime", timeMarkerStart),
    marker("blueprint", blueprintMarkerStart),
    marker("intro", introMarkerStart),
    marker("recipe", recipeMarkerStart),
    String.raw`\[icon:(?<icon>[a-zA-Z0-9_-]+)(?:=(?<amount>[^\],]+))?(?:,(?<unit>[^\]]+))?\]`,
    String.raw`\[(?:vedio|video):(?<video>[^\]]+)\]`,
    String.raw`\[[Gg]eo[Gg]ebra:(?<geogebra>[^\]]+)\]`,
  ];
  if (config.superscript) patterns.push(String.raw`\^(?<sup>[^\^\s][^\^]*?)\^`);
  if (config.subscript) patterns.push(String.raw`~(?<sub>[^~\s][^~]*?)~`);
  if (tokens.length) patterns.push(String.raw`\b(?<abbr>${tokens.join("|")})\b`);
  return new RegExp(patterns.join("|"), "g");
}

function splitTextNode(value: string, matcher: RegExp, abbreviations: Map<string, string>, isMainlandChina: boolean) {
  const nodes: Array<Text | Element> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  matcher.lastIndex = 0;
  while ((match = matcher.exec(value))) {
    const groups = match.groups!;
    if (match.index > lastIndex) nodes.push({ type: "text", value: value.slice(lastIndex, match.index) });
    const protectedPayload = groups.protectedIcon || groups.protectedVideo || groups.protectedGeogebra || groups.protectedTime || groups.blueprint || groups.intro || groups.recipe;
    const decoded = protectedPayload ? decodeMarkdownMarker(protectedPayload) : undefined;
    if (protectedPayload && decoded === undefined) {
      nodes.push({ type: "text", value: match[0] });
      lastIndex = matcher.lastIndex;
      continue;
    }
    if (groups.protectedIcon) {
      const token = decoded!;
      const icon = parseIconSyntax(token);
      nodes.push(icon ? createIconNode(icon.name, icon.value, icon.unit) : { type: "text", value: token });
    } else if (groups.protectedVideo) {
      const token = decoded!;
      const video = createVideoEmbedNode(token.slice(token.indexOf(":") + 1, -1), isMainlandChina);
      nodes.push(video ?? { type: "text", value: token });
    } else if (groups.protectedGeogebra) {
      const token = decoded!;
      const geogebra = createGeoGebraEmbedNode(token.slice(token.indexOf(":") + 1, -1));
      nodes.push(geogebra ?? { type: "text", value: token });
    } else if (groups.protectedTime) {
      const token = decoded!;
      nodes.push(createTimeNode(token) ?? { type: "text", value: token });
    } else if (groups.icon) nodes.push(createIconNode(groups.icon, groups.amount, groups.unit));
    else if (groups.video) {
      const video = createVideoEmbedNode(groups.video, isMainlandChina);
      nodes.push(video ?? { type: "text", value: match[0] });
    } else if (groups.geogebra) {
      const geogebra = createGeoGebraEmbedNode(groups.geogebra);
      nodes.push(geogebra ?? { type: "text", value: match[0] });
    } else if (groups.sup) nodes.push({ type: "element", tagName: "sup", properties: {}, children: [{ type: "text", value: groups.sup }] });
    else if (groups.sub) nodes.push({ type: "element", tagName: "sub", properties: {}, children: [{ type: "text", value: groups.sub }] });
    else if (groups.abbr) {
      nodes.push({
        type: "element",
        tagName: "abbr",
        properties: { title: abbreviations.get(groups.abbr) ?? "" },
        children: [{ type: "text", value: groups.abbr }],
      });
    } else if (groups.blueprint) nodes.push(createMarkdownReferenceNode("blueprint", decoded!.slice(-10, -1).toLowerCase()));
    else if (groups.intro) nodes.push(createMarkdownReferenceNode("intro", decoded!.slice(-10, -1).toLowerCase()));
    else if (groups.recipe) nodes.push(createMarkdownReferenceNode("recipe", decoded!.slice(-10, -1).toLowerCase()));
    lastIndex = matcher.lastIndex;
  }
  if (!lastIndex) return null;
  if (lastIndex < value.length) nodes.push({ type: "text", value: value.slice(lastIndex) });
  return nodes;
}

export function protectCustomSyntax(markdown: string) {
  return markdown
    .replace(iconSyntaxPattern, (token) => `${iconMarkerStart}${encodeURIComponent(token)}${customMarkerEnd}`)
    .replace(videoSyntaxPattern, (token) => `${videoMarkerStart}${encodeURIComponent(token)}${customMarkerEnd}`)
    .replace(geogebraSyntaxPattern, (token) => `${geogebraMarkerStart}${encodeURIComponent(token)}${customMarkerEnd}`)
    .replace(timeSyntaxPattern, (token) => `${timeMarkerStart}${encodeURIComponent(token)}${customMarkerEnd}`)
    .replace(blueprintSyntaxPattern, (token) => `${blueprintMarkerStart}${encodeURIComponent(token)}${customMarkerEnd}`)
    .replace(introSyntaxPattern, (token) => `${introMarkerStart}${encodeURIComponent(token)}${customMarkerEnd}`)
    .replace(recipeSyntaxPattern, (token) => `${recipeMarkerStart}${encodeURIComponent(token)}${customMarkerEnd}`);
}

function createMarkdownReferenceNode(kind: "blueprint" | "intro" | "recipe", publicId: string): Element {
  return {
    type: "element",
    tagName: "span",
    properties: { className: [`markdown-${kind}-reference`] },
    children: [{ type: "text", value: publicId.toLowerCase() }],
  };
}

function isMarkdownReferenceNode(node: Text | Element) {
  if (node.type !== "element") return false;
  const classNames = Array.isArray(node.properties?.className) ? node.properties.className : [];
  return classNames.some((value) => typeof value === "string" && /^markdown-(?:blueprint|intro|recipe)-reference$/.test(value));
}

function createTimeNode(token: string): Element | null {
  const match = /^\[time:utc([+-])(\d{1,2})(?::?(\d{2}))?;(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})]$/i.exec(token);
  if (!match) return null;
  const [, sign, hours, minutes = "0", year, month, day, hour, minute, second] = match;
  const offsetMinutes = (Number(hours) * 60 + Number(minutes)) * (sign === "+" ? 1 : -1);
  if (
    Number(hours) > 23 || Number(minutes) > 59 || Number(month) < 1 || Number(month) > 12 ||
    Number(day) < 1 || Number(day) > 31 || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59
  ) return null;
  const wallClock = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
  if (
    wallClock.getUTCFullYear() !== Number(year) || wallClock.getUTCMonth() !== Number(month) - 1 ||
    wallClock.getUTCDate() !== Number(day) || wallClock.getUTCHours() !== Number(hour) ||
    wallClock.getUTCMinutes() !== Number(minute) || wallClock.getUTCSeconds() !== Number(second)
  ) return null;
  const instant = new Date(wallClock.getTime() - offsetMinutes * 60_000);
  if (Number.isNaN(instant.getTime())) return null;
  return {
    type: "element",
    tagName: "time",
    properties: { className: ["markdown-local-time"], dateTime: instant.toISOString(), title: token },
    children: [{ type: "text", value: `${year}-${month}-${day} ${hour}:${minute}:${second} UTC${sign}${hours}${minutes === "0" ? "" : `:${minutes}`}` }],
  };
}

function parseIconSyntax(token: string) {
  const match = /^\[icon:([a-zA-Z0-9_-]+)(?:=([^\],]+))?(?:,([^\]]+))?]$/.exec(token);
  if (!match) return null;
  return { name: match[1], value: match[2], unit: match[3] };
}

function createVideoEmbedNode(payload: string, isMainlandChina: boolean): Element | null {
  const embeds = parseVideoEmbeds(payload);
  if (embeds.length === 0) return null;
  const preferredProvider = isMainlandChina ? "bilibili" : "youtube";
  const embed = embeds.find((item) => item.provider === preferredProvider) ?? embeds[0];
  return {
    type: "element",
    tagName: "span",
    properties: { className: ["markdown-video-embed-group"] },
    children: [{
      type: "element",
      tagName: "span",
      properties: { className: ["markdown-embed", "markdown-video-embed"] },
      children: [
        {
          type: "element",
          tagName: "iframe",
          properties: {
            allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share",
            allowFullScreen: true,
            loading: "lazy",
            referrerPolicy: "strict-origin-when-cross-origin",
            sandbox: ["allow-scripts", "allow-same-origin", "allow-forms", "allow-presentation"],
            src: embed.src,
            title: embed.title,
          },
          children: [],
        },
      ],
    }],
  };
}

function parseVideoEmbeds(payload: string) {
  return payload
    .split(";")
    .map((part) => parseProviderPair(part))
    .filter((pair): pair is { provider: string; value: string } => Boolean(pair))
    .map((pair) => {
      const provider = normalizeVideoProvider(pair.provider);
      if (provider === "bilibili") {
        const id = extractBilibiliID(pair.value);
        if (!id) return null;
        const query = id.toLowerCase().startsWith("av") ? `aid=${encodeURIComponent(id.slice(2))}` : `bvid=${encodeURIComponent(id)}`;
        return { provider, src: `https://player.bilibili.com/player.html?${query}&page=1&high_quality=1&autoplay=0`, title: `Bilibili ${id}` };
      }
      if (provider === "youtube") {
        const id = extractYouTubeID(pair.value);
        if (!id) return null;
        return { provider, src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`, title: `YouTube ${id}` };
      }
      return null;
    })
    .filter((embed): embed is { provider: string; src: string; title: string } => Boolean(embed));
}

function parseProviderPair(part: string) {
  const index = part.indexOf(":");
  if (index <= 0) return null;
  const provider = part.slice(0, index).trim();
  const value = part.slice(index + 1).trim();
  if (!provider || !value) return null;
  return { provider, value };
}

function normalizeVideoProvider(provider: string) {
  const value = provider.toLowerCase();
  if (value === "b" || value === "bili" || value === "bilibili") return "bilibili";
  if (value === "y" || value === "yt" || value === "youtube") return "youtube";
  return "";
}

function extractBilibiliID(input: string) {
  const value = input.trim();
  const bv = value.match(/BV[0-9A-Za-z]+/i)?.[0];
  if (bv) return bv;
  const av = value.match(/av(\d+)/i)?.[0];
  if (av) return av.toLowerCase();
  return null;
}

function extractYouTubeID(input: string) {
  const value = input.trim();
  try {
    const url = new URL(value);
    if (url.hostname.includes("youtu.be")) return sanitizeYouTubeID(url.pathname.split("/").filter(Boolean)[0] ?? "");
    if (url.hostname.includes("youtube.com")) {
      const watchID = url.searchParams.get("v");
      if (watchID) return sanitizeYouTubeID(watchID);
      const segments = url.pathname.split("/").filter(Boolean);
      const markerIndex = segments.findIndex((segment) => ["embed", "shorts", "live"].includes(segment));
      if (markerIndex >= 0) return sanitizeYouTubeID(segments[markerIndex + 1] ?? "");
    }
  } catch {
    return sanitizeYouTubeID(value);
  }
  return sanitizeYouTubeID(value);
}

function sanitizeYouTubeID(value: string) {
  const id = value.trim();
  return /^[A-Za-z0-9_-]{6,32}$/.test(id) ? id : null;
}

function createGeoGebraEmbedNode(payload: string): Element | null {
  const id = extractGeoGebraID(payload);
  if (!id) return null;
  const src = `https://www.geogebra.org/material/iframe/id/${encodeURIComponent(id)}/width/960/height/540/border/888888/rc/false/ai/false/sdz/false/smb/false/stb/false/stbh/false/ld/false/sri/true/at/auto`;
  return {
    type: "element",
    tagName: "span",
    properties: { className: ["markdown-embed", "markdown-geogebra-embed"] },
    children: [
      {
        type: "element",
        tagName: "iframe",
        properties: {
          allowFullScreen: true,
          loading: "lazy",
          referrerPolicy: "strict-origin-when-cross-origin",
          sandbox: ["allow-scripts", "allow-same-origin", "allow-forms", "allow-presentation"],
          src,
          title: `GeoGebra ${id}`,
        },
        children: [],
      },
    ],
  };
}

function extractGeoGebraID(input: string) {
  const value = input.trim();
  try {
    const url = new URL(value);
    if (!url.hostname.includes("geogebra.org")) return null;
    const segments = url.pathname.split("/").filter(Boolean);
    const markerIndex = segments.findIndex((segment) => segment === "m" || segment === "classic");
    if (markerIndex >= 0) return sanitizeGeoGebraID(segments[markerIndex + 1] ?? "");
  } catch {
    return sanitizeGeoGebraID(value);
  }
  return sanitizeGeoGebraID(value);
}

function sanitizeGeoGebraID(value: string) {
  const id = value.trim();
  return /^[A-Za-z0-9_-]{4,64}$/.test(id) ? id : null;
}

function createIconNode(rawName: string, rawValue?: string, rawUnit?: string): Element {
  const name = normalizeIconName(rawName);
  const numericValue = rawValue === undefined ? null : Number(rawValue);
  if (numericValue !== null && Number.isFinite(numericValue)) {
    const icons = createAdaptiveIconNodes(name, numericValue);
    const unit = rawUnit?.trim();
    const children: ElementContent[] = unit
      ? [
          { type: "text", value: `${rawValue}${unit} (` },
          { type: "element", tagName: "span", properties: { className: ["mc-icon-stack"] }, children: icons },
          { type: "text", value: ")" },
        ]
      : [{ type: "element", tagName: "span", properties: { className: ["mc-icon-stack"] }, children: icons }];

    return {
      type: "element",
      tagName: "span",
      properties: { className: ["mc-icon-token", "mc-icon-group"], title: `[icon:${rawName}=${rawValue}${unit ? `,${unit}` : ""}]` },
      children,
    };
  }

  return {
    type: "element",
    tagName: "span",
    properties: { className: ["mc-icon-token", "mc-icon-single"], title: `[icon:${rawName}]` },
    children: [createIconImageNode(name)],
  };
}

function createAdaptiveIconNodes(name: string, value: number): ElementContent[] {
  const normalizedValue = Math.max(0, value);
  const iconCount = normalizedValue / 2;
  if (iconCount > 10) {
    return [
      createIconImageNode(resolveIconVariant(name, "full")),
      { type: "text", value: ` × ${formatIconCount(iconCount)}` },
    ];
  }
  const fullCount = Math.min(64, Math.floor(normalizedValue / 2));
  const hasHalf = normalizedValue - fullCount * 2 > 0;
  const nodes = Array.from({ length: fullCount }, () => createIconImageNode(resolveIconVariant(name, "full")));
  if (hasHalf) nodes.push(createIconImageNode(resolveIconVariant(name, "half")));
  return nodes;
}

function formatIconCount(value: number) {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100).replace(/\.0+$/, "");
}

function createIconImageNode(name: string): Element {
  return {
    type: "element",
    tagName: "img",
    properties: {
      alt: name,
      className: ["mc-icon-image"],
      decoding: "async",
      loading: "lazy",
      src: `/mc-icons/icon-${name}.svg`,
    },
    children: [],
  };
}

function resolveIconVariant(name: string, variant: "full" | "half") {
  if (name === "health") return `health-${variant}`;
  if (name.startsWith("health-")) return `health-${variant}-${name.slice("health-".length)}`;
  if (name === "hunger-level") return `food-${variant}-hunger-level`;
  if (name === "saturation-level") return variant === "full" ? "food-empty-saturation-level-100" : "food-empty-saturation-level-50";
  if (name === "armor") return `armor-${variant}`;
  if (name === "toughness") return `toughness-${variant}`;
  if (name === "toughness-diamond") return `toughness-diamond-${variant}`;
  return `${name}-${variant}`;
}

function normalizeIconName(name: string) {
  return name.trim().replace(/^icon-/, "").replace(/\.svg$/i, "").toLowerCase();
}

function applyImageSize(node: Element) {
  const alt = String(node.properties?.alt ?? "");
  const match = alt.match(/\s*=\s*(\d+)?x(\d+)?\s*$/);
  if (!match) return;
  node.properties = {
    ...node.properties,
    alt: alt.replace(/\s*=\s*(\d+)?x(\d+)?\s*$/, ""),
    width: match[1] ? Math.min(4096, Math.max(1, Number(match[1]))) : undefined,
    height: match[2] ? Math.min(4096, Math.max(1, Number(match[2]))) : undefined,
  };
}

function applyAlertBlock(node: Element) {
  const first = node.children.find(child => !isText(child) || !!child.value.trim());
  if (!isElement(first) || first.tagName !== "p") return;
  const firstText = textContent(first);
  const match = firstText.match(/^\[!(NOTE|TIP|WARNING|DANGER)]\s*/i);
  if (!match) return;
  node.properties = { ...node.properties, className: ["markdown-alert", `markdown-alert-${match[1].toLowerCase()}`] };
  removeLeadingText(first, match[0]);
}

function applyPlantUML(node: Element, server: string) {
  const code = node.children[0];
  if (!isElement(code) || code.tagName !== "code") return;
  const className = code.properties?.className;
  const classes = Array.isArray(className) ? className.map(String) : [];
  if (!classes.includes("language-plantuml")) return;
  const source = restoreMarkdownMarkerLiterals(textContent(code)).replace(/\n$/, "");
  const src = plantUmlPreview(source, server);
  if (!src) return;
  node.tagName = "figure";
  node.properties = { className: ["plantuml-preview"] };
  node.children = [
    {
      type: "element",
      tagName: "img",
      properties: {
        alt: "PlantUML",
        src,
        dataPlantSource: source,
      },
      children: [],
    },
  ];
}

function removeLeadingText(node: Element, prefix: string) {
  const first = node.children[0];
  if (isText(first)) first.value = first.value.replace(prefix, "");
}

function textContent(node: Element | Text): string {
  if (node.type === "text") return node.value;
  return node.children.map((child) => (isText(child) || isElement(child) ? textContent(child) : "")).join("");
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isElement(node: ElementContent | undefined): node is Element {
  return node?.type === "element";
}

function isText(node: ElementContent | undefined): node is Text {
  return node?.type === "text";
}
