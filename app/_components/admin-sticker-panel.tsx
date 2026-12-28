"use client";

/* eslint-disable @next/next/no-img-element */
import { FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { useAdminDirty, useAdminQuery, updateAdminQuery } from "./admin-navigation";
import { API_BASE_URL, apiRequest } from "../_lib/api";
import { CompactLocaleTabs } from "./ui/compact-locale-tabs";
import { IconButton } from "./ui/icon-button";
import { ActionDisclosure } from "./ui/action-disclosure";
import { stickerNames as inspectNames, stickerSnapshot, type StickerDraft } from "../_lib/sticker-draft.mts";
import { Button, Input, Select, Badge } from "./ui/controls";
import { supportedLocales, useI18n, type Locale } from "../_lib/i18n-provider";
import { uploadBoundFile } from "../_lib/oss-upload";
import { publicAPIURL } from "../_lib/deployment-env.mts";
import { validStickerImage, type StickerLimits } from "../_lib/sticker-preflight.mts";
import { invalidateStickerCatalog, mergeStickerPage } from "../_lib/sticker-api";
import { withStickerUploadLifecycle } from "../_lib/sticker-upload-lifecycle.mts";

type AdminSticker = {
  code: string;
  status: string;
  sortOrder: number;
  imageFileId: string;
  mimeType: string;
  width: number;
  height: number;
  fileSize: number;
  checksum: string;
  translations: Record<string, string>;
};

type AdminStickerPack = {
  code: string;
  status: string;
  sortOrder: number;
  translations: Record<string, string>;
  stickers: AdminSticker[];
};

type StickerAdminResponse = {
  locales: string[];
  packs: AdminStickerPack[];
  nextCursor?: string;
  hasMore?: boolean;
  capacity?: { packs: number };
};

export function AdminStickerPanel({ token, canUploadImages, limits }: { limits: StickerLimits; token: string; canUploadImages: boolean }) {
  const { locale, t } = useI18n();
  const [data, setData] = useState<StickerAdminResponse>({ locales: [], packs: [] });
  const [message, setMessage] = useState("");
  const [writing, setWriting] = useState("");
  const busy = !!writing;
  const [packRevision, setPackRevision] = useState(0);
  const [stickerRevision, setStickerRevision] = useState(0);
  const mutationPending = useRef(false);
  const [packCode, setPackCode] = useState("");
  const [packNames, setPackNames] = useState<Record<string, string>>({});
  const [selectedPack, setSelectedPack] = useState("");
  const [stickerCode, setStickerCode] = useState("");
  const [stickerNames, setStickerNames] = useState<Record<string, string>>({});
  const [image, setImage] = useState<File | null>(null);

  const query = useAdminQuery("stickers");
  const expanded = query.get("pack");
  const activeEdit = query.get("edit");
  const [edits, setEdits] = useState<Record<string, StickerDraft>>({});
  function discard(key: string) {
    setEdits(current => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }
  const [preview, setPreview] = useState<{ file: File; url: string }>();
  useAdminDirty(!!packCode || !!stickerCode || !!image || !!Object.keys(edits).length ||
    [...Object.values(packNames), ...Object.values(stickerNames)].some(Boolean));
  useEffect(() => {
    if (!image) return;
    let cancelled = false;
    let url: string | undefined;
    void validStickerImage(image, limits).then(valid => {
      if (cancelled || !valid) return;
      url = URL.createObjectURL(image);
      setPreview({ file: image, url });
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [image, limits]);

  const fileInput = useRef<HTMLInputElement>(null);
  const reading = useRef<AbortController | null>(null);
  const pageCount = useRef(1);
  const cursors = useRef(new Set<string>());
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState("");

  const load = useCallback(async (previous?: StickerAdminResponse) => {
    reading.current?.abort();
    const request = new AbortController();
    reading.current = request;
    setLoading(true);
    setReadError("");
    const packs = new Map((previous?.packs ?? []).map(pack => [pack.code, pack]));
    const seen = new Set(previous ? cursors.current : []);
    let cursor = previous?.nextCursor;
    try {
      // Refresh only the pages already opened. Rebuild their cursor chain after a write.
      for (let i = 1; ; i++) {
        const query = new URLSearchParams({ locale, limit: "8" });
        if (cursor) query.set("cursor", cursor);
        const page = await apiRequest<StickerAdminResponse>(`/api/v1/admin/stickers?${query}`, { signal: request.signal }, token);
        if (request.signal.aborted) return;
        mergeStickerPage(packs, page.packs);
        cursor = page.nextCursor;
        if (page.hasMore && (!cursor || seen.has(cursor))) throw new Error(t("admin.stickers.loadFailed"));
        if (cursor) seen.add(cursor);
        if (previous || !page.hasMore || i >= pageCount.current) {
          cursors.current = seen;
          pageCount.current = previous ? pageCount.current + 1 : i;
          setData({ ...page, packs: [...packs.values()] });
          setSelectedPack(code => packs.has(code) ? code : "");
          break;
        }
      }
    } catch (error) {
      if (!request.signal.aborted) setReadError(error instanceof Error ? error.message : t("admin.stickers.loadFailed"));
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, [locale, t, token]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => {
      window.clearTimeout(timer);
      reading.current?.abort();
    };
  }, [load]);

  async function mutateCatalog(operation: () => Promise<unknown>, receipt = t("admin.flow.saved"), target = "row") {
    if (mutationPending.current || readError || loading) return;
    mutationPending.current = true;
    setWriting(target);
    setMessage("");
    try {
      await operation();
      setMessage(receipt);
      invalidateStickerCatalog();
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t("admin.stickers.saveFailed"));
    } finally {
      mutationPending.current = false;
      setWriting("");
    }
  }

  async function createPack(event: FormEvent) {
    event.preventDefault();
    const snapshot = stickerSnapshot(data.locales, { names: packNames, order: String((data.capacity?.packs ?? data.packs.length) * 10) });
    if (!snapshot) return;
    await mutateCatalog(async () => {
      await apiRequest("/api/v1/admin/sticker-packs", {
        method: "POST",
        body: JSON.stringify({ code: packCode, status: "active", ...snapshot }),
      }, token);
      if (!stickerCode && !image && !Object.values(stickerNames).some(Boolean)) setSelectedPack(packCode);
      setPackCode("");
      setPackNames({});
      setPackRevision(value => value + 1);
    }, t("admin.stickers.packSaved"), "pack");
  }

  async function uploadStickerFile(file: File, pack: string) {
    if (!await validStickerImage(file, limits)) {
      throw new Error(t("admin.flow.image", limits));
    }
    const record = await uploadBoundFile(file, token, {
      root: "/api/v1/admin/oss/uploads", category: "stickers-" + pack, source: `sticker-upload:${crypto.randomUUID()}`,
    });
    if (!record?.id) throw new Error(t("admin.stickers.uploadFailed"));
    return record.id;
  }

  async function discardStickerUpload(fileID: string) {
    await apiRequest(`/api/v1/admin/sticker-upload-files/${encodeURIComponent(fileID)}`, { method: "DELETE" }, token);
  }

  async function createSticker(event: FormEvent) {
    event.preventDefault();
    const snapshot = stickerSnapshot(data.locales, { names: stickerNames, order: "0" });
    if (!canUploadImages || !image || !snapshot) return;
    await mutateCatalog(async () => {
      await withStickerUploadLifecycle(
        () => uploadStickerFile(image, selectedPack),
        (imageFileId) => apiRequest(`/api/v1/admin/sticker-packs/${encodeURIComponent(selectedPack)}/stickers`, {
          method: "POST",
          body: JSON.stringify({ code: stickerCode, imageFileId, status: "active", ...snapshot }),
        }, token),
        discardStickerUpload,
      );
      setStickerCode("");
      setStickerNames({});
      setStickerRevision(value => value + 1);
      setPreview(undefined);
      setImage(null);
      if (fileInput.current) fileInput.current.value = "";
    }, t("admin.stickers.stickerSaved"), "sticker");
  }

  async function togglePack(pack: AdminStickerPack) {
    await mutateCatalog(() => apiRequest(`/api/v1/admin/sticker-packs/${pack.code}`, {
      method: "PUT",
      body: JSON.stringify({
        status: pack.status === "active" ? "disabled" : "active",
        sortOrder: pack.sortOrder,
        translations: pack.translations,
      }),
    }, token));
  }

  async function toggleSticker(pack: AdminStickerPack, sticker: AdminSticker) {
    await mutateCatalog(() => apiRequest(`/api/v1/admin/sticker-packs/${pack.code}/stickers/${sticker.code}`, {
      method: "PUT",
      body: JSON.stringify({
        status: sticker.status === "active" ? "disabled" : "active",
        sortOrder: sticker.sortOrder,
        translations: sticker.translations,
      }),
    }, token));
  }

  async function saveEdit(pack: AdminStickerPack, key: string, draft: StickerDraft, sticker?: AdminSticker) {
    const snapshot = stickerSnapshot(data.locales, draft);
    if (!snapshot) return;
    const path = "/api/v1/admin/sticker-packs/" + encodeURIComponent(pack.code)
      + (sticker ? "/stickers/" + encodeURIComponent(sticker.code) : "");
    const update = (imageFileId?: string) => apiRequest(path, {
      method: "PUT",
      body: JSON.stringify({ ...snapshot, status: (sticker ?? pack).status, imageFileId }),
    }, token);
    await mutateCatalog(async () => {
      const file = draft.image;
      if (sticker && canUploadImages && file) {
        await withStickerUploadLifecycle(() => uploadStickerFile(file, pack.code), update, discardStickerUpload);
      } else {
        await update(sticker ? "" : undefined);
      }
      discard(key);
      updateAdminQuery({ edit: undefined, lang: undefined }, true);
    }, t(sticker ? "admin.stickers.stickerSaved" : "admin.stickers.packSaved"), "edit");
  }

  async function deletePack(pack: AdminStickerPack) {
    if (!window.confirm(`${t("common.delete")} ${pack.code}?`)) return;
    await mutateCatalog(() => apiRequest(`/api/v1/admin/sticker-packs/${pack.code}`, { method: "DELETE" }, token).then(() => discard(pack.code)));
  }

  async function deleteSticker(pack: AdminStickerPack, sticker: AdminSticker) {
    if (!window.confirm(`${t("common.delete")} ${pack.code}:${sticker.code}?`)) return;
    await mutateCatalog(() => apiRequest(`/api/v1/admin/sticker-packs/${pack.code}/stickers/${sticker.code}`, { method: "DELETE" }, token).then(() => discard(pack.code + ":" + sticker.code)));
  }

  function entry(pack: AdminStickerPack, sticker?: AdminSticker) {
    const item = sticker ?? pack;
    const key = sticker ? pack.code + ":" + sticker.code : pack.code;
    const open = activeEdit === key;
    const draft = edits[key] ?? { names: item.translations, order: String(item.sortOrder) };
    function update(patch: Partial<StickerDraft>) {
      const next = { ...draft, ...patch };
      if (!next.image && next.order === String(item.sortOrder) &&
        data.locales.every(code => next.names[code] === item.translations[code])) discard(key);
      else setEdits(current => ({ ...current, [key]: next }));
    }
    const name = localizedStickerName(item.translations, locale, item.code);
    const enabled = item.status === "active";
    const label = (action: string) => t(action) + " · " + item.code;
    const editor = "sticker-" + key;
    const revealed = expanded === pack.code;
    const count = pack.stickers.length;
    return <>
      <div className="flex flex-wrap items-center gap-3">
        {sticker && <img alt="" className="size-12 object-contain" width={48} height={48} loading="lazy"
          src={publicAPIURL(`/api/v1/oss/files/${encodeURIComponent(sticker.imageFileId)}/content`, API_BASE_URL)} />}
        <div className="min-w-0 flex-1 basis-28">
          {sticker ? <h3 className="text-sm">{name}</h3> : <h2 className="text-lg">{name}</h2>}
          {name !== item.code && <code className="text-xs text-[var(--muted)]">{item.code}</code>}
          {edits[key] && <Badge tone="warning">{t("adminUI.draft")}</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!sticker && <IconButton icon={revealed ? "up" : "down"} expanded={revealed} controls={"pack-" + key}
            badge={<span className="text-xs">{count}</span>} className="admin-count"
            label={t(revealed ? "admin.flow.hideStickers" : "admin.flow.showStickers") + " (" + count + ")"}
            onClick={() => updateAdminQuery({ pack: revealed ? undefined : key, edit: undefined, lang: undefined })} />}
          <IconButton icon="edit" label={label("common.edit")} expanded={open} controls={editor}
            onClick={() => updateAdminQuery({ edit: open ? undefined : key })} />
          <IconButton icon="power" label={label(enabled ? "admin.stickers.disable" : "admin.stickers.enable")}
            pressed={enabled} onClick={() => void (sticker ? toggleSticker(pack, sticker) : togglePack(pack))} />
          {(sticker || !count) && <ActionDisclosure label={label("adminUI.more")}>
            <IconButton icon="trash" tone="danger" label={label("common.delete")}
              onClick={() => void (sticker ? deleteSticker(pack, sticker) : deletePack(pack))} />
          </ActionDisclosure>}
        </div>
      </div>
      {open && <form id={editor} className="mt-4 grid min-w-0 grid-cols-1 gap-3 border-t border-[var(--line)] pt-4"
        data-sticker-editor={key} onSubmit={event => { event.preventDefault(); void saveEdit(pack, key, draft, sticker); }}>
        <div className="grid items-start gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
          <label>{t("admin.stickers.sortOrder")}
            <Input density="compact" name="sortOrder" required min={-2147483648} max={2147483647} type="number" inputMode="numeric" step={1}
              value={draft.order} onChange={event => update({ order: event.target.value })} />
          </label>
          {sticker && canUploadImages && <label>{t("admin.stickers.replaceImage")}
            <Input accept="image/png,image/gif" name="image" type="file"
              onChange={event => update({ image: event.target.files?.[0] })} />
            {draft.image && <span className="text-xs">{draft.image.name}</span>}
          </label>}
        </div>
        <TranslationFields locales={data.locales} names={draft.names} onChange={names => update({ names })} param="lang" />
        <div className="flex items-center gap-2">
          <Button variant="primary" type="submit" busy={writing === "edit"}>{t("common.save")}</Button>
          {edits[key] && <IconButton icon="reset" label={label("admin.ai.discardEdits")} onClick={() => {
            if (!window.confirm(t("admin.flow.discard"))) return;
            discard(key);
            updateAdminQuery({ edit: undefined, lang: undefined });
          }} />}
        </div>
      </form>}
    </>;
  }

  return (
    <section className="grid min-w-0 grid-cols-1 gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-[var(--muted)]">{t("admin.stickers.description")}</p>
        <IconButton icon="refresh" label={t(readError ? "admin.flow.retryRead" : "common.refresh")}
          disabled={busy} busy={loading} onClick={() => void load()} />
      </div>
      {message && <p role="status" className="rounded-lg bg-[var(--panel-subtle)] p-3 text-sm">{message}</p>}
      {readError && <p role="alert" className="editor-error">{readError}</p>}
      {loading && <p role="status">{t("common.loading")}</p>}
      <fieldset disabled={busy || loading || !!readError} className="grid min-w-0 grid-cols-1 gap-4">
        <div className={`grid min-w-0 grid-cols-1 items-start gap-4 ${canUploadImages ? "xl:grid-cols-2" : ""}`}>
          <form key={"pack-" + packRevision} className="surface grid grid-cols-1 gap-3 p-4" onSubmit={createPack}>
            <h2 className="text-lg">{t("admin.stickers.createPack")}</h2>
            <CodeField name="packCode" example="dogs" value={packCode} onChange={setPackCode} />
            <TranslationFields locales={data.locales} names={packNames} onChange={setPackNames} param="packLang" />
            <Button className="justify-self-start" variant="primary" type="submit" busy={writing === "pack"}>{t("common.create")}</Button>
          </form>
          {canUploadImages && <form key={"sticker-" + stickerRevision} className="surface grid grid-cols-1 gap-3 p-4" onSubmit={createSticker}>
            <h2 className="text-lg">{t("admin.stickers.createSticker")}</h2>
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <label>{t("admin.stickers.selectPack")}
                <Select required name="pack" value={selectedPack} onChange={event => setSelectedPack(event.target.value)}>
                  <option value="">—</option>
                  {data.packs.map(pack => <option key={pack.code} value={pack.code}>
                    {localizedStickerName(pack.translations, locale, pack.code)}
                  </option>)}
                </Select>
              </label>
              <CodeField name="stickerCode" example="happy" value={stickerCode} onChange={setStickerCode} />
            </div>
            <label>{t("adminUI.image")}
              <Input ref={fileInput} accept="image/png,image/gif" name="image" required type="file"
                onChange={event => setImage(event.target.files?.[0] ?? null)} />
            </label>
            {preview && preview.file === image && <img width={64} height={64} className="size-16 object-contain" alt={image.name} src={preview.url} />}
            <TranslationFields locales={data.locales} names={stickerNames} onChange={setStickerNames} param="stickerLang" />
            <Button className="justify-self-start" variant="primary" type="submit" busy={writing === "sticker"}>{t("common.create")}</Button>
          </form>}
        </div>
        {data.packs.map(pack => <article className="surface min-w-0 p-4" key={pack.code}>
          {entry(pack)}
          <div id={"pack-" + pack.code} hidden={expanded !== pack.code}>
            {expanded === pack.code && pack.stickers.map(sticker => <div className="admin-sticker-row min-w-0" key={sticker.code}>
              {entry(pack, sticker)}
            </div>)}
          </div>
        </article>)}
        {data.hasMore && <Button className="justify-self-center" onClick={() => void load(data)}>{t("admin.flow.morePacks")}</Button>}
      </fieldset>
    </section>
  );
}

function CodeField({ name, example, value, onChange }: {
  name: string; example: string; value: string; onChange: (code: string) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [attempted, setAttempted] = useState(false);
  const invalid = attempted && !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(value);
  return <label>{t("admin.code")}
    <Input className="font-mono" name={name} autoComplete="off" spellCheck={false}
      pattern="[a-z0-9][a-z0-9_\-]{0,47}" required maxLength={48} placeholder={example + "…"}
      value={value} onChange={event => onChange(event.target.value.toLowerCase())}
      onInvalid={() => setAttempted(true)} aria-invalid={invalid} aria-describedby={invalid ? id : undefined} />
    {invalid && <span className="editor-error" role="alert" id={id}>{t("adminUI.codeHint")}</span>}
  </label>;
}

function TranslationFields({ locales, names, onChange, param }: {
  locales: string[]; names: Record<string, string>; onChange: (value: Record<string, string>) => void;
  param: "packLang" | "stickerLang" | "lang";
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const current = useAdminQuery("stickers").get(param) ?? locale;
  const [attempted, setAttempted] = useState(false);
  const { errors, complete } = inspectNames(locales, names);
  const tabs = supportedLocales.filter(item => locales.includes(item.code)).map(item => {
    const issue = errors.get(item.code);
    const error = issue && t(issue === "missing" ? "editorFlow.missingName" : "adminUI.nameLength", { language: item.label });
    return { ...item, complete: !issue, error: attempted || issue === "long" ? error : undefined, issue: error };
  });
  const active = tabs.find(item => item.code === current) ?? tabs[0];
  if (!active) return null;
  const invalid = tabs.find(item => item.issue);
  const select = (code: Locale) => updateAdminQuery({ [param]: code });
  return <div className="min-w-0">
    <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]" role="status">
      {t("adminUI.progress", { count: complete, total: locales.length })}
      {attempted && !!errors.size && <Badge tone="danger">{t("adminUI.errors", { count: errors.size })}</Badge>}
    </div>
    <CompactLocaleTabs locales={tabs} panelId={id} value={active.code} onChange={select} defaultLocale="zh-CN"
      label={t("admin.displayName")} onCopyDefault={code => {
        if (!names[code]?.trim() || window.confirm(t("admin.flow.discard"))) onChange({ ...names, [code]: names["zh-CN"] });
      }}>
      <label>{t("admin.displayName")} · {active.label}
        <Input required autoComplete="off" lang={active.code} name={`name:${active.code}`}
          value={names[active.code] ?? ""} ref={node => { node?.setCustomValidity(invalid?.issue ?? ""); }}
          aria-invalid={!!active.error} aria-describedby={active.error ? id + "-error" : undefined}
          onChange={event => onChange({ ...names, [active.code]: event.target.value })}
          onInvalid={event => {
            if (!invalid) return;
            const input = event.currentTarget;
            event.preventDefault();
            setAttempted(true);
            if (input.form?.querySelector(":invalid") !== input) return;
            select(invalid.code);
            requestAnimationFrame(() => input.focus());
          }} />
      </label>
      {active.error && <p className="editor-error" id={id + "-error"} role="alert">{active.error}</p>}
    </CompactLocaleTabs>
  </div>;
}

function localizedStickerName(translations: Record<string, string>, locale: string, fallback: string) {
  return translations[locale] || translations["zh-CN"] || translations["en-US"] || fallback;
}
