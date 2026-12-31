import { apiRequest } from "./api";
import { normalizeBlackroomStatus, type BlackroomStatus } from "./blackroom-status";
import { documentPath, siteDocument, type SiteDocumentCode } from "./site-document.mts";

export type SiteChangelog = {
  id: string;
  changeDate: string;
  locale: string;
  title: string;
  bodyMarkdown: string;
};

export type SiteChangelogPage<T = SiteChangelog> = {
  items: T[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

export type BlackroomRecord = {
  id: string;
  userId: string;
  username: string;
  avatarUrl: string;
  reasonCode: string;
  customReason: string;
  status: BlackroomStatus;
  startsAt: string;
  endsAt?: string;
  revokedAt?: string;
  publicRecordMarkdown?: string;
};

export type BlackroomPage = {
  items: BlackroomRecord[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

type BlackroomWireRecord = Omit<BlackroomRecord, "status"> & { status: unknown };
type BlackroomWirePage = Omit<BlackroomPage, "items"> & { items: BlackroomWireRecord[] };

function normalizeBlackroomRecord(record: BlackroomWireRecord): BlackroomRecord {
  return { ...record, status: normalizeBlackroomStatus(record.status) };
}

export async function loadSiteDocument(code: SiteDocumentCode, locale: string, signal: AbortSignal) {
  const data = await apiRequest<Record<string, unknown>>(documentPath(code, locale), {
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  const page = siteDocument(code, data);
  if (!page) throw new Error("Invalid site document");
  return page;
}

export function loadSiteChangelogs(locale: string, cursor = "", signal?: AbortSignal) {
  const pageCursor = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  return apiRequest<SiteChangelogPage<Omit<SiteChangelog, "bodyMarkdown"> & { summary: string; revision: number }>>(
    `/api/v1/site-affairs/changelogs?locale=${encodeURIComponent(locale)}&limit=30${pageCursor}`,
    { cache: "no-store", signal },
  );
}

export function loadSiteChangelog(id: string, locale: string, signal?: AbortSignal) {
  return apiRequest<SiteChangelog>(`/api/v1/site-affairs/changelogs/${encodeURIComponent(id)}?locale=${encodeURIComponent(locale)}`, { cache: "no-store", signal });
}

export function loadBlackroom(cursor = "", signal?: AbortSignal) {
  const pageCursor = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  return apiRequest<BlackroomWirePage>(
    `/api/v1/site-affairs/blackroom?limit=30${pageCursor}`,
    { cache: "no-store", signal },
  ).then((page) => ({ ...page, items: page.items.map(normalizeBlackroomRecord) }));
}

export function loadBlackroomRecord(id: string, signal?: AbortSignal) {
  return apiRequest<BlackroomWireRecord>(`/api/v1/site-affairs/blackroom/${encodeURIComponent(id)}`, { cache: "no-store", signal })
    .then(normalizeBlackroomRecord);
}
