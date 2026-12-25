"use client";

/* eslint-disable @next/next/no-img-element */
import { FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { useAdminDirty } from "./admin-navigation";
import { API_BASE_URL, apiRequest } from "../_lib/api";
import { CompactLocaleTabs } from "./ui/compact-locale-tabs";
import { IconButton } from "./ui/icon-button";
import { Button } from "./ui/controls";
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
  const [busy, setBusy] = useState(false);
  const mutationPending = useRef(false);
  const [packCode, setPackCode] = useState("");
  const [packNames, setPackNames] = useState<Record<string, string>>({});
  const [selectedPack, setSelectedPack] = useState("");
  const [stickerCode, setStickerCode] = useState("");
  const [stickerNames, setStickerNames] = useState<Record<string, string>>({});
  const [image, setImage] = useState<File | null>(null);

  const [edited, setEdited] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ file: File; url: string }>();
  useAdminDirty(!!packCode || !!stickerCode || !!image || !!edited.length ||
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
  const [expanded, setExpanded] = useState<string[]>([]);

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

  async function mutateCatalog(operation: () => Promise<unknown>, receipt = t("admin.flow.saved")) {
    if (mutationPending.current || readError || loading) return;
    mutationPending.current = true;
    setBusy(true);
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
      setBusy(false);
    }
  }

  async function createPack(event: FormEvent) {
    event.preventDefault();
    await mutateCatalog(async () => {
      await apiRequest("/api/v1/admin/sticker-packs", {
        method: "POST",
        body: JSON.stringify({ code: packCode, status: "active", sortOrder: (data.capacity?.packs ?? data.packs.length) * 10, translations: packNames }),
      }, token);
      setPackCode("");
      setPackNames({});
    }, t("admin.stickers.packSaved"));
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
    if (!canUploadImages || !image) return;
    await mutateCatalog(async () => {
      await withStickerUploadLifecycle(
        () => uploadStickerFile(image, selectedPack),
        (imageFileId) => apiRequest(`/api/v1/admin/sticker-packs/${encodeURIComponent(selectedPack)}/stickers`, {
          method: "POST",
          body: JSON.stringify({ code: stickerCode, imageFileId, status: "active", sortOrder: 0, translations: stickerNames }),
        }, token),
        discardStickerUpload,
      );
      setStickerCode("");
      setStickerNames({});
      setPreview(undefined);
      setImage(null);
      if (fileInput.current) fileInput.current.value = "";
    }, t("admin.stickers.stickerSaved"));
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

  async function savePack(pack: AdminStickerPack, form: HTMLFormElement) {
    const values = new FormData(form);
    const translations = Object.fromEntries(data.locales.map((locale) => [locale, String(values.get(`name:${locale}`) || "").trim()]));
    await mutateCatalog(async () => {
      await apiRequest(`/api/v1/admin/sticker-packs/${pack.code}`, {
        method: "PUT",
        body: JSON.stringify({ status: pack.status, sortOrder: Number(values.get("sortOrder")) || 0, translations }),
      }, token);
      setEdited(current => current.filter(key => key !== pack.code));
    }, t("admin.stickers.packSaved"));
  }

  async function saveSticker(pack: AdminStickerPack, sticker: AdminSticker, form: HTMLFormElement) {
    const values = new FormData(form);
    const translations = Object.fromEntries(data.locales.map((locale) => [locale, String(values.get(`name:${locale}`) || "").trim()]));
    const replacement = canUploadImages ? values.get("image") : null;
    await mutateCatalog(async () => {
      const update = (imageFileId: string) => apiRequest(`/api/v1/admin/sticker-packs/${pack.code}/stickers/${sticker.code}`, {
        method: "PUT",
        body: JSON.stringify({ imageFileId, status: sticker.status, sortOrder: Number(values.get("sortOrder")) || 0, translations }),
      }, token);
      if (replacement instanceof File && replacement.size > 0) {
        await withStickerUploadLifecycle(
          () => uploadStickerFile(replacement, pack.code),
          update,
          discardStickerUpload,
        );
      } else {
        await update("");
      }
      setEdited(current => current.filter(key => key !== pack.code + ":" + sticker.code));
      const input = form.elements.namedItem("image");
      if (input instanceof HTMLInputElement) input.value = "";
    }, t("admin.stickers.stickerSaved"));
  }

  async function deletePack(pack: AdminStickerPack) {
    if (!window.confirm(`${t("common.delete")} ${pack.code}?`)) return;
    await mutateCatalog(() => apiRequest(`/api/v1/admin/sticker-packs/${pack.code}`, { method: "DELETE" }, token));
  }

  async function deleteSticker(pack: AdminStickerPack, sticker: AdminSticker) {
    if (!window.confirm(`${t("common.delete")} ${pack.code}:${sticker.code}?`)) return;
    await mutateCatalog(() => apiRequest(`/api/v1/admin/sticker-packs/${pack.code}/stickers/${sticker.code}`, { method: "DELETE" }, token));
  }

  return (
    <section className="grid min-w-0 grid-cols-1 gap-5 [overflow-wrap:anywhere]">
      <p className="text-sm text-[var(--muted)]">{t("admin.stickers.description")}</p>
      {message ? <p role="status" className="rounded-lg border border-[var(--line)] p-3 font-medium">{message}</p> : null}
      {readError && <div role="alert">{readError} <button className="button-secondary focus-ring" onClick={() => void load()}>{t("admin.flow.retryRead")}</button></div>}
      {loading && <p role="status">{t("common.loading")}</p>}
      <fieldset disabled={busy || loading || !!readError} className="grid min-w-0 grid-cols-1 gap-5">
      <div className="grid min-w-0 grid-cols-1 items-start gap-5 xl:grid-cols-2">
        <form className="surface grid min-w-0 grid-cols-1 gap-3 p-5" onSubmit={createPack}>
          <h2 className="text-lg font-semibold">{t("admin.stickers.createPack")}</h2>
          <input
            className="field font-mono"
            pattern="[a-z0-9][a-z0-9_\-]*"
            name="packCode" aria-label={t("admin.stickers.createPack") + " · " + t("admin.code")}
            autoComplete="off" spellCheck={false} placeholder="dogs…"
            required
            value={packCode}
            onChange={(event) => setPackCode(event.target.value.toLowerCase())}
          />
          <TranslationFields locales={data.locales} names={packNames} onChange={setPackNames} />
          <Button variant="primary" type="submit" busy={busy}>{t("common.create")}</Button>
        </form>

        {canUploadImages && <form className="surface grid min-w-0 grid-cols-1 gap-3 p-5" onSubmit={createSticker}>
          <h2 className="text-lg font-semibold">{t("admin.stickers.createSticker")}</h2>
          <select className="field" aria-label={t("admin.stickers.selectPack")} required value={selectedPack} onChange={(event) => setSelectedPack(event.target.value)}>
            <option value="">{t("admin.stickers.selectPack")}</option>
            {data.packs.map((pack) => (
              <option key={pack.code} value={pack.code}>{localizedStickerName(pack.translations, locale, pack.code)}</option>
            ))}
          </select>
          <input
            className="field font-mono"
            pattern="[a-z0-9][a-z0-9_\-]*"
            name="stickerCode" aria-label={t("admin.stickers.createSticker") + " · " + t("admin.code")}
            autoComplete="off" spellCheck={false} placeholder="happy…"
            required
            value={stickerCode}
            onChange={(event) => setStickerCode(event.target.value.toLowerCase())}
          />
          <input
            ref={fileInput} aria-label={t("admin.stickers.createSticker")}
            accept="image/png,image/gif"
            className="field"
            required
            type="file"
            onChange={(event) => setImage(event.target.files?.[0] ?? null)}
          />
          {preview && preview.file === image && <img width={64} height={64} className="h-16 w-16 object-contain" alt={image.name} src={preview.url} />}
          <TranslationFields locales={data.locales} names={stickerNames} onChange={setStickerNames} />
          <Button variant="primary" type="submit" busy={busy}>{t("common.create")}</Button>
        </form>}
      </div>

      <div className="grid gap-4">
        {data.packs.map((pack) => (
          <article className="surface min-w-0 p-5" key={pack.code} onChange={event => {
            const key = (event.target as Element).closest("form")?.dataset.stickerEditor;
            if (key) setEdited(current => current.includes(key) ? current : [...current, key]);
          }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{localizedStickerName(pack.translations, locale, pack.code)}</h2>
                <code>{pack.code}</code>
              </div>
              <div className="flex gap-2">
                <IconButton icon="power" label={t(pack.status === "active" ? "admin.stickers.disable" : "admin.stickers.enable") + " · " + pack.code}
                  disabled={busy} pressed={pack.status === "active"} onClick={() => void togglePack(pack)} />
                {!pack.stickers.length && <IconButton icon="trash" tone="danger" disabled={busy}
                  label={t("common.delete") + " · " + pack.code} onClick={() => void deletePack(pack)} />}
              </div>
            </div>
            <PackEditor busy={busy} locales={data.locales} pack={pack} onSave={savePack} />
            <button type="button" className="button-secondary focus-ring mt-3" aria-expanded={expanded.includes(pack.code)}
              onClick={() => setExpanded(current => current.includes(pack.code) ? current.filter(code => code !== pack.code) : [...current, pack.code])}>
              {t(expanded.includes(pack.code) ? "admin.flow.hideStickers" : "admin.flow.showStickers")} ({pack.stickers.length})
            </button>
            {(expanded.includes(pack.code) || edited.some(key => key.startsWith(pack.code + ":"))) &&
              <div className={expanded.includes(pack.code) ? "mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" : "hidden"}>
              {pack.stickers.map((sticker) => (
                <div className="min-w-0 rounded-lg border border-[var(--line)] p-3 text-center" key={sticker.code}>
                  <img
                    alt={localizedStickerName(sticker.translations, locale, sticker.code)}
                    className="mx-auto h-16 max-w-full object-contain"
                    width={sticker.width || 64} height={sticker.height || 64} loading="lazy"
                    src={publicAPIURL(`/api/v1/oss/files/${encodeURIComponent(sticker.imageFileId)}/content`, API_BASE_URL)}
                  />
                  <p className="mt-2 truncate font-medium">{localizedStickerName(sticker.translations, locale, sticker.code)}</p>
                  <code className="text-xs">{sticker.code}</code>
                  <StickerEditor canUploadImages={canUploadImages} busy={busy} locales={data.locales} pack={pack} sticker={sticker} onSave={saveSticker} />
                  <div className="mt-2 flex justify-center gap-2">
                    <IconButton icon="power" label={t(sticker.status === "active" ? "admin.stickers.disable" : "admin.stickers.enable") + " · " + sticker.code}
                      disabled={busy} pressed={sticker.status === "active"} onClick={() => void toggleSticker(pack, sticker)} />
                    <IconButton icon="trash" tone="danger" disabled={busy}
                      label={t("common.delete") + " · " + sticker.code} onClick={() => void deleteSticker(pack, sticker)} />
                  </div>
                </div>
              ))}
            </div>}
          </article>
        ))}
      </div>
      {data.hasMore && <button className="button-secondary focus-ring" onClick={() => void load(data)}>{t("admin.flow.morePacks")}</button>}
      </fieldset>
    </section>
  );
}

type PackEditorProps = {
  busy: boolean;
  locales: string[];
  pack: AdminStickerPack;
  onSave: (pack: AdminStickerPack, form: HTMLFormElement) => Promise<void>;
};

function PackEditor({ busy, locales, pack, onSave }: PackEditorProps) {
  const { t } = useI18n();
  const [opened, setOpened] = useState(false);
  return (
    <details onToggle={event => { if (event.currentTarget.open) setOpened(true); }} className="mt-4 rounded-lg border border-[var(--line)] p-3 text-left">
      <summary className="cursor-pointer font-medium">{t("common.edit")}</summary>
      {opened && <form
        className="mt-3 grid min-w-0 grid-cols-1 gap-3"
        data-sticker-editor={pack.code}
        key={`${pack.code}:${pack.sortOrder}:${JSON.stringify(pack.translations)}`}
        onSubmit={(event) => {
          event.preventDefault();
          void onSave(pack, event.currentTarget);
        }}
      >
        <label className="font-medium">
          {t("admin.stickers.sortOrder")}
          <input className="field mt-1" defaultValue={pack.sortOrder} name="sortOrder" type="number" />
        </label>
        <SavedTranslations locales={locales} names={pack.translations} />
        <button className="button-primary focus-ring justify-self-start" disabled={busy} type="submit">
          {t("common.save")}
        </button>
      </form>}
    </details>
  );
}

type StickerEditorProps = {
  canUploadImages: boolean;
  busy: boolean;
  locales: string[];
  pack: AdminStickerPack;
  sticker: AdminSticker;
  onSave: (pack: AdminStickerPack, sticker: AdminSticker, form: HTMLFormElement) => Promise<void>;
};

function StickerEditor({ canUploadImages, busy, locales, pack, sticker, onSave }: StickerEditorProps) {
  const { t } = useI18n();
  const [opened, setOpened] = useState(false);
  return (
    <details onToggle={event => { if (event.currentTarget.open) setOpened(true); }} className="mt-3 rounded-lg border border-[var(--line)] p-2 text-left">
      <summary className="cursor-pointer text-sm font-medium">{t("common.edit")}</summary>
      {opened && <form
        className="mt-3 grid min-w-0 grid-cols-1 gap-2"
        data-sticker-editor={pack.code + ":" + sticker.code}
        key={`${sticker.code}:${sticker.sortOrder}:${sticker.checksum}:${JSON.stringify(sticker.translations)}`}
        onSubmit={(event) => {
          event.preventDefault();
          void onSave(pack, sticker, event.currentTarget);
        }}
      >
        <label className="text-sm font-medium">
          {t("admin.stickers.sortOrder")}
          <input className="field mt-1" defaultValue={sticker.sortOrder} name="sortOrder" type="number" />
        </label>
        {canUploadImages && <label className="text-sm font-medium">
          {t("admin.stickers.replaceImage")}
          <input accept="image/png,image/gif" className="field mt-1" name="image" type="file" />
        </label>}
        <SavedTranslations locales={locales} names={sticker.translations} />
        <button className="button-primary focus-ring" disabled={busy} type="submit">
          {t("common.save")}
        </button>
      </form>}
    </details>
  );
}

function SavedTranslations({ locales, names }: { locales: string[]; names: Record<string, string> }) {
  const [draft, setDraft] = useState(names);
  return <TranslationFields locales={locales} names={draft} onChange={setDraft} />;
}

type TranslationFieldsProps = {
  locales: string[];
  names: Record<string, string>;
  onChange: (value: Record<string, string>) => void;
};

function TranslationFields({ locales, names, onChange }: TranslationFieldsProps) {
  const { t, locale } = useI18n();
  const id = useId();
  const [current, setCurrent] = useState<Locale>(locale);
  const [attempted, setAttempted] = useState(false);
  const tabs = supportedLocales.filter(item => locales.includes(item.code)).map(item => {
    const complete = Boolean(names[item.code]?.trim());
    return { ...item, complete, error: attempted && !complete ? t("editorFlow.missingName", { language: item.label }) : undefined };
  });
  const active = tabs.find(item => item.code === current) ?? tabs[0];
  if (!active) return null;
  const missing = tabs.find(item => !item.complete);
  const invalid = missing ? t("editorFlow.missingName", { language: missing.label }) : "";
  return <div className="min-w-0">
    <CompactLocaleTabs locales={tabs} panelId={id} value={active.code} onChange={setCurrent} defaultLocale="zh-CN"
      label={t("admin.displayName")}>
      <label className="grid gap-1 text-sm font-medium">
        {t("admin.displayName")} · {active.label}
        <input className="field" required maxLength={80} autoComplete="off" lang={active.code}
          name={`name:${active.code}`} value={names[active.code] ?? ""}
          ref={node => { node?.setCustomValidity(invalid); }}
          aria-invalid={!!active.error} aria-describedby={active.error ? id + "-error" : undefined}
          onChange={event => onChange({ ...names, [active.code]: event.target.value })}
          onInvalid={event => {
            if (!missing) return;
            const input = event.currentTarget;
            event.preventDefault();
            setAttempted(true);
            setCurrent(missing.code);
            if (input.form?.querySelector(":invalid") === input) requestAnimationFrame(() => input.focus());
          }} />
      </label>
      {active.error && <p className="editor-error" id={id + "-error"} role="alert">{active.error}</p>}
    </CompactLocaleTabs>
    {tabs.filter(item => item.code !== active.code).map(item =>
      <input key={item.code} type="hidden" name={`name:${item.code}`} value={names[item.code] ?? ""} />)}
  </div>;
}

function localizedStickerName(translations: Record<string, string>, locale: string, fallback: string) {
  return translations[locale] || translations["zh-CN"] || translations["en-US"] || fallback;
}
