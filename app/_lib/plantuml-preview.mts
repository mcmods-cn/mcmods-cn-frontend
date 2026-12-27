import plantumlEncoder from "plantuml-encoder";
import { PLANTUML_PROXY_PATH } from "./markdown-config.ts";

export function plantUmlPreview(source: string, server = PLANTUML_PROXY_PATH) {
  if (server !== PLANTUML_PROXY_PATH || !source.trim() || source.length > 32768) return "";
  const url = PLANTUML_PROXY_PATH + "/svg/" + plantumlEncoder.encode(source.trim());
  return url.length <= 8000 ? url : "";
}
