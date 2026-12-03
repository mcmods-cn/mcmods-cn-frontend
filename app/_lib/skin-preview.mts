import type { SkinTexture } from "./skin-api";

type PreviewTexture = Pick<SkinTexture, "kind" | "model" | "textureHash" | "textureUrl">;

export function skinPreviewAppearance(
  profile?: { skin?: PreviewTexture | null; cape?: PreviewTexture | null } | null,
  texture?: PreviewTexture,
) {
  const skin = texture?.kind === "skin" ? texture : profile?.skin;
  const cape = texture?.kind === "cape" ? texture : profile?.cape;
  return { skin, cape, model: skin?.model ?? "default" };
}
