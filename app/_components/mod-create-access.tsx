import Link from "next/link";
import { useI18n } from "../_lib/i18n-provider";

export function ModCreateAccess({ permission = "project.create" }: { permission?: string }) {
  const { t } = useI18n();
  return (
    <section className="grid gap-4 p-5" role="status">
      <p>{permission === "project.create" ? t("editorFlow.createDenied") : t("editorFlow.needsGrant", { permission })}</p>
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
