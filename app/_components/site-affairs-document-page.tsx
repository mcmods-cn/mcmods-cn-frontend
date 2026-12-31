import type { Metadata } from "next";
import { metadataMessages, publicRecord, siteOrigin } from "../_lib/page-metadata";
import { documentLabel, documentPath, siteDocument, type SiteDocumentCode } from "../_lib/site-document.mts";
import { loadLegalDocuments } from "../_lib/legal-documents.mts";
import { SiteAffairsDocument } from "./site-affairs-document";

async function published(code: SiteDocumentCode) {
  const { locale, label } = await metadataMessages();
  // publicRecord deduplicates the anonymous metadata and page read for this request.
  const { data } = await publicRecord(documentPath(code, locale));
  return { locale, label, page: siteDocument(code, data) };
}

export async function documentMetadata(code: SiteDocumentCode): Promise<Metadata> {
  const { locale, label, page } = await published(code);
  const baseline = code === "about" ? undefined : (await loadLegalDocuments(locale))[code].summary;
  return {
    title: page?.title || label(documentLabel(code)),
    description: page?.bodyMarkdown.trim().split(/\r?\n/)[0].replace(/^#+\s*/, "").slice(0, 350) || baseline,
    alternates: { canonical: siteOrigin + "/site-affairs/" + code },
  };
}

export async function SiteAffairsDocumentPage({ code }: { code: SiteDocumentCode }) {
  const { locale, page } = await published(code);
  return <SiteAffairsDocument code={code} initialLocale={locale} initial={page} />;
}
