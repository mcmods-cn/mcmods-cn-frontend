"use client";

import { useAdminDirty } from "./admin-navigation";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { runSeedCrawler } from "../_lib/verified-intent";
import { ApiError, apiRequest } from "../_lib/api";
import { useI18n } from "../_lib/i18n-provider";
import {
  Empty,
  Notice,
  PanelHeader,
  RecordTable,
  Toggle,
  errorMessage,
} from "./admin-governance-shared";

type SeedConfig = {
  revision: number;
  targetLocales: string[];
  enabled: boolean;
  projectTypes: string[];
  batchSize: number;
  dailyLimit: number;
  minimumDownloads: number;
  intervalSeconds: number;
  maxConcurrency: number;
  aiDailyTokenBudget: number;
  autoSubmitReview: boolean;

};
type SeedCrawlerPage<T> = {
  summaryFields?: string[];
  labels?: Record<string, string>;
  items: T[];
  limit: number;
  hasMore: boolean;
  nextCursor: string;
};
type SeedCrawlerRunSummary = Record<string, unknown> & { id: string };
type SeedCrawlerCandidateSummary = Record<string, unknown> & {
  externalProjectId: string;
  status: string;
  firstSeenRunId: string;
  lastSeenRunId: string;
};
type SeedCrawlerCandidateDetail = SeedCrawlerCandidateSummary & {
  payload?: Record<string, unknown>;
};

const numericSeedFields = [
  { key: "batchSize", min: 1, max: 50 },
  { key: "dailyLimit", min: 1, max: 1000 },
  { key: "minimumDownloads", min: 0, max: undefined },
  { key: "intervalSeconds", min: 60, max: undefined },
  { key: "maxConcurrency", min: 1, max: 16 },
  { key: "aiDailyTokenBudget", min: 0, max: undefined },
] as const;

const emptySeedCrawlerPage = <T,>(): SeedCrawlerPage<T> => ({
  items: [],
  limit: 30,
  hasMore: false,
  nextCursor: "",
});

