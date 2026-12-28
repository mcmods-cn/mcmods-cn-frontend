import { collectWindows, type CollectionWindow } from "./collection-pages.mts";
import { readCollection } from "./collection-api";
import { API_BASE_URL, backendFetch, isBearerAccessToken } from "./api";

export type ContentMetricActor = {
  id: string;
  name: string;
  avatarUrl?: string;
  occurredAt: string;
  count?: number;
  url: string;
};

type ContentMetricDeveloper = {
  id: string;
  kind: "author" | "team";
  name: string;
  avatarUrl?: string;
  role?: string;
  url: string;
};

type ContentMetricEditor = {
  id: string;
  name: string;
  avatarUrl?: string;
  role: "developer" | "editor";
  url: string;
};

export type ContentMetricReference = {
  id: string;
  kind: "tutorial" | "issue" | "news" | "discussion";
  title: string;
  url: string;
  publishedAt: string;
};

export type ContentMetrics = {
  id: string;
  type: string;
  createdAt: string;
  lastEditedAt?: string;
  editCount: number;
  directViews: number;
  childViews: number;
  totalViews: number;
  heatScore?: number;
  editorPage?: CollectionWindow;
  developerPage?: CollectionWindow;
  recentEditors: ContentMetricActor[];
  editors: ContentMetricEditor[];
  developers: ContentMetricDeveloper[];
  tutorials: ContentMetricReference[];
  issues: ContentMetricReference[];
  news: ContentMetricReference[];
  discussions: ContentMetricReference[];
  statisticsAsOf: string;
  referenceHasMore?:Record<ContentMetricReference["kind"],boolean>;
  includesChildren: boolean;
};

export async function getContentMetrics(publicId: string, locale: string, token?: string, signal?: AbortSignal) {
  const path = "/api/v1/content-metrics/" + encodeURIComponent(publicId) + "?locale=" + encodeURIComponent(locale);
  const limits = ["editorLimit", "developerLimit"];
  const first = await readCollection<ContentMetrics>(path, limits, { signal }, token, 25);
  const more = (field: string) => (offset: number, limit: number) => readCollection<ContentMetrics>(
    path + "&" + field + "Offset=" + offset + "&" + field + "Limit=" + limit, limits, { signal }, token, 25);
  const [editors, developers] = await Promise.all([
    collectWindows(first, p => p.editors ?? [], p => p.editorPage, more("editor"), signal),
    collectWindows(first, p => p.developers ?? [], p => p.developerPage, more("developer"), signal),
  ]);
  return { ...first, editors, developers };
}

export async function recordContentMetricView(publicId: string, pageKey: string, token?: string) {
  const headers = new Headers();
  if (isBearerAccessToken(token)) headers.set("Authorization", `Bearer ${token}`);
  const response = await backendFetch(`${API_BASE_URL}/api/v1/content-metrics/${encodeURIComponent(publicId)}/view?pageKey=${encodeURIComponent(pageKey)}`, {
    method: "POST", signal:AbortSignal.timeout(4000),
    credentials: "include",
    headers,
  });
  if (!response.ok) throw new Error("failed to record content view");
}
