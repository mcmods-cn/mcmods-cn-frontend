"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { API_BASE_URL, apiRequest } from "../../_lib/api";
import { useI18n } from "../../_lib/i18n-provider";

type PreviewProps = { token: string; fileId?: string; source?: string; alt: string; className?: string };
export function FilePreview(props: PreviewProps) {
  return <Preview key={JSON.stringify([props.fileId, props.source, props.token])} {...props} />;
}
function Preview({ token, fileId, source, alt, className }: PreviewProps) {
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [url, setUrl] = useState(source?.startsWith("/") ? API_BASE_URL + source : source);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (url || !fileId || failed || !token) return;
    const controller = new AbortController();
    apiRequest<{ url: string }>(
      "/api/v1/users/me/files/presign",
      {
        method: "POST",
        body: JSON.stringify({ fileId }),
        signal: controller.signal,
      },
      token,
    )
      .then((result) => {
        if (!controller.signal.aborted) {
          if (result.url) setUrl(result.url);
          else setFailed(true);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [attempt, failed, fileId, token, url]);
  function refresh() {
    setFailed(false);
    setUrl(undefined);
    setAttempt((v) => v + 1);
  }
  if (failed || (!url && !fileId))
    return (
      <div className="break-words text-xs" role="status">
        {t("interaction.galleryError")}{" "}
        {fileId && (
          <button type="button" className="focus-ring underline" onClick={refresh}>
            {t("common.retry")}
          </button>
        )}
      </div>
    );
  if (!url) return <span role="status">{t("common.loading")}</span>;
  return (
    <Image
      unoptimized
      src={url}
      alt={alt}
      className={className}
      width={360}
      height={360}
      onError={() => {
        if (fileId && attempt === 0) refresh();
        else setFailed(true);
      }}
    />
  );
}
