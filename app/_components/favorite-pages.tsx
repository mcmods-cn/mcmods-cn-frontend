import { useI18n } from "../_lib/i18n-provider";
import { SectionStatus } from "./section-status";
import type { useHistoryPage } from "./use-history-page";

export function FavoritePages({ pages, busy }: { pages: ReturnType<typeof useHistoryPage>; busy?: boolean }) {
  const { t } = useI18n();
  return <>
    <SectionStatus loading={pages.loading} error={pages.message} retry={pages.retry} />
    {pages.hasPagination && <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <button className="button-secondary focus-ring" disabled={busy || !pages.canGoBack} type="button" onClick={pages.previous}>{t("common.previous")}</button>
      <span className="text-xs font-bold">{t("favorites.page", { page: pages.pageNumber })}</span>
      <button className="button-secondary focus-ring" disabled={busy || !pages.canGoNext} type="button" onClick={pages.next}>{t("common.next")}</button>
    </div>}
  </>;
}