export function SeedCrawlerAdminPanel({ token, canWrite, canRun }: { token: string; canWrite: boolean; canRun: boolean }) {
  const { t } = useI18n();
  const [saved, setSaved] = useState<SeedConfig>();
  const needsConfig = useEffectEvent(() => !saved);
  const [server, setServer] = useState<SeedConfig>();
  const [receipt, setReceipt] = useState("");
  const generation = useRef<AbortController | null>(null);
  const [config, setConfig] = useState<SeedConfig>();
  useAdminDirty(JSON.stringify(config) !== JSON.stringify(saved));
  const [runs, setRuns] =
    useState<SeedCrawlerPage<SeedCrawlerRunSummary>>(emptySeedCrawlerPage);
  const [candidates, setCandidates] =
    useState<SeedCrawlerPage<SeedCrawlerCandidateSummary>>(
      emptySeedCrawlerPage,
    );
  const [candidateDetail, setCandidateDetail] =
    useState<SeedCrawlerCandidateDetail>();
  const [loadingMoreRuns, setLoadingMoreRuns] = useState(false);
  const [loadingMoreCandidates, setLoadingMoreCandidates] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const mutationInFlight = useRef(false);
  const detailRequest = useRef<AbortController | null>(null);
  const load = useCallback(async (includeConfig = true) => {
    generation.current?.abort(); detailRequest.current?.abort();
    const controller = new AbortController();
    generation.current = controller;
    const { signal } = controller;
    setLoadingMoreRuns(false); setLoadingMoreCandidates(false);
    try {
      const [cfg, runData, candidateData] = await Promise.all([
        includeConfig && apiRequest<{ config: SeedConfig }>(
          "/api/v1/admin/seed-crawler",
          { signal },
          token,
        ),
        apiRequest<SeedCrawlerPage<SeedCrawlerRunSummary>>(
          "/api/v1/admin/seed-crawler/runs",
          { signal },
          token,
        ),
        apiRequest<SeedCrawlerPage<SeedCrawlerCandidateSummary>>(
          "/api/v1/admin/seed-crawler/candidates",
          { signal },
          token,
        ),
      ]);
      if (signal.aborted) return;
      if (cfg) { setSaved(cfg.config); setConfig(cfg.config); }
      setRuns(runData);
      setCandidates(candidateData);
      detailRequest.current?.abort();
      setCandidateDetail(undefined);
      setMessage("");
    } catch (error) {
      if (!signal.aborted) setMessage(errorMessage(error));
    }
  }, [token]);
  useEffect(() => {
    const timer = setTimeout(() => void load(needsConfig()), 0);
    return () => { clearTimeout(timer); generation.current?.abort(); detailRequest.current?.abort(); };
  }, [load]);
  async function save(thenRun = false) {
    if (!canWrite || !config || !config.projectTypes.length || mutationInFlight.current || server) return;
    mutationInFlight.current = true;
    setBusy(true);
    try {
      const result = await apiRequest<{ config: SeedConfig }>(
        "/api/v1/admin/seed-crawler",
        { method: "PUT", body: JSON.stringify(config) },
        token,
      );
      setConfig(result.config); setSaved(result.config);
      setMessage(t("admin.governance.saved"));
      if (thenRun && canRun) await enqueue(false);
    } catch (error) {
      if (error instanceof ApiError && error.code === "SEED_CONFIG_CONFLICT") setServer((error.details as { config: SeedConfig }).config);
      setMessage(errorMessage(error));
    } finally {
      mutationInFlight.current = false;
      setBusy(false);
    }
  }
  async function enqueue(dryRun: boolean) {
    const result = await runSeedCrawler(token, { dryRun });
    setReceipt(result.id + " · v" + result.configRevision + " · " + result.status);
    await load(false);
  }
  async function run(dryRun: boolean) {
    if (!canRun || mutationInFlight.current) return;
    mutationInFlight.current = true;
    setBusy(true);
    try {
      await enqueue(dryRun);
    } catch (error) {
      if (error instanceof ApiError && error.code === "SEED_CONFIG_CONFLICT") setServer((error.details as { config: SeedConfig }).config);
      setMessage(errorMessage(error));
    } finally {
      mutationInFlight.current = false;
      setBusy(false);
    }
  }
  async function loadMoreSeedRuns() {
    if (!runs.hasMore || !runs.nextCursor || loadingMoreRuns) return;
    const signal = generation.current?.signal;
    setLoadingMoreRuns(true);
    try {
      const page = await apiRequest<SeedCrawlerPage<SeedCrawlerRunSummary>>(
        `/api/v1/admin/seed-crawler/runs?limit=${runs.limit}&cursor=${encodeURIComponent(runs.nextCursor)}`,
        { signal },
        token,
      );
      setRuns((current) => signal?.aborted || current.nextCursor !== runs.nextCursor ? current :
        appendSeedCrawlerPage(current, page, (item) => item.id),
      );
    } catch (error) {
      if (!signal?.aborted) setMessage(errorMessage(error));
    } finally {
      if (!signal?.aborted) setLoadingMoreRuns(false);
    }
  }
  async function loadMoreSeedCandidates() {
    if (!candidates.hasMore || !candidates.nextCursor || loadingMoreCandidates)
      return;
    const signal = generation.current?.signal;
    setLoadingMoreCandidates(true);
    try {
      const page = await apiRequest<
        SeedCrawlerPage<SeedCrawlerCandidateSummary>
      >(
        `/api/v1/admin/seed-crawler/candidates?limit=${candidates.limit}&cursor=${encodeURIComponent(candidates.nextCursor)}`,
        { signal },
        token,
      );
      setCandidates((current) => signal?.aborted || current.nextCursor !== candidates.nextCursor ? current :
        appendSeedCrawlerPage(current, page, (item) => item.externalProjectId),
      );
    } catch (error) {
      if (!signal?.aborted) setMessage(errorMessage(error));
    } finally {
      if (!signal?.aborted) setLoadingMoreCandidates(false);
    }
  }
  async function selectSeedCandidate(item: Record<string, unknown>) {
    const externalProjectId = String(item.externalProjectId || "");
    if (!externalProjectId) return;
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setCandidateDetail(undefined);
    try {
      const detail = await apiRequest<SeedCrawlerCandidateDetail>(
        `/api/v1/admin/seed-crawler/candidates/${encodeURIComponent(externalProjectId)}`,
        { signal: controller.signal },
        token,
      );
      if (!controller.signal.aborted) setCandidateDetail(detail);
    } catch (error) {
      if (!controller.signal.aborted) setMessage(errorMessage(error));
    }
  }
  if (!config) return <Empty text={message || t("common.loading")} />;
  return (
    <section>
      <PanelHeader
        title={t("admin.automation.seedCrawler")}
        description={t("admin.automation.seedCrawlerDescription")}
      />
      {message ? <Notice text={message} /> : null}
      {receipt && <p role="status" className="wrap-anywhere">{receipt}</p>}
      {server && <div role="alert">
        <pre className="max-h-48 overflow-auto">{JSON.stringify(server, null, 2)}</pre>
        <button className="button-secondary" onClick={() => { setSaved(server); setConfig(server); setServer(undefined); }}>{t("admin.ai.discardEdits")}</button>
        <button className="button-secondary" onClick={() => {
          const changes = Object.entries(config).filter(([k, value]) => k !== "revision" && JSON.stringify(value) !== JSON.stringify(saved?.[k as keyof SeedConfig]));
          setSaved(server); setConfig({ ...server, ...Object.fromEntries(changes) }); setServer(undefined);
        }}>{t("admin.ai.applyEdits")}</button>
      </div>}
      <form onSubmit={event => { event.preventDefault(); void save((event.nativeEvent as SubmitEvent).submitter?.id === "seed-save-run"); }}>
        <fieldset className="mt-5 grid min-w-0 gap-4 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5 sm:grid-cols-2 lg:grid-cols-4" disabled={!canWrite || busy}>
          <Toggle
            label={t("common.enabled")}
            checked={config.enabled}
            onChange={(value) => setConfig({ ...config, enabled: value })}
          />
          <Toggle
            label={t("admin.automation.autoSubmit")}
            checked={config.autoSubmitReview}
            onChange={(value) =>
              setConfig({ ...config, autoSubmitReview: value })
            }
          />
          {numericSeedFields.map(({ key, min, max }) => (
            <label className="grid gap-1 text-sm font-bold" key={key}>
              {t(`admin.automation.${key}`)}
              <input
                className="field"
                min={min}
                max={max}
                required
                type="number"
                value={Number.isNaN(config[key]) ? "" : config[key]}
                onChange={(event) => setConfig({ ...config, [key]: event.currentTarget.valueAsNumber })}
              />
            </label>
          ))}
          <fieldset className="grid gap-2 text-sm font-bold sm:col-span-2 lg:col-span-4">
            <legend>{t("admin.automation.projectTypes")}</legend>
            <span className="flex flex-wrap gap-3">
              {["mod", "plugin", "shader_pack", "resource_pack"].map((type) => (
                <label className="flex gap-2" key={type}>
                  <input
                    checked={config.projectTypes.includes(type)}
                    type="checkbox"
                    onChange={(event) =>
                      setConfig({
                        ...config,
                        projectTypes: event.target.checked
                          ? [...config.projectTypes, type]
                          : config.projectTypes.filter((value) => value !== type),
                      })
                    }
                  />
                  {type}
                </label>
              ))}
            </span>
          </fieldset>
          {canWrite ? (
            <button
              className="button-primary focus-ring justify-self-start"
              disabled={!config.projectTypes.length || !!server} type="submit"
            >
              {t("common.save")}
            </button>
          ) : null}
          {canWrite && canRun && (
            <button className="button-secondary" id="seed-save-run" disabled={!config.projectTypes.length || !!server} type="submit">
              {t("admin.community.saveRun")}
            </button>
          )}
        </fieldset>
      </form>
      <p className="mt-3">{t("admin.community.runSaved")} · v{saved?.revision} {JSON.stringify(config) !== JSON.stringify(saved) && " · " + t("admin.ai.localDraft")}</p>
      {canRun ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            className="button-secondary focus-ring"
            disabled={busy}
            type="button"
            onClick={() => void run(true)}
          >
            {t("admin.automation.dryRun")}
          </button>
          <button
            className="button-secondary focus-ring"
            disabled={busy}
            type="button"
            onClick={() => void run(false)}
          >
            {t("admin.automation.run")}
          </button>
        </div>
      ) : null}
      <RecordTable title={t("admin.automation.runs")} items={runs.items} fields={runs.summaryFields} labels={runs.labels} />
      {runs.hasMore ? (
        <button
          className="button-secondary focus-ring mt-3"
          disabled={busy || loadingMoreRuns}
          type="button"
          onClick={() => void loadMoreSeedRuns()}
        >
          {loadingMoreRuns
            ? t("common.loading")
            : t("admin.automation.loadMore")}
        </button>
      ) : null}
      <RecordTable
        title={t("admin.automation.candidates")}
        fields={candidates.summaryFields} labels={candidates.labels}
        items={candidates.items.map(item => item.status === "draft_unavailable"
          ? { ...item, status: t("admin.automation.draftUnavailable") }
          : item)}
        onSelect={(item) => void selectSeedCandidate(item)}
        selectLabel={t("admin.automation.details")}
      />
      {candidates.hasMore ? (
        <button
          className="button-secondary focus-ring mt-3"
          disabled={busy || loadingMoreCandidates}
          type="button"
          onClick={() => void loadMoreSeedCandidates()}
        >
          {loadingMoreCandidates
            ? t("common.loading")
            : t("admin.automation.loadMore")}
        </button>
      ) : null}
      {candidateDetail ? (
        <section className="mt-6 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-5">
          <h3 className="text-lg font-black">
            {t("admin.automation.candidateDetails")} ·{" "}
            {candidateDetail.externalProjectId}
          </h3>
          {candidateDetail.status === "draft_unavailable" ? (
            <p className="mt-3 text-sm">{t("admin.automation.draftUnavailableHelp")}</p>
          ) : null}
          <pre className="mt-3 max-h-[32rem] overflow-auto rounded-lg bg-[var(--panel-subtle)] p-3 text-xs">
            {JSON.stringify(candidateDetail, null, 2)}
          </pre>
        </section>
      ) : null}
    </section>
  );
}

