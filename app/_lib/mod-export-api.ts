import { firstRecipeQuery, resolveRecipeLayouts, type RecipeQuery } from "./export-recipe-page.mts";
import { readExporterManifest, isAllNamespacesExport } from "./exporter-manifest-preflight.mts";
import { withVerifiedSession } from "./verified-session-write";
import type { captureAuthenticatedSession } from "./auth";
import { API_BASE_URL, ApiError, apiRequest } from "./api";
import {
  uploadBoundFile,
  completeOSSUpload,
  computeFileSHA256,
  OSSDirectUploadTicket,
  OSSFileRecord,
  OSSPutUnconfirmed,
  putFileToOSS,
} from "./oss-upload";
import { assertUploadBinding, type UploadResumeIdentity } from "./mod-export-upload-store";
import type { CatalogResourceVersion } from "./editor-types";
import { waitForPolledJob } from "./job-polling.mts";

export type ModExportJob = {
  id: string;
  modSiteId: string;
  packageId: string;
  actions: ("confirm" | "retry" | "cancel")[];
  source: "mcmods_exporter" | CatalogImportSource;
  reviewStatus: "none" | "pending" | "published" | "rejected" | "mixed";
  confirmationExpiresAt?: string;
  targetVersionPublicId: string;
  overwriteExistingImportData: boolean;
  status: "queued" | "validating" | "confirmation_required" | "importing" | "ready" | "partial" | "failed" | "cancelled";
  progress: number;
  currentStage: string;
  errorCode: string;
  errorDetail: Record<string, unknown>;
  deduplicated: boolean;
  reviewRequired: boolean;
  configuredModids: string[];
  detectedModids: Array<{ id: string; count: number; ratio: number; configured: boolean }>;
  primaryDetectedModid: string;
  modidConfirmationRequired: boolean;
  modidAnalysisHash?: string;
  createdAt: string;
  updatedAt: string;
};

export type SubmittedImportJob = ModExportJob | Pick<ModExportJob, "id">;

async function submitImportJob(path: string, payload: object, token: string, signal?: AbortSignal): Promise<SubmittedImportJob> {
  try {
    return await apiRequest<ModExportJob>(path, { method: "POST", body: JSON.stringify(payload), signal }, token);
  } catch (error) {
    if (error instanceof ApiError && error.status === 500 && error.code === "import_job_accepted_status_unavailable") {
      const details = error.details;
      if (details && typeof details === "object" && "jobId" in details && typeof details.jobId === "string" && details.jobId.trim()) {
        return { id: details.jobId };
      }
    }
    throw error;
  }
}

export type ModExportEntryDetail = {
  recipeQuery: RecipeQuery;
  recipesHasMore?: boolean;
  recipesNextCursor?: string;
  usesHasMore?: boolean;
  usesNextCursor?: string;
  publicId: string;
  data: Record<string, unknown>;
  entryTypeCode: string;
  definitionSchemaVersion: number;
  name: string;
  summary: string;
  contentMarkdown: string;
  contentLocale: string;
  contentProvenance: string;
  registry?: string;
  objectId?: string;
  iconPath?: string;
  previewPath?: string;
  blockstatePath?: string;
  texturePaths?: string[];
  modelAvailable: boolean;
  modelAssetPaths: string[];
  blockEntityModel?: {
    blockId: string;
    blockEntityTypeId: string;
    modelSource: string;
    modelAvailable: boolean;
    variants: Array<{
      variantId: string;
      objPath: string;
      meshPath: string;
      vertexCount: number;
      quadCount: number;
      coordinateSpace: string;
      uvSpace: string;
      uvOrigin: string;
      uvComplete: boolean;
      textures: Array<{ appearance?: string; path: string; uv_transform_required?: boolean }>;
      meshUrl?: string;
      meshSha256?: string;
      meshByteLength?: number;
      mesh?: {
        schema_version?: string;
        coordinate_space?: string;
        uv_space?: string;
        uv_origin?: string;
        vertex_count?: number;
        quad_count?: number;
        faces?: Array<{ vertices: Array<{ position: number[]; uv: number[]; normal: number[] }> }>;
      };
    }>;
  };
  recipes: Record<string, unknown>[];
  uses: Record<string, unknown>[];
  versions: CatalogResourceVersion[];
};

export type ModExportUploadProgress = {
  phase: "hashing" | "preparing" | "uploading" | "confirming" | "importing";
  percent: number;
  loadedBytes?: number;
  totalBytes?: number;
  bytesPerSecond?: number;
  etaSeconds?: number;
  retryCount?: number;
  stalled?: boolean;
  multipart?: boolean;
};

