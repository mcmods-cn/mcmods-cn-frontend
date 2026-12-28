import { createContext, useContext, useEffect, useId, useState } from "react";
import { MarkdownRenderer } from "./markdown-renderer";
import { useNearViewport } from "./use-near-viewport";
import Link from "next/link";
import { ApiError, apiRequest } from "../_lib/api";
import { retainBlueprintAssetIndex, type BlueprintDetailRecord } from "../_lib/blueprint-api";
import { loadResolvedContent } from "../_lib/editor-api";
import { loadGlobalRecipe } from "../_lib/global-catalog-api";
import { useI18n } from "../_lib/i18n-provider";
import { minecraftLocale } from "../_lib/mod-export-api";
import { loadRecipe, loadRecipeTemplate } from "../_lib/recipe-editor-api";
import dynamic from "next/dynamic";
import { contentPath, resourcePath } from "../_lib/navigation";
import { CanonicalRecipeCard } from "./canonical-recipe-card";
import { GlobalRecipeCard } from "./global-recipe-card";

type Context = { actorKey: string; token: string; ready: boolean; referencePath: readonly string[]; slots: Set<string> };
export const ReferenceContext = createContext<Context | null>(null);

// A React commit can disconnect and reconnect every subscriber synchronously.
// Count the subscribers at the end of that commit before cancelling the read.
function coalesced<T>() {
  const requests = new Map<string, { task: Promise<T>; controller: AbortController; users: number }>();
  return (key: string, signal: AbortSignal, load: (signal: AbortSignal) => Promise<T>) => {
    let entry = requests.get(key);
    if (!entry) {
      const controller = new AbortController();
      const task = load(controller.signal).finally(() => {
        if (requests.get(key)?.controller === controller) requests.delete(key);
      });
      entry = { task, controller, users: 0 };
      requests.set(key, entry);
    }
    const current = entry;
    current.users++;
    signal.addEventListener("abort", () => {
      if (--current.users !== 0) return;
      queueMicrotask(() => {
        if (current.users || requests.get(key) !== current) return;
        requests.delete(key);
        current.controller.abort();
      });
    }, { once: true });
    return current.task;
  };
}
const BlueprintViewer = dynamic(() => import("./blueprint-viewer").then(module => module.BlueprintViewer), {
  loading: () => <div aria-hidden="true" className="ui-skeleton aspect-video" />,
});

const readIntro = coalesced<Awaited<ReturnType<typeof loadResolvedContent>>>();
const readBlueprint = coalesced<BlueprintDetailRecord>();
const readRecipe = coalesced<Awaited<ReturnType<typeof loadGlobalRecipe>>>();

export function MarkdownReference({ context, publicId, kind }: { context: Context; publicId: string; kind: string }) {
  const { t, locale } = useI18n();
  const { ref, near } = useNearViewport<HTMLDivElement>();
  const id = useId();
  const [active, setActive] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { slots, referencePath } = context;
  useEffect(() => {
    if (!near) return;
    const timer = window.setTimeout(() => {
      if (slots.size < 24 || attempt > 0) { slots.add(id); setActive(true); }
    }, 0);
    return () => { clearTimeout(timer); slots.delete(id); };
  }, [near, slots, id, attempt]);
  const label = t(`markdown.references.${kind}`);
  return <div ref={ref} className="min-w-0 max-w-full">
    {active ? <RetryContext.Provider key={locale + attempt} value={() => setAttempt(value => value + 1)}>
      {kind === "blueprint" ? <MarkdownBlueprintReference publicId={publicId} /> :
        kind === "intro" ? <MarkdownIntroReference publicId={publicId} referencePath={referencePath} /> :
          <MarkdownRecipeReference publicId={publicId} />}
    </RetryContext.Provider> : <button type="button" className="button-secondary focus-ring" onClick={() => setAttempt(value => value + 1)}>{label} · {publicId} {near && t("interaction.embedLimit")}</button>}
  </div>;
}
const RetryContext = createContext<() => void>(() => undefined);

