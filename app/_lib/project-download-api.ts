import { uploadBoundFile, type OSSFileRecord, type OSSUploadMetrics } from "./oss-upload";
import type { captureAuthenticatedSession } from "./auth";

export type ProjectFileSource = "internal" | "modrinth" | "curseforge";
export type ProjectReleaseChannel = "release" | "beta" | "alpha";

export type ProjectFile = {
  id: string;
  source: ProjectFileSource;
  displayName: string;
  fileName: string;
  versionName: string;
  releaseChannel: ProjectReleaseChannel;
  gameVersions: string[];
  loaders: string[];
  publishedAt: string;
  sizeBytes: number;
  downloadCount: number;
  downloadCountSource: string;
  sha1?: string;
  sha256?: string;
  sha512?: string;
  scanStatus?: string;
  downloadPath: string;
  changelog?: string;
};

export type ProjectFilesResponse = {
  items: ProjectFile[];
  source: ProjectFileSource;
  limit: number;
  hasMore: boolean;
  nextCursor: string;
  versions: string[];
  loaders: string[];
  providers: Record<ProjectFileSource, boolean>;
  warnings: Record<string, string>;
  canUpload: boolean;
  uploadPermission: string;
};

export type CreateProjectFileInput = {
  ossFileId: string;
  changelog: string;
  displayName: string;
  versionName: string;
  releaseChannel: ProjectReleaseChannel;
  gameVersions: string[];
  loaders: string[];
};

export type FileProject = {
  projectType: string;
  projectId: string;
  slug: string;
  reviewStatus: string;
  uploadPermission: string;
};

export type ManagedFile = ProjectFile & {
  status: "processing" | "active" | "rejected" | "deleted";
  mirrored?: boolean;
  retainUntil?: string;
  releasedAt?: string;
  canRestore?: boolean;
};

export type ManagedPage<T> = { items: T[]; hasMore: boolean; nextCursor?: string };
export type ManagedFiles = ManagedPage<ManagedFile> & {
  canUpload?: boolean;
  versions?: string[];
  loaders?: string[];
};

export type ReleaseMetadata = Omit<CreateProjectFileInput, "ossFileId">;

export function fileManagerHref(projectId?: string) {
  return projectId ? "/manage/files?project=" + encodeURIComponent(projectId) : "/manage/files";
}

export type ProjectDownloadTicket = {
  url: string;
  filename: string;
  expiresAt?: string;
};

export function projectFilesPath(projectType: string, projectId: string) {
  return `/api/v1/projects/${encodeURIComponent(projectType)}/${encodeURIComponent(projectId)}/files`;
}

export async function uploadProjectFileToOSS(
  file: File,
  token: string,
  projectType: string,
  projectId: string,
  session: ReturnType<typeof captureAuthenticatedSession>,
  signal: AbortSignal,
  onRegistered: (record: OSSFileRecord) => void,
  onProgress?: (loaded: number, total: number, metrics: OSSUploadMetrics) => void,
) {
  const basePath = projectFilesPath(projectType, projectId);
  const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? "";
  const fallbackContentType = extension === ".jar"
    ? "application/java-archive"
    : extension === ".mrpack" || extension === ".zip"
      ? "application/zip"
      : "application/octet-stream";
  return uploadBoundFile(file, token, {
    root: `${basePath}/uploads`, session, signal, onRegistered, onProgress,
    contentType: fallbackContentType, category: "project/download", source: "project_download",
    fields: { projectUniqueId: projectId, projectType },
  });
}
