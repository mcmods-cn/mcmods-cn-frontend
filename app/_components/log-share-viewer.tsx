"use client";

import { ApiError, readFailure, type ReadFailure } from "../_lib/api-error.mts";
import { ReadError } from "./read-failure";
import { IconButton } from "./ui/icon-button";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useAuthSnapshot } from "../_lib/auth";
import { useI18n } from "../_lib/i18n-provider";
import { loadPublicLogShare, loadPublicLogShareEntry, logShareDownloadURL, type LogShare, type LogShareChunk } from "../_lib/log-share-api";

export function LogShareViewer({ code }: { code: string }) {
  const { generation, ready, user, error } = useAuthSnapshot();
  if (!ready && !error) return <LogShareLoading />;
  // Optional authentication may report a revoked cookie on every guest read.
  // Only a signed-in snapshot needs a distinct key for each session generation.
  const viewerKey = JSON.stringify([code, user?.id, user ? generation : null]);
  return <LogShareViewerSession key={viewerKey} code={code} />;
}

function LogShareLoading() {
  const { t } = useI18n();
  return <main className="grid min-h-[60vh] place-items-center p-8 font-bold text-[var(--muted)]" ><h1 role="status">{t("logShare.loading")}</h1></main>;
}

function LogShareViewerSession({ code }: { code: string }) {
  const { locale, t } = useI18n();
  const [share, setShare] = useState<LogShare>();
  const [entryIndex, setEntryIndex] = useState(0);
  const [chunk, setChunk] = useState<LogShareChunk>();
  const [chunkCursor, setChunkCursor] = useState("");
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [chunkBusy, setChunkBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [wrap, setWrap] = useState(false);
  const [copy, setCopy] = useState<{ chunk: LogShareChunk; status: "copying" | "copied" | "error" }>();
  const copyStatus = copy?.chunk === chunk ? copy?.status : undefined;
  const [error, setError] = useState<ReadFailure>();
  const [attempt, setAttempt] = useState(0);
  const [chunkAttempt, setChunkAttempt] = useState(0);
  const [chunkError, setChunkError] = useState<ReadFailure>();
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setShare(undefined);
      setError(undefined);
    });
    loadPublicLogShare(code, controller.signal).then((value) => {
      if (controller.signal.aborted) return;
      setShare(value);
      setEntryIndex(value.entries[0]?.index ?? 0);
      setChunkCursor("");
      setCursorHistory([]);
    }).catch((reason: unknown) => { if (!controller.signal.aborted && !isAbortError(reason)) setError(readFailure(reason)); });
    return () => controller.abort();
  }, [attempt, code]);
  useEffect(() => {
    if (!share?.entries.some((entry) => entry.index === entryIndex)) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setChunk(undefined);
      setChunkBusy(true);
      setChunkError(undefined);
    });
    loadPublicLogShareEntry(code, entryIndex, { cursor: chunkCursor, signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setChunk(value); })
      .catch((reason: unknown) => { if (!controller.signal.aborted && !isAbortError(reason)) {
        if (reason instanceof ApiError && reason.code === "LOG_SHARE_CHANGED" && chunkCursor) {
          setChunk(undefined);
          setCursorHistory([]);
          setShare(undefined);
          setChunkCursor("");
          setAttempt(n => n + 1);
        } else setChunkError(readFailure(reason));
      } })
      .finally(() => { if (!controller.signal.aborted) setChunkBusy(false); });
    return () => controller.abort();
  }, [chunkAttempt, chunkCursor, code, entryIndex, share?.entries]);
  const entry = share?.entries.find((item) => item.index === entryIndex);
  const rendered = useMemo(() => {
    const loadedText = chunk?.text ?? "";
    if (!query.trim()) return loadedText;
    const normalizedQuery = query.trim().toLowerCase();
    return loadedText.split("\n").filter((line) => line.toLowerCase().includes(normalizedQuery)).join("\n");
  }, [chunk?.text, query]);
  async function copyChunk() {
    if (!chunk || copyStatus === "copying") return;
    const request = { chunk, status: "copying" as const };
    setCopy(request);
    try {
      await navigator.clipboard.writeText(chunk.text);
      setCopy(current => current === request ? { chunk, status: "copied" } : current);
    } catch { setCopy(current => current === request ? { chunk, status: "error" } : current); }
  }
  if (error) {
    const missing = error.cause instanceof ApiError && [404, 410].includes(error.cause.status);
    return <main className="mx-auto min-h-[60vh] max-w-xl p-8">
      <h1>{t(missing ? "logShare.missing" : "logShare.loadFailed")}</h1>
      {missing ? <Link className="target-link" href="/">{t("common.home")}</Link> : <ReadError error={error} retry={() => setAttempt(n => n + 1)} />}
    </main>;
  }
  if (!share) return <LogShareLoading />;
  return <main className="min-h-screen bg-[var(--background)] px-3 py-6 text-[var(--foreground)]"><div className="mx-auto max-w-[1500px]">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-bold text-[var(--accent)]">{t("logShare.title")}</p><h1 className="mt-1 break-all text-3xl font-black">{share.title || share.originalName || t("logShare.fallbackTitle")}</h1><p className="mt-2 text-sm text-[var(--muted)]">{t("logShare.dates", { created: formatDate(share.createdAt, locale), expires: formatDate(share.expiresAt, locale), version: share.redactionVersion })}</p></div><div className="flex flex-wrap gap-2"><Link className="button-secondary" href="/tools/logs">{t("logShare.create")}</Link>{share.downloadable ? <a className="button-primary" href={logShareDownloadURL(code)}>{t("logShare.download")}</a> : null}</div></div>
    <p className="mt-4 rounded-lg border border-[var(--line)] bg-[var(--panel-subtle)] p-3 text-sm">{t("logShare.privacyHint")}</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]"><input aria-label={t("logShare.search")} type="search" name="query" autoComplete="off" spellCheck={false} className="field" placeholder={t("logShare.search")} value={query} onChange={(event) => setQuery(event.target.value)} /><label className="flex items-center gap-2 rounded-lg border border-[var(--line)] px-3 text-sm font-bold"><input checked={wrap} type="checkbox" onChange={(event) => setWrap(event.target.checked)} />{t("logShare.wrap")}</label></div>
    {share.entries.length > 1 ? <div className="focus-scroll mt-4 flex max-w-full gap-2 overflow-x-auto">{share.entries.map((item) => <button className={item.index === entryIndex ? "button-primary shrink-0" : "button-secondary shrink-0"} key={item.index} type="button" aria-pressed={item.index === entryIndex} onClick={() => { if (item.index === entryIndex) return; setEntryIndex(item.index); setChunk(undefined); setChunkCursor(""); setCursorHistory([]); }}>{item.name}</button>)}</div> : null}
    {chunk && query.trim() && <p role="status">{t("interaction.matches", { count: rendered ? rendered.split("\n").length : 0 })}</p>}
    {copyStatus === "copied" ? <p role="status">{t("logShare.chunkCopied")}</p> : null}
    {copyStatus === "error" ? <p role="alert" className="mt-3 text-sm font-bold text-[var(--red)]">{t("common.copyFailed")}</p> : null}
    <section className="surface mt-4 min-w-0 [overflow-wrap:anywhere]"><header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-2 text-xs tabular-nums"><span>{t("logShare.chunkInfo", { name: entry?.name ?? "", lines: entry?.lineCount ?? 0, size: formatBytes(entry?.byteSize ?? 0), offset: chunk?.characterOffset.toLocaleString(locale) ?? "—" })}</span><IconButton icon="copy" label={t("logShare.copy")} disabled={!chunk?.text} busy={copyStatus === "copying"} onClick={() => void copyChunk()} /></header>{chunkError ? <ReadError error={chunkError} retry={() => setChunkAttempt(n => n + 1)} /> : <pre className={`max-h-[75vh] overflow-auto p-4 font-mono text-xs leading-5 ${wrap ? "whitespace-pre-wrap break-words" : "whitespace-pre"}`}>{chunkBusy ? t("logShare.chunkLoading") : rendered}</pre>}</section>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-[var(--muted)]">{t("logShare.boundedHint")}</p><div className="flex gap-2"><IconButton icon="left" label={t("logShare.previous")} disabled={chunkBusy || !cursorHistory.length} type="button" onClick={() => { setChunkCursor(cursorHistory.at(-1) || ""); setCursorHistory((history) => history.slice(0, -1)); }} /><IconButton icon="right" label={t("logShare.next") + (query.trim() && chunk?.hasMore ? " · " + t("interaction.continueSearch") : "")} disabled={chunkBusy || !chunk?.hasMore || !chunk.nextCursor} type="button" onClick={() => { if (!chunk?.nextCursor) return; setCursorHistory((history) => [...history, chunkCursor]); setChunkCursor(chunk.nextCursor); }} /></div></div>
  </div></main>;
}

function formatDate(value: string, locale: string) { return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
function formatBytes(value: number) { return value < 1024 ? `${value} B` : value < 1048576 ? `${(value / 1024).toFixed(1)} KiB` : `${(value / 1048576).toFixed(1)} MiB`; }
function isAbortError(value: unknown) { return value instanceof DOMException && value.name === "AbortError"; }