export type CatalogImportSource = "iconexporter" | "iconrenderer" | "letmeseesee" | "irr";

export type ModExportImportOptions = {
  targetVersionPublicId: string;
  overwriteExistingImportData: boolean;
};

export type ModExportUploadControl = {
  signal?: AbortSignal;
  // Bind each cookie-authenticated control request to the initiating account.
  // Do not keep the browser's sign-in lock while streaming bytes to OSS.
  authorize: <T>(write: () => Promise<T>) => Promise<T>;
  resumeTicket?: UploadResumeIdentity;
  expectedDigest?: string;
  initialDigest?: string;
  registration?: { category: string; source: string };
  fileId?: string;
  onConfirming?: (ticket: OSSDirectUploadTicket) => Promise<void>;
  onRegistered?: (fileId: string) => Promise<void>;
  completedPartNumbers?: Iterable<number>;
  onTicket?: (ticket: OSSDirectUploadTicket) => void | Promise<void>;
  onPartComplete?: (partNumber: number) => void;
  allNamespacesMessage?: string;
};

export async function uploadModExportPackage(
  file: File | undefined,
  siteId: string,
  token: string,
  options: ModExportImportOptions,
  onProgress: ((progress: ModExportUploadProgress) => void) | undefined,
  control: ModExportUploadControl,
) {
  const root = `/api/v1/mods/${encodeURIComponent(siteId)}/export-imports`;
  const resume = control.resumeTicket;
  const { authorize } = control;
  const submit = async (ossFileId: string) => {
    control.signal?.throwIfAborted();
    const job = await authorize(() => submitImportJob(root, { ossFileId, ...options }, token, control.signal));
    onProgress?.({ phase: "importing", percent: 100 });
    return job;
  };
  if (control.fileId) return submit(control.fileId);
  if (!file && !(resume && control.registration)) throw new Error("Select the original ZIP to resume");
  let sha256 = resume?.sha256 ?? "";
  if (file && !control.registration) {
    const manifest = await readExporterManifest(file);
    if (control.signal?.aborted) throw new DOMException("Upload cancelled", "AbortError");
    if (isAllNamespacesExport(manifest)) throw new Error(control.allNamespacesMessage || "This import targets one project. Export explicit namespace(s) with /mcmods_export <MODID> all; offline all-namespace exports cannot be assigned to one project.");
    onProgress?.({ phase: "hashing", percent: 0 });
    sha256 = control.initialDigest ?? await computeFileSHA256(file, {
      signal: control.signal,
      onProgress: (hashed, total) => onProgress?.({ phase: "hashing", percent: total > 0 ? Math.round(hashed / total * 100) : 100 }),
    });
    control.signal?.throwIfAborted();
    assertUploadBinding(resume, file, sha256, control.expectedDigest);
  }
  if (resume && control.expectedDigest !== resume.sha256) throw new Error("Upload receipt changed");
  let ticket: OSSDirectUploadTicket;
  if (control.registration && resume) {
    // A lost completion receipt must be resolved with the original ticket.
    ticket = { ...resume, ...control.registration, bucket: "", multipart: resume.multipartUploadId
      ? { uploadId: resume.multipartUploadId, parts: [], partSize: 0 } : undefined };
  } else if (resume) {
    ticket = await authorize(() => resumeModExportUploadTicket(siteId, resume, token, control.signal));
  } else {
    if (!file) throw new Error("Missing upload file");
    onProgress?.({ phase: "preparing", percent: 0 });
    ticket = await authorize(() => apiRequest<OSSDirectUploadTicket>(`${root}/uploads/presign`, {
      method: "POST",
      body: JSON.stringify({
        originalName: file.name,
        contentType: file.type || "application/zip",
        sizeBytes: file.size,
        sha256,
        category: "import-staging",
        source: "mcmods_exporter",
        expiresMinutes: 60,
      }),
      signal: control.signal,
    }, token));
  }
  let record = ticket.file;
  if (ticket.uploadRequired !== false && !control.registration) {
    if (!file) throw new Error("Missing upload file");
    assertUploadBinding(resume, file, sha256, control.expectedDigest, ticket);
    await control.onTicket?.(ticket);
    control.signal?.throwIfAborted();
    onProgress?.({ phase: "uploading", percent: 0 });
    await putFileToOSS(ticket, file, (loaded, total, metrics) => onProgress?.({
      phase: "uploading",
      percent: total > 0 ? Math.round(loaded / total * 100) : 0,
      ...metrics,
    }), {
      signal: control.signal,
      completedPartNumbers: control.completedPartNumbers,
      onPartComplete: control.onPartComplete,
    }).catch((error: unknown) => {
      // Never replay a single PUT on a lost acknowledgement. The original
      // ticket goes to /complete, which verifies the actual stored bytes.
      if (ticket.multipart || !(error instanceof OSSPutUnconfirmed)) throw error;
    });
    if (control.signal?.aborted) throw new DOMException("Upload cancelled", "AbortError");
    await control.onConfirming?.(ticket);
  }
  if (ticket.uploadRequired !== false) {
    onProgress?.({ phase: "confirming", percent: 100 });
    record = await completeOSSUpload<OSSFileRecord>(`${root}/uploads/complete`, ticket, token, control.signal, authorize);
  }
  if (!record?.id) throw new Error("mod export upload did not return a file record");
  control.signal?.throwIfAborted();
  await control.onRegistered?.(record.id);
  return submit(record.id);
}