function MarkdownBlueprintReference({ publicId }: { publicId: string }) {
  const { locale, t } = useI18n();
  const { token, actorKey } = useContext(ReferenceContext)!;
  const [record, setRecord] = useState<BlueprintDetailRecord>();
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ locale: minecraftLocale(locale) });
    readBlueprint(JSON.stringify([token, actorKey, locale, publicId]), controller.signal, signal => apiRequest<BlueprintDetailRecord>(
      `/api/v1/blueprints/${encodeURIComponent(publicId)}?${query}`,
      { cache: "no-store", signal },
      token || undefined,
    )).then((value) => {
      if (controller.signal.aborted) return;
      setRecord(previous => retainBlueprintAssetIndex(previous, value));
      setError("");
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted && !(reason instanceof DOMException && reason.name === "AbortError")) setError(markdownReferenceError(reason));
    });
    return () => controller.abort();
  }, [actorKey, locale, publicId, token]);

  if (error) return <MarkdownReferenceError kind={t("markdown.references.blueprint")} message={error} publicId={publicId} />;
  if (!record) return <MarkdownReferenceLoading label={t("markdown.references.blueprint")} />;
  if (!record.renderAvailable) return <MarkdownReferenceError kind={t("markdown.references.blueprint")} message={t("markdown.references.blueprintUnavailable")} publicId={publicId} />;
  return <div className="my-5 min-w-0"><BlueprintViewer compact detailHref={`/blueprints/${encodeURIComponent(publicId)}`} publicId={publicId} record={record} token={token} /></div>;
}

function MarkdownIntroReference({ publicId, referencePath }: { publicId: string; referencePath: readonly string[] }) {
  const { locale, t } = useI18n();
  const { token, actorKey } = useContext(ReferenceContext)!;
  const [content, setContent] = useState<Awaited<ReturnType<typeof loadResolvedContent>>>();
  const [error, setError] = useState("");
  const recursive = referencePath.includes(publicId) || referencePath.length >= 5;

  useEffect(() => {
    if (recursive) return;
    const controller = new AbortController();
    readIntro(JSON.stringify([token, actorKey, locale, publicId]), controller.signal, signal =>
      loadResolvedContent(publicId, locale, "en-US", token, signal)).then((value) => {
      if (controller.signal.aborted) return;
      setContent(value);
      setError("");
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted && !(reason instanceof DOMException && reason.name === "AbortError")) setError(markdownReferenceError(reason));
    });
    return () => controller.abort();
  }, [actorKey, locale, publicId, recursive, token]);

  if (recursive) return <MarkdownReferenceError kind={t("markdown.references.intro")} message={t("markdown.references.recursive")} publicId={publicId} />;
  if (error) return <MarkdownReferenceError kind={t("markdown.references.intro")} message={error} publicId={publicId} />;
  if (!content) return <MarkdownReferenceLoading label={t("markdown.references.intro")} />;
  const fallback = contentReferenceHref(content.entityType, publicId);
  const canonical = content.entityType === "resource" ? resourcePath(content.canonicalPath) : contentPath(content.canonicalPath);
  const href = canonical && (!fallback || canonical.split(/[/?]/)[1] === fallback.split(/[/?]/)[1] || content.entityType === "resource")
    ? canonical : fallback;
  const name = content.localization?.fields.name || publicId;
  const markdown = content.localization?.fields.contentMarkdown || "";
  return <section className="my-5 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--panel)]"><header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--panel-subtle)] px-4 py-3 text-sm"><strong>{t("markdown.references.source")}</strong>{href ? <Link className="target-link font-bold text-[var(--accent)] hover:underline" href={href}>{name} ↗</Link> : <span>{name}</span>}</header><div className="p-4"><MarkdownRenderer emptyText={t("markdown.references.noIntroduction")} markdown={markdown} referencePath={[...referencePath, publicId]} /></div></section>;
}

