"use client";

import { IconButton } from "./ui/icon-button";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { BlueprintBlock, StructureRendererLoadResult } from "@/lib/mcmods-exporter/renderer";
import { IndexedHttpAssetSource } from "@/lib/mcmods-exporter/renderer";
import { useAuthSnapshot } from "../_lib/auth";
import { API_BASE_URL, apiRequest, backendFetch, isBearerAccessToken } from "../_lib/api";
import type { BlueprintDetailRecord, BlueprintMaterial } from "../_lib/blueprint-api";
import { useI18n } from "../_lib/i18n-provider";
import { modExportAssetURL } from "../_lib/mod-export-api";

const StructureCanvas = dynamic(
  () => import("@/components/mcmods-exporter/StructureCanvas").then((module) => module.StructureCanvas),
  { ssr: false },
);

export function BlueprintViewer({
  publicId,
  record,
  token = "",
  compact = false,
  detailHref,
  onRenderedCover,
}: {
  publicId: string;
  record: BlueprintDetailRecord;
  token?: string;
  compact?: boolean;
  detailHref?: string;
  onRenderedCover?: (cover: Blob, signal: AbortSignal) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const { generation } = useAuthSnapshot();
  const viewerRef = useRef<HTMLDivElement>(null);
  const [topLayer, setTopLayer] = useState(Math.max(0, record.size[1] - 1));
  const [activeLayer, setActiveLayer] = useState<number | null>(null);
  const [showBelow, setShowBelow] = useState(true);
  const [showAbove, setShowAbove] = useState(true);
  const [cullFaces, setCullFaces] = useState(true);
  const [renderStats, setRenderStats] = useState<StructureRendererLoadResult | null>(null);
  const [firstPerson, setFirstPerson] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [screenError, setScreenError] = useState("");
  const [fullscreen, setFullscreen] = useState(false);
  const [selectedBlock, setSelectedBlock] = useState<BlueprintBlock | null>(null);

  useEffect(() => {
    const update = () => {
      const enabled = document.fullscreenElement === viewerRef.current;
      setFullscreen(enabled);
      if (!enabled) setFirstPerson(false);
    };
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);

  const assets = useMemo(() => {
    const index = new Map<string, string>();
    const source = new IndexedHttpAssetSource([], path => modExportAssetURL(index.get(path) || "", path, true),
      (input, init) => {
        const headers = new Headers(init?.headers);
        if (isBearerAccessToken(token)) headers.set("Authorization", `Bearer ${token}`);
        return backendFetch(input, { ...init, headers });
      });
    async function prepare(signal?: AbortSignal) {
      for (const revision of record.assetRevisions ?? []) {
        const add = (paths: string[]) => {
          for (const path of paths) if (!index.has(path)) index.set(path, revision.id);
          source.index(paths);
        };
        if (revision.paths.length) { add(revision.paths); continue; }
        let cursor = "";
        const seen = new Set<string>();
        do {
          const params = new URLSearchParams({ pathsOnly: "1", limit: "200" });
          if (cursor) params.set("cursor", cursor);
          const page = await apiRequest<{ items: string[]; hasMore: boolean; nextCursor: string }>(
            `/api/v1/export-revisions/${encodeURIComponent(revision.id)}/assets?${params}`, { signal }, token);
          add(page.items);
          cursor = page.nextCursor;
          if (!page.hasMore) break;
          if (!cursor || seen.has(cursor)) throw new Error("Invalid asset cursor");
          seen.add(cursor);
        } while (cursor);
      }
    }
    return { source, prepare, generation };
  }, [record.assetRevisions, token, generation]);
  const structureSource = useMemo(() => ({
    key: `${publicId}:${record.updatedAt}`,
    name: `${publicId}.json`,
    load: async (signal?: AbortSignal) => {
      await assets.prepare(signal);
      const headers = isBearerAccessToken(token) ? { Authorization: `Bearer ${token}` } : undefined;
      const response = await backendFetch(`${API_BASE_URL}/api/v1/blueprints/${encodeURIComponent(publicId)}/render`, {
        credentials: "include",
        headers,
        signal,
      });
      if (!response.ok) throw new Error(await readResponseError(response));
      return new Uint8Array(await response.arrayBuffer());
    },
  }), [publicId, record.updatedAt, token, assets]);
  const selectedMaterial = useMemo(
    () => selectedBlock ? record.materials.find((item) => item.blockId === selectedBlock.state.id) : undefined,
    [record.materials, selectedBlock],
  );
  const layerMin = activeLayer ?? 0;
  const layerMax = activeLayer ?? topLayer;
  const culledPercent = renderStats?.cullableFaceInstances
    ? Math.round(renderStats.culledFaceInstances / renderStats.cullableFaceInstances * 100)
    : 0;

  async function toggleFullscreen() {
    setScreenError("");
    if (expanded) { setExpanded(false); return; }
    try {
      if (fullscreen) await document.exitFullscreen();
      else {
        if (!viewerRef.current?.requestFullscreen || !document.fullscreenEnabled) throw new Error("Fullscreen unavailable");
        await viewerRef.current.requestFullscreen();
      }
    } catch {
      if (!fullscreen) {
        setExpanded(true);
        viewerRef.current?.scrollIntoView({ block: "start" });
      }
      setScreenError(t(fullscreen ? "interaction.exitError" : "interaction.screenError"));
    }
  }

  if (!record.renderAvailable) return null;
  return (
    <section ref={viewerRef} className="relative overflow-hidden rounded-lg bg-[#0d1310] text-white">
      <StructureCanvas
        assetSource={assets.source}
        className={fullscreen ? "h-screen w-full" : expanded ? "h-[92dvh] w-full" : compact ? "h-[min(62vh,36rem)] min-h-80 w-full" : "h-[72vh] min-h-[560px] w-full"}
        cullInvisibleFaces={cullFaces}
        firstPerson={firstPerson}
        layerMax={layerMax}
        layerMin={layerMin}
        outsideLayerMode={activeLayer === null ? "visible" : "transparent"}
        showContextAbove={showAbove}
        showContextBelow={showBelow}
        source={structureSource}
        onLoaded={(result: StructureRendererLoadResult) => {
          setTopLayer(Math.max(0, result.blueprint.size[1] - 1));
          setRenderStats(result);
        }}
        onRenderedCover={onRenderedCover}
        onSelectBlock={setSelectedBlock}
      />
      <div className="absolute left-3 top-3 z-20 flex max-w-[calc(100%-1.5rem)] sm:max-w-[calc(100%-12rem)] flex-wrap items-center gap-2 sm:left-4 sm:top-4">
        <IconButton className="bg-[var(--panel)]" icon={expanded || fullscreen ? "collapse" : "expand"}
          label={t(expanded || fullscreen ? "blueprints.exitFullscreen" : "blueprints.fullscreen")}
          pressed={expanded || fullscreen} onClick={() => void toggleFullscreen()} />
        {fullscreen ? <ViewerButton active={firstPerson} onClick={() => setFirstPerson((value) => !value)}>{t("blueprints.firstPerson")}</ViewerButton> : null}
        <ViewerButton active={cullFaces} onClick={() => setCullFaces((value) => !value)}>{t("blueprints.faceCulling")}</ViewerButton>
        {detailHref ? <Link className="focus-ring rounded-md bg-[var(--accent)] px-3 py-2 text-sm font-black text-[var(--on-accent)]" href={detailHref}>{t("markdown.references.openBlueprint")}</Link> : null}
        {renderStats?.cullableFaceInstances ? <span className="hidden rounded-md bg-black/65 px-3 py-2 text-xs font-bold text-white backdrop-blur lg:inline">{t("blueprints.faceCullingStats", { culled: renderStats.culledFaceInstances.toLocaleString(), total: renderStats.cullableFaceInstances.toLocaleString(), percent: culledPercent })}</span> : null}
        {screenError ? <p className="rounded bg-black/80 p-2 text-sm" role="status">{screenError}</p> : null}
      </div>
      {firstPerson ? <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center"><span className="text-xl text-white/80">+</span><span className="absolute bottom-5 rounded bg-black/60 px-3 py-2 text-xs">WASD · Space · Ctrl · Shift</span></div> : null}
      <div className="absolute inset-x-3 bottom-3 z-20 flex flex-col gap-2 sm:contents">
        {selectedBlock ? <BlockPopover block={selectedBlock} material={selectedMaterial} detailsURL={blueprintMaterialDetailsURL(selectedMaterial)} onClose={() => setSelectedBlock(null)} /> : null}
        <LayerControl activeLayer={activeLayer} topLayer={topLayer} showAbove={showAbove} showBelow={showBelow} onLayerChange={setActiveLayer} onShowAbove={setShowAbove} onShowBelow={setShowBelow} />
      </div>
    </section>
  );
}

function BlockPopover({ block, material, detailsURL, onClose }: { block: BlueprintBlock; material?: BlueprintMaterial; detailsURL: string; onClose: () => void }) {
  const { t } = useI18n();
  return <aside className="max-h-[28dvh] overflow-y-auto sm:absolute sm:bottom-4 sm:left-4 sm:max-h-[65%] z-20 sm:max-w-sm rounded-xl border border-[var(--line)] bg-[var(--floating)] p-4 text-[var(--foreground)] shadow-[var(--shadow-floating)] sm:right-auto sm:w-96"><div className="flex items-start justify-between gap-3"><div className="flex min-w-0 items-center gap-3">{material?.iconPath && material.sourceRevisionId ? <Image unoptimized alt="" className="h-12 w-12 shrink-0 object-contain [image-rendering:pixelated]" height={48} width={48} src={modExportAssetURL(material.sourceRevisionId, material.iconPath)} /> : null}<div className="min-w-0"><p className="text-xs font-bold text-[var(--accent)]">{t("blueprints.selectedBlock")}</p><h2 className="mt-1 truncate text-lg font-bold">{material?.name || block.state.id}</h2></div></div><IconButton icon="close" label={t("common.close")} onClick={onClose} /></div><code className="mt-3 block break-all text-xs leading-5 text-[var(--muted)]">{stateLabel(block.state.id, block.state.properties || {})}</code><p className="mt-2 text-xs text-[var(--muted)]">X {block.position[0]} · Y {block.position[1]} · Z {block.position[2]}</p>{detailsURL ? <Link className="button-primary focus-ring mt-4 inline-flex" href={detailsURL} target="_blank" rel="noopener noreferrer">{t("mods.card.details")}</Link> : null}</aside>;
}

function ViewerButton({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  return <button aria-pressed={active} className="button-secondary" type="button" onClick={onClick}>{children}</button>;
}

function LayerControl({ activeLayer, topLayer, showAbove, showBelow, onLayerChange, onShowAbove, onShowBelow }: {
  activeLayer: number | null;
  topLayer: number;
  showAbove: boolean;
  showBelow: boolean;
  onLayerChange: (layer: number | null) => void;
  onShowAbove: (visible: boolean) => void;
  onShowBelow: (visible: boolean) => void;
}) {
  const { t } = useI18n();
  return <div className="surface z-20 p-2 text-[var(--foreground)] sm:absolute sm:right-4 sm:top-4 sm:w-44">
    <div className="flex flex-wrap items-center justify-center gap-1">
      <IconButton icon="up" label={t("browse.layerUp")} disabled={activeLayer === topLayer}
        onClick={() => onLayerChange(Math.min(topLayer, (activeLayer ?? -1) + 1))} />
      <output className="px-1 text-center text-sm font-semibold tabular-nums">
        {activeLayer === null ? t("blueprints.allLayers") : `${t("blueprints.layer")} ${activeLayer}`}
      </output>
      <IconButton icon="down" label={t("browse.layerDown")} disabled={activeLayer === 0}
        onClick={() => onLayerChange(Math.max(0, (activeLayer ?? topLayer + 1) - 1))} />
      <IconButton icon="reset" label={t("blueprints.allLayers")} disabled={activeLayer === null} onClick={() => onLayerChange(null)} />
    </div>
    {activeLayer !== null && <div className="mt-1 flex flex-wrap justify-center gap-x-3 text-xs sm:grid">
      <label className="flex min-h-[var(--target)] items-center gap-2"><input type="checkbox" checked={showAbove} onChange={event => onShowAbove(event.target.checked)} />{t("blueprints.showUpperContext")}</label>
      <label className="flex min-h-[var(--target)] items-center gap-2"><input type="checkbox" checked={showBelow} onChange={event => onShowBelow(event.target.checked)} />{t("blueprints.showLowerContext")}</label>
    </div>}
  </div>;
}

export function blueprintMaterialDetailsURL(material?: BlueprintMaterial) {
  if (material?.detailUrl) return material.detailUrl;
  if (!material?.sourceModSiteId || !material.sourceVersionPublicId || !material.publicId) return "";
  return `/mods/${encodeURIComponent(material.sourceModSiteId)}/resources/${encodeURIComponent(material.publicId)}?version=${encodeURIComponent(material.sourceVersionPublicId)}`;
}

function stateLabel(id: string, properties: Record<string, string>) {
  const values = Object.entries(properties);
  return values.length ? `${id}[${values.map(([key, value]) => `${key}=${value}`).join(",")}]` : id;
}

async function readResponseError(response: Response) {
  const body = await response.json().catch(() => ({})) as { error?: string };
  return body.error || `HTTP ${response.status}`;
}
