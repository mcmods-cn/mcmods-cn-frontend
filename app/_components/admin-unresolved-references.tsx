"use client";

import { IconButton } from "./ui/icon-button";
import { AdminPanelHeading } from "./admin-navigation";
import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";

type UnresolvedReference = {
  id: string;
  sourceType: string;
  sourceId: string;
  fieldPath: string;
  referenceType: string;
  rawIdentifier: string;
  status: "pending" | "resolved" | "ignored";
  resolvedType?: string;
  resolvedId?: string;
  sourceLabel?: string;
  sourcePublicId?: string;
  createdAt: string;
  resolvedAt?: string;
};

type UnresolvedReferencePage = {
  items: UnresolvedReference[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};

const routableUnresolvedSourceTypes = new Set([
  "mod_relationship",
  "community_post_project",
  "community_post_resource",
  "modpack_mod",
  "minecraft_server_mod",
  "simple_project_parent",
]);

function unresolvedReferenceTypeLabel(referenceType: string, translate: (key: string) => string) {
  const key = `admin.unresolved.types.${referenceType}`;
  const label = translate(key);
  return label === key ? referenceType : label;
}

export function AdminUnresolvedReferences({ token }: { token: string }) {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("pending");
  const [cursor, setCursor] = useState("");
  const requestedHistory = useRef<string[]>([]);
  const [committedCursor, setCommittedCursor] = useState("");
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [result, setResult] = useState<UnresolvedReferencePage>({ items: [], limit: 50, hasMore: false, nextCursor: "" });
  const [referenceTypes, setReferenceTypes] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
	const [referenceTypesError, setReferenceTypesError] = useState("");
	const [referenceTypesAttempt, setReferenceTypesAttempt] = useState(0);
	const [referenceTypesLoading, setReferenceTypesLoading] = useState(false);
	const [requestVersion, setRequestVersion] = useState(0);
  const pageSize = 50;

  function resetPagination() {
    setCursor("");
    requestedHistory.current = [];
    setCursorHistory([]); setCommittedCursor(""); setResult({ items: [], limit: 50, hasMore: false, nextCursor: "" });
    setLoading(true);
		setRequestVersion((current) => current + 1);
  }

  useEffect(() => {
		const controller = new AbortController();
		queueMicrotask(() => { if (!controller.signal.aborted) setReferenceTypesLoading(true); });
		apiRequest<{ items: string[] }>("/api/v1/admin/unresolved-reference-types", { signal: controller.signal }, token)
			.then((value) => { if (!controller.signal.aborted) { setReferenceTypes(value.items); setReferenceTypesError(""); } })
			.catch((reason: unknown) => {
				if (controller.signal.aborted) return;
				if (reason instanceof DOMException && reason.name === "AbortError") return;
				setReferenceTypesError(reason instanceof Error ? reason.message : String(reason));
			}).finally(() => { if (!controller.signal.aborted) setReferenceTypesLoading(false); });
		return () => controller.abort();
	}, [referenceTypesAttempt, token]);

  useEffect(() => {
    const controller = new AbortController();
		let active = true;
    const parameters = new URLSearchParams({
      status,
      limit: String(pageSize),
    });
    if (submittedQuery) parameters.set("q", submittedQuery);
    if (type) parameters.set("type", type);
		if (cursor) parameters.set("cursor", cursor);
    apiRequest<UnresolvedReferencePage>(`/api/v1/admin/unresolved-references?${parameters}`, { signal: controller.signal }, token)
      .then((value) => {
				if (!active) return;
        setCommittedCursor(cursor); setCursorHistory(requestedHistory.current);
        setResult(value);
        setError("");
      })
      .catch((reason: unknown) => {
				if (!active) return;
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => { if (active) setLoading(false); });
		return () => { active = false; controller.abort(); };
	}, [cursor, requestVersion, status, submittedQuery, token, type]);

  function search(event: FormEvent) {
    event.preventDefault();
		resetPagination();
    setSubmittedQuery(query.trim());
  }
	function previousPage() {
		const history = cursorHistory.slice();
		const previousCursor = history.pop() || "";
		requestedHistory.current = history;
    setRequestVersion(current => current + 1);
		setCursor(previousCursor);
		setLoading(true);
	}
	function nextPage() {
		if (!result.nextCursor) return;
		requestedHistory.current = [...cursorHistory, committedCursor];
    setRequestVersion(current => current + 1);
		setCursor(result.nextCursor);
		setLoading(true);
	}

  return <section className="surface overflow-hidden rounded-lg border border-[var(--line)]">
    <header className="border-b border-[var(--line)] p-5">
      <AdminPanelHeading className="text-xl font-semibold">{t("admin.unresolved.title")}</AdminPanelHeading>
      <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{t("admin.unresolved.description")}</p>
      <form className="mt-4 grid grid-cols-1 items-end gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_190px_170px_auto]" onSubmit={search}>
        <label>{t("common.search")}<input name="q" autoComplete="off" className="field" maxLength={64} minLength={2} type="search" value={query} placeholder={t("admin.unresolved.search") + "…"} onChange={(event) => setQuery(event.target.value)} /></label>
				<label>{t("adminUI.type")}<select name="type" className="field" value={type} onChange={(event) => { resetPagination(); setType(event.target.value); }}>
          <option value="">{t("admin.unresolved.allTypes")}</option>
          {referenceTypes.map((item) => <option key={item} value={item}>{unresolvedReferenceTypeLabel(item, t)}</option>)}
        </select></label>
				<label>{t("admin.status")}<select name="status" className="field" value={status} onChange={(event) => { resetPagination(); setStatus(event.target.value); }}>
          {["pending", "resolved", "ignored", "all"].map((item) => <option key={item} value={item}>{t(`admin.unresolved.statuses.${item}`)}</option>)}
        </select></label>
        <button className="button-primary focus-ring" type="submit">{t("common.search")}</button>
      </form>
    </header>

    {error ? <p className="m-5 rounded-lg border border-[var(--red)] p-3 text-sm font-bold text-[var(--red)]" role="alert">{error}</p> : null}
    {error && <IconButton icon="refresh" label={t("common.retry")} disabled={loading} onClick={() => { setLoading(true); setRequestVersion(current => current + 1); }} />}
    {referenceTypesError ? <div className="m-5"><p className="rounded-lg border border-[var(--red)] p-3 text-sm font-bold text-[var(--red)]" role="alert">{referenceTypesError}</p><IconButton icon="refresh" label={t("common.retry")} disabled={referenceTypesLoading} onClick={() => setReferenceTypesAttempt((current) => current + 1)} /></div> : null}
    {loading ? <p className="grid min-h-52 place-items-center text-sm font-bold text-[var(--muted)]">{t("common.loading")}</p> : null}
    {!loading && !result.items.length ? <p className="grid min-h-52 place-items-center text-sm text-[var(--muted)]">{t("admin.unresolved.empty")}</p> : null}
    {!loading && result.items.length ? <div className="focus-scroll min-w-0 overflow-x-auto">
      <table className="min-w-full text-left text-sm">
        <thead className="bg-[var(--panel-subtle)] text-xs uppercase text-[var(--muted)]">
          <tr>
            <th className="px-4 py-3">{t("admin.unresolved.identifier")}</th>
            <th className="px-4 py-3">{t("admin.unresolved.type")}</th>
            <th className="px-4 py-3">{t("admin.unresolved.source")}</th>
            <th className="px-4 py-3">{t("admin.unresolved.status")}</th>
            <th className="px-4 py-3">{t("admin.unresolved.created")}</th>
          </tr>
        </thead>
        <tbody>
          {result.items.map((item) => <tr className="border-t border-[var(--line)]" key={item.id}>
            <td className="px-4 py-3"><div className="flex items-center gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded bg-[var(--panel-subtle)] text-lg font-black">?</span><code className="break-all font-bold">{item.rawIdentifier}</code></div></td>
            <td className="px-4 py-3"><span className="rounded bg-[var(--panel-subtle)] px-2 py-1 text-xs font-bold">{unresolvedReferenceTypeLabel(item.referenceType, t)}</span></td>
            <td className="px-4 py-3">
              {item.sourcePublicId && routableUnresolvedSourceTypes.has(item.sourceType)
                ? <Link className="focus-ring font-bold text-[var(--accent)] hover:underline" href={`/${encodeURIComponent(item.sourcePublicId)}`}>{item.sourceLabel || item.sourceType}</Link>
                : <strong className="block">{item.sourceLabel || item.sourceType}</strong>}
              <code className="mt-1 block max-w-sm break-all text-xs text-[var(--muted)]">{item.sourceType}{item.sourcePublicId ? ` · ${item.sourcePublicId}` : ""} · {item.fieldPath}</code>
            </td>
            <td className="px-4 py-3"><span className={`font-bold ${item.status === "pending" ? "text-[var(--warning)]" : item.status === "resolved" ? "text-[var(--accent)]" : "text-[var(--muted)]"}`}>{t(`admin.unresolved.statuses.${item.status}`)}</span></td>
            <td className="whitespace-nowrap px-4 py-3 text-[var(--muted)]">{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))}</td>
          </tr>)}
        </tbody>
      </table>
    </div> : null}

    <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] p-4">
			<span className="text-sm font-bold text-[var(--muted)]">#{cursorHistory.length + 1} · {result.items.length}</span>
      <div className="flex gap-2">
				<button className="button-secondary focus-ring" disabled={loading || cursorHistory.length === 0} type="button" onClick={previousPage}>{t("common.previous")}</button>
				<button className="button-secondary focus-ring" disabled={loading || !result.hasMore || !result.nextCursor} type="button" onClick={nextPage}>{t("common.next")}</button>
      </div>
    </footer>
  </section>;
}
