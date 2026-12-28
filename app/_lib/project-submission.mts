import { ApiError, apiErrorMessage, type ErrorTranslator } from "./api-error.mts";
import { modErrorField } from "./mod-editor-rules.mts";

export type ProjectIssue = {
  text: string;
  field: string;
  retryable?: boolean;
  removable?: boolean;
  storageDisabled?: boolean;
};

const fieldLabels: Record<string, string> = {
  siteId: "mods.submission.fields.siteId", primaryName: "mods.submission.fields.primaryName",
  secondaryName: "editorFlow.localizedName", summary: "mods.submission.fields.summary",
  abbreviation: "mods.submission.fields.abbreviation", iconUrl: "mods.submission.fields.icon",
  modIds: "mods.submission.modIds.identifier", githubProjectPath: "mods.submission.fields.githubProjectPath",
  authors: "mods.submission.sections.authors", links: "mods.submission.sections.links",
  galleryImages: "mods.submission.sections.gallery", compatibilities: "mods.detail.compatibility",
  relationshipGroups: "mods.submission.sections.relationships", bodyMarkdown: "mods.submission.sections.body",
  changeReason: "mods.submission.changeReason",
};

export function projectFieldLabel(path: string, t: ErrorTranslator) {
  const [field, row] = path.split("[");
  if (!Object.hasOwn(fieldLabels, field)) return t("editorFlow.invalid");
  const index = row && Number(row.split("]")[0]);
  return t(fieldLabels[field]) + (typeof index === "number" && Number.isSafeInteger(index) ? " " + (index + 1) : "");
}

export function requestReference(error: ApiError, t: ErrorTranslator) {
  const id = (error.details as { requestId?: unknown } | null)?.requestId;
  return typeof id === "string" && id ? " · " + t("editorFlow.requestId", { id }) : "";
}

export function projectIssue(error: unknown, t: ErrorTranslator, fallback: string, idCount = 0): ProjectIssue {
  if (!(error instanceof ApiError)) return { field: "", text: t("editorFlow.checkReceipt") };
  const { code, status } = error;
  const details = error.details as {
    field?: unknown; fields?: unknown; index?: number; retryable?: boolean; canRemoveIcon?: boolean;
  } | null;
  const reference = requestReference(error, t);
  if (["PROJECT_IMAGE_STORAGE_DISABLED", "PROJECT_IMAGE_STORAGE_UNAVAILABLE", "PROJECT_IMAGE_INVALID",
    "PROJECT_IMAGE_FETCH_FAILED"].includes(code)) {
    return {
      field: "iconUrl", text: apiErrorMessage(error, t, fallback) + reference,
      storageDisabled: code === "PROJECT_IMAGE_STORAGE_DISABLED",
      retryable: details?.retryable === true, removable: details?.canRemoveIcon === true,
    };
  }
  if (code === "MOD_ID_CONFLICT") {
    const index = details?.index;
    const row = index != null && Number.isSafeInteger(index) && index >= 0 && index < idCount
      ? index : idCount === 1 ? 0 : undefined;
    return { field: row === undefined ? "modIds" : `modIds[${row}]`,
      text: t(row === undefined ? "editorFlow.modIdsTaken" : "editorFlow.modIdTaken") + reference };
  }
  if (code === "DUPLICATE_MODPACK_MEMBERS") {
    const positions = (error.details as { positions?: unknown })?.positions;
    const rows = Array.isArray(positions) ? positions.filter(n => Number.isSafeInteger(n) && n >= 0).map(n => n + 1) : [];
    return { field: "mods", text: apiErrorMessage(error, t, fallback) + (rows.length ? " · #" + rows.join(", #") : "") + reference };
  }
  if (code === "PROJECT_SLUG_TAKEN" || code === "MOD_SITE_ID_CONFLICT" || (status === 409 && details?.field === "siteId" && (!code || code === "HTTP_409"))) {
    return { field: "siteId", text: t("editorFlow.siteTaken") + reference };
  }
  const field = code === "CREATOR_ID_REQUIRED" ? "authors" : [400, 422].includes(status)
    ? modErrorField("", details?.field ?? (Array.isArray(details?.fields) && details.fields[0]), details?.index) : "";
  const generic = status === 403 ? t("editorFlow.unknownDenied") : status >= 500 ? t("editorFlow.checkReceipt") : fallback;
  const text = status === 403 && code === "HTTP_403" ? generic : apiErrorMessage(error, t, generic);
  return { field, text: text + reference };
}

export function rejectedToken(error: unknown): error is ApiError {
  if (!(error instanceof ApiError) || error.code !== "FORM_TOKEN_INVALID" || error.status !== 409) return false;
  const details = error.details as { accepted?: unknown; refreshFormToken?: unknown } | null;
  return details?.accepted === false && details.refreshFormToken === true;
}

export async function submitWithToken<T>(take: () => Promise<string>, send: (token: string) => Promise<T>) {
  const first = await take();
  try {
    return await send(first);
  } catch (error) {
    if (!rejectedToken(error) || error.retryAfter > 0) throw error;
    return send(await take());
  }
}
