import { useI18n } from "../_lib/i18n-provider";

export function SectionStatus({ loading, error, retry }: { loading: boolean; error?: unknown; retry: () => void }) {
  const { t } = useI18n();
  if (loading) return <p role="status" className="py-2 text-sm">{t("common.loading")}</p>;
  if (!error) return null;
  return <div role="alert" className="flex flex-wrap items-center gap-2 py-2 text-sm [overflow-wrap:anywhere]">
    <span>{error instanceof Error ? error.message : typeof error === "string" ? error : t("common.loadFailed")}</span>
    <button className="button-secondary focus-ring" type="button" onClick={retry}>{t("common.retry")}</button>
  </div>;
}