function MarkdownRecipeReference({ publicId }: { publicId: string }) {
  const { locale, t } = useI18n();
  const { token, actorKey } = useContext(ReferenceContext)!;
  const [recipe, setRecipe] = useState<Awaited<ReturnType<typeof loadGlobalRecipe>>>();
  const [canonicalRecipe, setCanonicalRecipe] = useState<Awaited<ReturnType<typeof loadRecipe>>>();
  const [canonicalTemplate, setCanonicalTemplate] = useState<Awaited<ReturnType<typeof loadRecipeTemplate>>>();
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    readRecipe(JSON.stringify([token, actorKey, locale, publicId]), controller.signal, signal =>
      loadGlobalRecipe(publicId, locale, token, signal)).then((value) => {
      if (controller.signal.aborted) return;
      setRecipe(value);
      setCanonicalRecipe(undefined);
      setCanonicalTemplate(undefined);
      setError("");
    }).catch(async (reason: unknown) => {
      if (controller.signal.aborted || (reason instanceof DOMException && reason.name === "AbortError")) return;
      if (!(reason instanceof ApiError && reason.status === 404)) {
        setError(markdownReferenceError(reason));
        return;
      }
      try {
        const fallback = await loadRecipe(publicId, token, controller.signal);
        if (!fallback?.templatePublicId) throw reason;
        const template = await loadRecipeTemplate(fallback.templatePublicId, token, controller.signal);
        if (!template) throw reason;
        setRecipe(undefined);
        setCanonicalRecipe(fallback);
        setCanonicalTemplate(template);
        setError("");
      } catch (fallbackReason) {
        if (!(fallbackReason instanceof DOMException && fallbackReason.name === "AbortError")) setError(markdownReferenceError(fallbackReason));
      }
    });
    return () => controller.abort();
  }, [actorKey, locale, publicId, token]);

  if (error) return <MarkdownReferenceError kind={t("markdown.references.recipe")} message={error} publicId={publicId} />;
  if (canonicalRecipe && canonicalTemplate) return <div className="my-5 min-w-0"><CanonicalRecipeCard recipe={canonicalRecipe} template={canonicalTemplate} /></div>;
  if (!recipe) return <MarkdownReferenceLoading label={t("markdown.references.recipe")} />;
  return <div className="my-5 min-w-0"><GlobalRecipeCard recipe={recipe} /></div>;
}

function MarkdownReferenceLoading({ label }: { label: string }) {
  const { t } = useI18n();
  return <div className="my-5 rounded-lg border border-dashed border-[var(--line)] p-5 text-sm font-bold text-[var(--muted)]">{t("markdown.references.loading", { kind: label })}</div>;
}

function MarkdownReferenceError({ kind, message, publicId }: { kind: string; message: string; publicId: string }) {
  const retry = useContext(RetryContext);
  const { t } = useI18n();
  return <div className="my-5 rounded-lg border border-[var(--red)] bg-[color-mix(in_srgb,var(--red)_6%,transparent)] p-4 text-sm text-[var(--red)]"><strong>{kind}</strong><code className="ml-2">{publicId}</code><p className="mt-2">{message}</p><button className="button-secondary focus-ring" type="button" onClick={retry}>{t("common.retry")}</button></div>;
}

function contentReferenceHref(entityType: string, publicId: string) {
  switch (entityType) {
    case "mod": return `/mods/${encodeURIComponent(publicId)}`;
    case "blueprint": return `/blueprints/${encodeURIComponent(publicId)}`;
    case "skin": return `/skins/${encodeURIComponent(publicId)}`;
    case "tag": return `/mods-tag?publicId=${encodeURIComponent(publicId)}`;
    case "recipe_type": return `/recipe-types?publicId=${encodeURIComponent(publicId)}`;
    case "resource": return `/admin/global-resources?publicId=${encodeURIComponent(publicId)}`;
    default: return "";
  }
}

function markdownReferenceError(reason: unknown) {
  return reason instanceof Error ? reason.message : String(reason);
}