export function getActiveModExportJob(
  siteId: string,
  targetVersionId: string,
  token: string,
  signal?: AbortSignal,
) {
  return apiRequest<{ job: ModExportJob | null }>(
    `/api/v1/mods/${encodeURIComponent(siteId)}/export-imports/active?source=mcmods_exporter&targetVersionId=${encodeURIComponent(targetVersionId)}`,
    { signal },
    token,
  ).then((response) => response.job);
}

export function cancelModExportJob(siteId: string, jobId: string, token: string) {
  return apiRequest<{ status: "cancelled" }>(
    `/api/v1/mods/${encodeURIComponent(siteId)}/export-imports/${encodeURIComponent(jobId)}/cancel`,
    { method: "POST" },
    token,
  );
}

export async function cancelModExportUpload(siteId: string, ticket: UploadResumeIdentity, token: string) {
  if (!ticket.multipartUploadId) return;
  await apiRequest(`/api/v1/mods/${encodeURIComponent(siteId)}/export-imports/uploads/complete`, {
    method: "POST",
    body: JSON.stringify({ ...ticket, multipartAction: "abort" }),
  }, token);
}

function resumeModExportUploadTicket(
  siteId: string,
  ticket: UploadResumeIdentity,
  token: string,
  signal?: AbortSignal,
) {
  return apiRequest<OSSDirectUploadTicket>(
    `/api/v1/mods/${encodeURIComponent(siteId)}/export-imports/uploads/resume`,
    {
      method: "POST",
      body: JSON.stringify(ticket),
      signal,
    },
    token,
  );
}

export async function uploadEmbeddedIconCatalog(
  file: File, siteId: string, token: string, source: CatalogImportSource,
  options: ModExportImportOptions, onProgress: (progress: ModExportUploadProgress) => void,
  session: ReturnType<typeof captureAuthenticatedSession>, signal: AbortSignal,
) {
  onProgress({ phase: "hashing", percent: 0 });
  const root = `/api/v1/mods/${encodeURIComponent(siteId)}/catalog-imports`;
  const iconsOnly = source === "iconexporter";
  const record = await uploadBoundFile(file, token, {
    root: root + "/uploads", session, signal, source, category: "catalog-import-staging",
    contentType: iconsOnly ? "application/zip" : "application/json",
    onTransferring: () => onProgress({ phase: "uploading", percent: 0 }),
    uploadTransport: iconsOnly ? "relay" : undefined,
    onProgress: (loaded, total, metrics) => onProgress({
      phase: "uploading", percent: total > 0 ? Math.round(loaded / total * 100) : 0, ...metrics,
    }),
    onConfirming: () => onProgress({ phase: "confirming", percent: 100 }),
  });
  signal.throwIfAborted();
  const job = await withVerifiedSession(token, session, () =>
    submitImportJob(root, { ossFileId: record.id, source, ...(iconsOnly ? { targetVersionPublicId: options.targetVersionPublicId } : options) }, token, signal), signal);
  onProgress({ phase: "importing", percent: 100 });
  return job;
}

export async function waitForModExportJob(siteId: string, jobId: string, token: string, onProgress: (job: ModExportJob) => void, signal?: AbortSignal) {
  const path = `/api/v1/mods/${encodeURIComponent(siteId)}/export-imports/${encodeURIComponent(jobId)}`;
  return waitForImportJob(path, token, onProgress, signal);
}

