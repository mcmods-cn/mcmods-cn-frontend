"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest,ApiError } from "../_lib/api";
import { useAuthSnapshot } from "../_lib/auth";
import type { BackendModRecord } from "../_lib/mod-api";
import { useI18n } from "../_lib/i18n-provider";
import { ModContentWorkspace } from "./mod-content-workspace";
import { LoginRequiredState, PageFeedback } from "./page-feedback";

type ManagerProps = { siteId: string; importSource: "" | "icon" | "exporter" | "iconrenderer" | "letmeseesee" | "irr"; versionId?: string; createNew?: boolean };

export function ModContentManager(props: ManagerProps) {
  const { token, user } = useAuthSnapshot();
  return <ModContentManagerSession key={`${user?.id || "guest"}:${token}:${props.siteId}:${props.versionId || ""}:${props.createNew || false}:${props.importSource}`} {...props} />;
}

function ModContentManagerSession({ siteId, importSource, versionId, createNew }: ManagerProps) {
  const { t } = useI18n();
  const { ready, token, user } = useAuthSnapshot();
  const [mod, setMod] = useState<BackendModRecord>();
  const [attempt,setAttempt]=useState(0);
  const [denied,setDenied]=useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ready || !token) return;
    const controller=new AbortController();
    apiRequest<BackendModRecord>(`/api/v1/mods/${encodeURIComponent(siteId)}/editor`, {signal:controller.signal}, token)
      .then((value) => { if (!controller.signal.aborted) setMod(value); })
      .catch((reason) => { if (controller.signal.aborted) return; setDenied(reason instanceof ApiError && (reason.status===401 || reason.status===403)); setError(reason instanceof Error ? reason.message : String(reason)); });
    return ()=>controller.abort();
  }, [attempt, ready, siteId, token]);

  if (!ready) return <PageFeedback title={t("common.loading")} />;
  if (!token || !user) return <LoginRequiredState nextPath={`/mods/${siteId}/data/edit`} description={t("modContent.managerLoginRequired")} />;
  if (error) return <PageFeedback title={denied?t("modContent.managerDenied"):error} tone="danger" action={<div className="flex flex-wrap gap-2">{!denied && <button type="button" className="button-primary focus-ring" onClick={()=>{setError("");setAttempt(i=>i+1);}}>{t("common.retry")}</button>}<Link className="button-secondary focus-ring" href={`/mods/${encodeURIComponent(siteId)}`}>{t("modContent.managerBack", { name: siteId })}</Link></div>} />;
  if (!mod) return <PageFeedback title={t("common.loading")} />;

  return <main className="min-h-screen bg-[var(--background)] px-4 py-7 text-[var(--foreground)] lg:px-6">
    <div className="mx-auto max-w-[1500px]">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-[var(--line)] pb-5">
        <div className="min-w-0">
          <Link className="focus-ring break-words text-sm font-bold text-[var(--accent)] hover:underline" href={`/mods/${encodeURIComponent(siteId)}`}>← {t("modContent.managerBack", { name: mod.primaryName || siteId })}</Link>
          <h1 className="mt-2 text-3xl font-black">{t("modContent.managerTitle")}</h1>
        </div>
        <Link className="button-secondary focus-ring" href={`/mods/${encodeURIComponent(siteId)}/edit`}>{t("mods.detail.edit")}</Link>
      </header>
      <ModContentWorkspace initialMod={mod} createNew={createNew} initialImportSource={importSource} initialVersionId={versionId} siteId={siteId} subjectId={user.id} token={token} />
    </div>
  </main>;
}
