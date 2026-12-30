import type { Metadata } from "next";
import { LegalDocumentPage } from "../_components/legal-document-page";
import { loadLegalDocuments } from "../_lib/legal-documents.mts";
import { metadataMessages, siteOrigin } from "../_lib/page-metadata";

export async function generateMetadata(): Promise<Metadata> {
  const { locale, label } = await metadataMessages();
  const { terms } = await loadLegalDocuments(locale);
  return {
    title: label("footer.terms"),
    description: terms.summary,
    alternates: { canonical: siteOrigin + "/terms" },
  };
}

export default function TermsPage() {
  return <LegalDocumentPage kind="terms" />;
}