export async function waitForCatalogImportJob(siteId: string, jobId: string, token: string, onProgress: (job: ModExportJob) => void, signal?: AbortSignal) {
  const path = `/api/v1/mods/${encodeURIComponent(siteId)}/catalog-imports/${encodeURIComponent(jobId)}`;
  return waitForImportJob(path, token, onProgress, signal);
}

const importJobTerminalStatuses = new Set<ModExportJob["status"]>(["confirmation_required", "ready", "partial", "failed", "cancelled"]);

function waitForImportJob(path: string, token: string, onProgress: (job: ModExportJob) => void, signal?: AbortSignal) {
  return waitForPolledJob(
    (requestSignal) => apiRequest<ModExportJob>(path, { signal: requestSignal }, token),
    importJobTerminalStatuses,
    onProgress,
    signal,
  );
}

export function retryModExportJob(siteId: string, jobId: string, token: string) {
  return apiRequest<ModExportJob>(`/api/v1/mods/${encodeURIComponent(siteId)}/export-imports/${encodeURIComponent(jobId)}/retry`, {
    method: "POST",
  }, token);
}

export function confirmModExportMODIDMismatch(siteId: string, job: ModExportJob, token: string, rememberCombination?: boolean) {
  return submitImportJob(`/api/v1/mods/${encodeURIComponent(siteId)}/export-imports/${encodeURIComponent(job.id)}/confirm-modid`, {
    confirmModidMismatch: true, analysisHash: job.modidAnalysisHash, rememberCombination,
  }, token);
}

export function cancelCatalogImportJob(siteId: string, jobId: string, token: string) {
  return apiRequest<ModExportJob>(`/api/v1/mods/${encodeURIComponent(siteId)}/catalog-imports/${encodeURIComponent(jobId)}/cancel`, { method: "POST" }, token);
}
export function retryCatalogImportJob(siteId: string, jobId: string, token: string) {
  return apiRequest<ModExportJob>(`/api/v1/mods/${encodeURIComponent(siteId)}/catalog-imports/${encodeURIComponent(jobId)}/retry`, {
    method: "POST",
  }, token);
}

export function modExportAssetURL(revisionId: string, path: string, rendererProxy = false) {
  const proxy = rendererProxy ? "&proxy=renderer" : "";
  return `${API_BASE_URL}/api/v1/export-revisions/${encodeURIComponent(revisionId)}/assets/content?path=${encodeURIComponent(path)}${proxy}`;
}

export function minecraftLocale(locale: string) {
  const normalized = locale.replace("-", "_").toLowerCase();
  const aliases: Record<string, string> = {
    de: "de_de",
    en: "en_us",
    es: "es_es",
    fr: "fr_fr",
    ja: "ja_jp",
    ru: "ru_ru",
    zh: "zh_cn",
    zh_cn: "zh_cn",
    zh_tw: "zh_tw",
  };
  return aliases[normalized] ?? normalized;
}

export async function getModExportEntryDetail(
  revisionId: string, registry: string, publicId: string, objectId: string, locale: string,
  token: string, signal?: AbortSignal, paging: RecipeQuery = firstRecipeQuery,
) {
  const search = new URLSearchParams({ registry, objectId, locale, includeLayouts: "1" });
  if (publicId) search.set("publicId", publicId);
  let query = paging;
  // A maximum of five reductions reaches one recipe and one alternative.
  for (let attempt = 0; attempt <= 5; attempt++) {
    signal?.throwIfAborted();
    for (const [key, value] of Object.entries(query)) if (value !== undefined) search.set(key, String(value));
    try {
      const page = await apiRequest<Omit<ModExportEntryDetail, "recipeQuery">>(`/api/v1/export-revisions/${encodeURIComponent(revisionId)}/entry-detail?${search}`, { signal }, token);
      return resolveRecipeLayouts(page, query);
    } catch (error) {
      if (attempt === 5 || !(error instanceof ApiError) || error.status !== 422 || !["RECIPE_EXPANSION_LIMIT", "PAGE_TOO_LARGE"].includes(error.code)) throw error;
      // Preserve the recipe set while expanding alternatives. A later recipe
      // page also keeps its original limit so the cursor remains valid.
      const recipeLimit = query.alternativeOffset || query.recipesCursor || query.usesCursor ? query.recipeLimit : Math.ceil(query.recipeLimit / 2);
      const alternativeLimit = Math.ceil(query.alternativeLimit / 2);
      if (query.alternativeLimit === alternativeLimit && query.recipeLimit === recipeLimit) throw error;
      query = { ...query, recipeLimit, alternativeLimit };
    }
  }
  throw new Error("Recipe expansion budget exhausted");
}
