"use client";

import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { loginReturnHref } from "../_lib/navigation";
import { useI18n } from "../_lib/i18n-provider";

type PageFeedbackProps = {
  title: string;
  description?: string;
  action?: ReactNode;
  progress?: number;
  compact?: boolean;
  tone?: "default" | "danger";
};

export function PageFeedback({ title, description, action, progress, compact = false, tone = "default" }: PageFeedbackProps) {
  const Wrapper = compact ? "div" : "main";
  const Heading = compact ? "h2" : "h1";
  return (
    <Wrapper className={`grid place-items-center bg-[var(--background)] px-4 text-[var(--foreground)] ${compact ? "min-h-64 py-8" : "min-h-[65vh] py-12"}`}>
      <section className={`surface w-full max-w-lg rounded-xl border p-6 text-center ${tone === "danger" ? "border-[var(--red)]" : "border-[var(--line)]"}`}>
        <Heading aria-live="polite" className={`font-bold ${tone === "danger" ? "text-[var(--red)]" : ""}`}>{title}</Heading>
        {description ? <p className="mt-3 text-sm leading-6 text-[var(--muted)]">{description}</p> : null}
        {progress !== undefined && <progress className="mt-5 h-2 w-full accent-[var(--accent)]" aria-label={title} max={100}
          value={Number.isFinite(progress) ? Math.min(100, Math.max(0, progress)) : undefined} />}
        {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
      </section>
    </Wrapper>
  );
}

export function LoginRequiredState({ nextPath, description, compact = false }: { nextPath: string; description?: string; compact?: boolean }) {
  const { t } = useI18n();
  return (
    <PageFeedback
      compact={compact}
      title={t("site.loginRequiredTitle")}
      description={description || t("site.loginRequiredDescription")}
      action={<LoginReturnLink className="button-primary focus-ring inline-flex" nextPath={nextPath} />}
    />
  );
}

export function LoginReturnLink({ className, nextPath }: { className: string; nextPath: string }) {
  const { t } = useI18n();
  return <Suspense fallback={<Link className={className} href={loginReturnHref(nextPath, null, "")}>{t("common.login")}</Link>}>
    <CurrentLoginLink className={className} nextPath={nextPath}>{t("common.login")}</CurrentLoginLink>
  </Suspense>;
}

function CurrentLoginLink({ className, nextPath, children }: { className: string; nextPath: string; children: ReactNode }) {
  const pathname = usePathname();
  const search = useSearchParams();
  return <Link className={className} href={loginReturnHref(nextPath, pathname, search.toString())}>{children}</Link>;
}

export function InvalidProjectImport({ manualPath }: { manualPath: string }) {
  const { t } = useI18n();
  return <PageFeedback tone="danger" title={t("projectSubmission.invalidImportQuery")} action={
    <Link className="button-primary focus-ring" href={manualPath}>{t("mods.submission.methods.manual.title")}</Link>
  } />;
}

export function InvalidPageQuery({ cleanHref, projectHref }: { cleanHref?: string; projectHref?: string }) {
  const { t } = useI18n();
  return <PageFeedback tone="danger" title={t(cleanHref ? "apiErrors.HTTP_400" : "changelog.invalidTarget")}
    action={<nav className="flex flex-wrap gap-3">
      {cleanHref && <Link className="button-secondary focus-ring" href={cleanHref}>{t("common.clear")}</Link>}
      {projectHref ? <Link className="button-primary focus-ring" href={projectHref}>{t("common.viewProject")}</Link>
        : ["mods", "modpacks", "plugins", "maps", "addons", "datapacks", "shaders", "resource-packs", "servers"].map(path =>
          <Link className="button-secondary focus-ring" key={path} href={"/" + path}>{t("nav." + (path === "resource-packs" ? "resourcePacks" : path))}</Link>)}
    </nav>} />;
}
