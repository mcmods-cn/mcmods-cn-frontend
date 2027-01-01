"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { AspectImageCropDialog } from "./aspect-image-crop-dialog";
import { BlueprintCover } from "./blueprint-cover";
import { FileDropZone } from "./file-drop-zone";
import { Button } from "./ui/controls";
import { Icon } from "./ui/icon";

export type CoverDraft = { file: File; preview: string };

export function BlueprintCoverField({ disabled, token, existing, draft, onChange }: {
  disabled: boolean;
  token: string;
  existing?: string | File;
  draft?: CoverDraft | null;
  onChange: (draft?: CoverDraft | null) => void;
}) {
  const { t } = useI18n();
  const [crop, setCrop] = useState<File>();
  const preview = draft?.preview;
  const saved = draft === undefined && existing;
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  return <section data-blueprint-cover="" className="min-w-0">
    <header className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{t("blueprints.uploadPage.cover")}</h2>
      {(draft || saved) && <Button disabled={disabled} onClick={() => onChange(saved ? null : undefined)}>
        <Icon name="close" size={16} />{t("common.clear")}
      </Button>}
      {draft === null && existing && <Button disabled={disabled} onClick={() => onChange(undefined)}>{t("social.undo")}</Button>}
    </header>
    <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_18rem]">
      <FileDropZone accept="image/png,image/jpeg,image/webp" disabled={disabled || !!crop}
        className="min-h-36 min-w-0 p-4 [overflow-wrap:anywhere]"
        title={preview || saved ? t("editorFlow.replaceIcon") : t("blueprints.dropCover")}
        hint={t("blueprints.uploadPage.coverHint") + " PNG, JPEG, WebP · 16 MiB"}
        onFiles={files => setCrop(files[0])} />
      <div className="relative aspect-[121/75] w-full max-w-sm justify-self-center overflow-hidden rounded-lg bg-[var(--panel-subtle)]">
        {preview ? <Image unoptimized fill alt={t("blueprints.uploadPage.cover")} className="object-cover" src={preview} />
          : saved ? <BlueprintCover key={typeof saved === "string" ? saved : "local"} path={saved} token={token} />
          : <div className="grid h-full place-items-center text-sm text-[var(--muted)]">121 ∶ 75</div>}
      </div>
    </div>
    <AspectImageCropDialog aspectHeight={75} aspectWidth={121} file={crop} minimumHeight={75} minimumWidth={121}
      outputs={[{ key: "cover", width: 1210, height: 750, type: "image/webp", quality: 0.86 }]}
      onCancel={() => setCrop(undefined)} onConfirm={output => {
        setCrop(undefined);
        onChange({ file: output.files.get("cover")!, preview: output.previewUrl });
      }} />
  </section>;
}
