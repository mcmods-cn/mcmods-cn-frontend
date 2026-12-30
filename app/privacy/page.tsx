import type { Metadata } from "next";
import { LegalDocumentPage } from "../_components/legal-document-page";
import { loadLegalDocuments } from "../_lib/legal-documents.mts";
import { metadataMessages, siteOrigin } from "../_lib/page-metadata";

export async function generateMetadata(): Promise<Metadata> {
  const { locale, label } = await metadataMessages();
  const { privacy } = await loadLegalDocuments(locale);
  return {
    title: label("footer.privacy"),
    description: privacy.summary,
    alternates: { canonical: siteOrigin + "/privacy" },
  };
}

export default function PrivacyPage() {
  return <LegalDocumentPage kind="privacy" />;
}
