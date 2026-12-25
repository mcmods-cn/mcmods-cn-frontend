import { IconButton } from "./ui/icon-button";
import { useI18n } from "../_lib/i18n-provider";
import { SectionStatus } from "./section-status";
import type { useHistoryPage } from "./use-history-page";

export function FavoritePages({ pages, busy }: { pages: ReturnType<typeof useHistoryPage>; busy?: boolean }) {
  const { t } = useI18n();
  return <>
    <SectionStatus loading={pages.loading} error={pages.message} retry={pages.retry} />
    {pages.hasPagination && <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <IconButton icon="left" label={t("common.previous")} disabled={busy || !pages.canGoBack} onClick={pages.previous} />
      <span className="text-xs font-bold">{t("favorites.page", { page: pages.pageNumber })}</span>
      <IconButton icon="right" label={t("common.next")} disabled={busy || !pages.canGoNext} onClick={pages.next} />
    </div>}
  </>;
}
