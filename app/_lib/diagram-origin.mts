// Build-time configuration only. Never take a postMessage target from Markdown.
export function diagramOrigin(configured?: string) {
  if (!configured) return "https://embed.diagrams.net";
  const url = new URL(configured);
  if (url.protocol !== "https:" || url.hostname.includes("*") || url.href !== url.origin + "/") {
    throw new Error("NEXT_PUBLIC_DRAWIO_ORIGIN must be a bare HTTPS origin");
  }
  return url.origin;
}

export const DRAWIO_ORIGIN = diagramOrigin(process.env.NEXT_PUBLIC_DRAWIO_ORIGIN);
