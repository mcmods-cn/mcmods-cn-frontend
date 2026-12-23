import Link from "next/link";
import { useI18n } from "../_lib/i18n-provider";

export function ModCreateAccess() {
  const { t } = useI18n();
  return (
    <section className="grid gap-4 p-5" role="status">
      <p>{t("editorFlow.createDenied")}</p>
      <div className="flex flex-wrap gap-2">
        <Link className="button-secondary focus-ring" href="/user?section=overview">
          {t("editorFlow.myProjects")}
        </Link>
        <Link className="button-secondary focus-ring" href="/user?section=drafts">
          {t("interaction.backDrafts")}
        </Link>
      </div>
    </section>
  );
}
