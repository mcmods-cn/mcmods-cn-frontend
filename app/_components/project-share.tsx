"use client";

import { IconButton } from "./ui/icon-button";
import { useState } from "react";
import { useI18n } from "../_lib/i18n-provider";

export function ProjectShare({ title, href, label }: { title: string; href: string; label: string }) {
  const { t } = useI18n();
  const [result, setResult] = useState("");
  const [manual, setManual] = useState("");
  async function share() {
    const url = new URL(href, window.location.origin).href;
    setResult("");
    setManual("");
    const nativeShare = typeof navigator.share === "function";
    try {
      if (nativeShare) {
        await navigator.share({ title, url });
        setResult(t("interaction.shared"));
      } else {
        await navigator.clipboard.writeText(url);
        setResult(t("largeProjects.catalog.linkCopied"));
      }
    } catch (error) {
      if (nativeShare && error instanceof DOMException && error.name === "AbortError") setResult(t("interaction.shareCancelled"));
      else {
        setManual(url);
        setResult(t("interaction.shareManual"));
      }
    }
  }
  return <>
    <IconButton icon="share" label={label} tooltip={`${label} · ${title}`} onClick={share} />
    <p className="basis-full text-sm empty:hidden" role="status">{result}</p>
    {manual && <input className="field" type="url" name="shareUrl" spellCheck={false} aria-label={result}
      value={manual} readOnly onFocus={event => event.target.select()} onClick={event => event.currentTarget.select()} />}
  </>;
}