export function ProjectAutomationAdminPanel({ token }: { token: string }) {
  const { t } = useI18n();
  const [data, setData] = useState<{
    runs: Array<Record<string, unknown>>;
    settings: Array<Record<string, unknown>>;
  }>({ runs: [], settings: [] });
  const [message, setMessage] = useState("");
  const current = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setLoading(true); setMessage("");
    try {
      const next = await apiRequest<typeof data>("/api/v1/admin/project-auto-updates", { signal }, token);
      if (!signal.aborted) { setData(next); setMessage(""); }
    } catch (error) {
      if (!signal.aborted) setMessage(errorMessage(error));
    } finally { if (!signal.aborted) setLoading(false); }
  }, [token]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => { clearTimeout(timer); current.current?.abort(); };
  }, [load]);
  return (
    <section>
      <PanelHeader
        title={t("admin.automation.projectUpdates")}
        description={t("admin.automation.projectUpdatesDescription")}
      />
      {message ? <Notice text={message} /> : null}
      <button
        className="button-secondary focus-ring mt-4"
        type="button"
        disabled={loading} onClick={() => void load()}
      >
        {t("common.refresh")}
      </button>
      <RecordTable
        title={t("admin.automation.settings")}
        items={data.settings}
      />
      <RecordTable title={t("admin.automation.runs")} items={data.runs} />
    </section>
  );
}

function appendSeedCrawlerPage<T>(
  current: SeedCrawlerPage<T>,
  next: SeedCrawlerPage<T>,
  key: (item: T) => string,
): SeedCrawlerPage<T> {
  const existing = new Set(current.items.map(key));
  return {
    ...next,
    items: [
      ...current.items,
      ...next.items.filter((item) => !existing.has(key(item))),
    ],
  };
}
