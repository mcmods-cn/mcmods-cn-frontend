import { ApiError, apiErrorMessage, type ErrorTranslator } from "./api-error.mts";
import { uploadBoundFile } from "./oss-upload";

export const blueprintAccept = ".nbt,.schem,.schematic,.litematic";
export function isBlueprintFile(file: File) {
  return /\.(?:nbt|schem|schematic|litematic)$/i.test(file.name);
}

export function validBlueprint(file: File) {
  return isBlueprintFile(file) && file.size > 0 && file.size <= 32 * 1024 * 1024;
}

export type BlueprintProgress = {
  phase: "hashing" | "uploading" | "confirming";
  loaded: number;
  total: number;
  retryCount?: number;
};

export function uploadBlueprintAsset(file: File, token: string, signal: AbortSignal,
  onProgress?: (progress: BlueprintProgress) => void, coverFor?: string) {
  if (coverFor ? !["image/webp", "image/jpeg", "image/png"].includes(file.type) ||
    !file.size || file.size > 16 * 1024 * 1024 : !validBlueprint(file)) {
    throw new ApiError("Invalid blueprint asset", 422, coverFor ? "OSS_RASTER_INVALID" : "BLUEPRINT_FILE_INVALID");
  }
  return uploadBoundFile(file, token, {
    root: "/api/v1/users/me/oss/uploads", uploadTransport: "relay",
    source: coverFor ? `blueprint_cover:${coverFor}` : "blueprint",
    contentType: coverFor ? file.type : "application/octet-stream", signal,
    onHashProgress: (loaded, total) => onProgress?.({ phase: "hashing", loaded, total }),
    onProgress: (loaded, total, { retryCount }) => onProgress?.({ phase: "uploading", loaded, total, retryCount }),
    onConfirming: () => onProgress?.({ phase: "confirming", loaded: file.size, total: file.size }),
  });
}

export function blueprintUploadError(error: unknown, t: ErrorTranslator) {
  if (error instanceof ApiError) {
    if (error.code === "BLUEPRINT_FILE_INVALID") return t("blueprints.fileLimit");
    if (error.status === 422 && !error.code.startsWith("OSS_RASTER")) return t("blueprints.invalidBytes");
    if (error.status === 404 || error.status === 409 || error.status === 502 ||
        error.code === "OSS_UPLOAD_OBJECT_MISSING" || error.code === "API_RESPONSE_EMPTY") return t("blueprints.relayFailed");
  }
  return apiErrorMessage(error, t, t("blueprints.relayFailed"));
}
