import { hasPermission, useAuthSnapshot } from "../_lib/auth";
import Link from "next/link";
import { useI18n } from "../_lib/i18n-provider";

export function ProjectReviewNotice() {
  const { user } = useAuthSnapshot();
  const { t } = useI18n();
  if (!user || hasPermission(user, "project.no-review")) return null;
  return <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--muted)]">{t("projectSubmission.moderation")}</p>;
}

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
