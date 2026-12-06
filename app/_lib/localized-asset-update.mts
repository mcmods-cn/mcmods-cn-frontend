type LocalizedAssetVersion = {
  locale: string;
  editable?: boolean;
  fields: {
    name: string;
    summary: string;
    contentMarkdown: string;
  };
};

export function localizedAssetContentPayload(
  defaultLocale: string,
  versions: readonly LocalizedAssetVersion[],
) {
  return {
    defaultLocale,
    localizations: versions
      .filter((version) => version.editable !== false && (version.fields.name.trim() || version.fields.summary.trim() || version.fields.contentMarkdown.trim()))
      .map((version) => ({
        locale: version.locale,
        name: version.fields.name.trim(),
        summary: version.fields.summary.trim(),
        contentMarkdown: version.fields.contentMarkdown,
      })),
  };
}

export function validAssetNames(kind: "skin" | "blueprint", defaultLocale: string, versions: readonly LocalizedAssetVersion[]) {
  const name = versions.find(version => version.locale === defaultLocale)?.fields.name.trim();
  if (!name || Array.from(name).length > (kind === "skin" ? 80 : 120)) return false;
  const encoder = new TextEncoder();
  return versions.every(version => version.editable === false || encoder.encode(version.fields.name.trim()).length <= 512);
}

export function assetReceiptMessage(receipt: unknown, kind: "skin" | "blueprint", publicId: string) {
  if (receipt && typeof receipt === "object") {
    if ("reviewRequired" in receipt && receipt.reviewRequired === true) return "assetEditor.pendingReview";
    if ("reviewRequired" in receipt && receipt.reviewRequired === false) return "assetEditor.published";
    if (kind === "skin" && "publicId" in receipt && receipt.publicId === publicId) return "assetEditor.published";
  }
  return "assetEditor.submitted";
}
