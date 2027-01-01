"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useMemo, useState } from "react";
import { IndexedHttpAssetSource } from "@/lib/mcmods-exporter/renderer/httpAssetSource";
import { API_BASE_URL, backendFetch, isBearerAccessToken } from "../_lib/api";
import { apiImageURL } from "../_lib/api-image-url.mts";
import type { CatalogResourceVersion } from "../_lib/editor-types";
import { modContentResourceAssetURL } from "../_lib/mod-content-api";
import { modExportAssetURL, type ModExportEntryDetail } from "../_lib/mod-export-api";
import { Icon } from "./ui/icon";

const BlockModelCanvas = dynamic(
  () => import("@/components/mcmods-exporter/BlockModelCanvas").then(module => module.BlockModelCanvas),
  { ssr: false, loading: () => <div className="ui-skeleton size-full" /> },
);

type PreviewProps = {
  current: CatalogResourceVersion;
  entry?: ModExportEntryDetail;
  resourceId: string;
  objectId: string;
  name: string;
  token: string;
  blockState: Record<string, unknown>;
};

function previewImages(current: CatalogResourceVersion, entry: ModExportEntryDetail | undefined, resourceId: string) {
  const paths = [entry?.previewPath, current.previewPath, entry?.iconPath, current.iconPath, ...(entry?.texturePaths?.slice(0, 2) ?? [])];
  const images = [
    current.renderFileId && modContentResourceAssetURL(resourceId, current.publicId, "render"),
    current.iconFileId && modContentResourceAssetURL(resourceId, current.publicId, "icon"),
    apiImageURL(current.iconUrl),
    ...paths.map(path => current.revisionId && path?.trim() && modExportAssetURL(current.revisionId, path)),
    current.iconSmallFileId && modContentResourceAssetURL(resourceId, current.publicId, "icon-small"),
  ];
  return [...new Set(images.filter((url): url is string => Boolean(url)))];
}

function previewModel(entry: ModExportEntryDetail, revisionId: string, token: string) {
  const paths = new Set([...(entry.modelAssetPaths ?? []), ...(entry.texturePaths ?? [])]);
  if (entry.blockstatePath) paths.add(entry.blockstatePath);
  const meshRoot = `/api/v1/export-revisions/${encodeURIComponent(revisionId)}/meshes/`;
  const entity = entry.blockEntityModel;
  const variants = (entity?.variants ?? []).flatMap(variant => {
    // Static loader compatibility meshes use the indexed asset endpoint.
    // Captured meshes use the digest endpoint. Never fetch an arbitrary URL.
    const assetRoot = `/api/v1/export-revisions/${encodeURIComponent(revisionId)}/assets/content?`;
    const meshAsset = variant.meshUrl?.startsWith(assetRoot) &&
      new URLSearchParams(variant.meshUrl.slice(assetRoot.length)).get("path") === variant.meshPath;
    const candidate = variant.meshUrl?.startsWith(meshRoot) ? variant.meshUrl.slice(meshRoot.length) : variant.meshSha256;
    const digest = !meshAsset && candidate && /^[a-f0-9]{64}$/.test(candidate) &&
      (!variant.meshSha256 || candidate === variant.meshSha256) ? candidate : undefined;
    if (variant.meshPath && (meshAsset || !variant.meshUrl)) paths.add(variant.meshPath);
    if (variant.objPath) paths.add(variant.objPath);
    if (!variant.mesh && !digest && !paths.has(variant.meshPath) && !paths.has(variant.objPath)) return [];
    const textures = variant.textures ?? [];
    for (const texture of textures) if (texture.path) paths.add(texture.path);
    return [{ ...variant, meshSha256: digest, textures }];
  });
  const blockEntityModel = entity && variants.length ? { ...entity, variants, modelAvailable: true } : undefined;
  const blockstatePath = entry.blockstatePath || [...paths].find(path => path.includes("/blockstates/") && path.endsWith(".json"));
  const objPath = [...paths].find(path => path.endsWith(".obj"));
  const models = [...paths].filter(path => /^assets\/[^/]+\/models\/.+\.json$/.test(path));
  const modelPath = models.find(path => path.endsWith("/" + entry.objectId?.split(":").at(-1) + ".json")) ?? models[0];
  if (!blockEntityModel && !objPath && !modelPath && !blockstatePath) return;
  const source = new IndexedHttpAssetSource(
    paths,
    path => modExportAssetURL(revisionId, path),
    async (input, init = {}) => {
      const headers = new Headers(init.headers);
      if (isBearerAccessToken(token)) headers.set("Authorization", `Bearer ${token}`);
      return backendFetch(input, { ...init, credentials: "include", headers });
    },
    digest => API_BASE_URL + meshRoot + digest,
  );
  return { source, blockEntityModel, blockstatePath, objPath, modelPath };
}

export function ResourcePreview({ current, entry, objectId, resourceId, name, token, blockState }: PreviewProps) {
  const [mode, setMode] = useState<"2D" | "3D">("3D");
  const [failed, setFailed] = useState<string[]>([]);
  const [modelFailed, setModelFailed] = useState(false);
  const [strip, setStrip] = useState("");
  const model = useMemo(() => entry && previewModel(entry, current.revisionId, token), [entry, current.revisionId, token]);
  const image = previewImages(current, entry, resourceId).find(url => !failed.includes(url));
  const showModel = model && !modelFailed && (mode === "3D" || !image);

  return <figure className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--panel)]" aria-label={name}>
    <div className="bg-[var(--panel-subtle)]">
      <div className="mx-auto grid aspect-square w-full max-w-80 place-items-center p-4">
        {showModel ? <BlockModelCanvas
          assetSource={model.source} blockEntityModel={model.blockEntityModel} blockState={blockState}
          blockId={entry?.objectId || objectId} blockstatePath={model.blockstatePath} objPath={model.objPath} modelPath={model.modelPath}
          label={name} onFallback={() => setModelFailed(true)} className="size-full rounded-lg"
        /> : image ? <Image key={image} unoptimized alt={name} width={256} height={256} loading="eager"
          className={`size-full min-h-0 [image-rendering:pixelated] ${strip === image ? "object-cover object-top" : "object-contain"}`} src={image}
          onLoad={({ currentTarget: { naturalHeight, naturalWidth } }) => {
            // A fluid texture may be a vertical strip of square animation frames.
            if ((entry?.registry || current.registry) === "fluids" && naturalHeight > naturalWidth && naturalHeight % naturalWidth === 0)
              setStrip(image);
          }}
          onError={() => setFailed(previous => [...previous, image])} />
          : <div className="grid justify-items-center gap-3 text-[var(--muted)]">
            <Icon name="cube" size={20} /><code className="text-center text-sm wrap-anywhere">{objectId}</code>
          </div>}
      </div>
    </div>
    {model && image && <div className="flex gap-2 p-2">
      {(["2D", "3D"] as const).map(value => <button key={value} type="button"
        className="button-secondary flex-1 aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-strong)]"
        aria-pressed={value === "3D" ? !!showModel : !showModel}
        disabled={value === "2D" && !image} onClick={() => { setMode(value); setModelFailed(false); }}>
        {value}
      </button>)}
    </div>}
  </figure>;
}
