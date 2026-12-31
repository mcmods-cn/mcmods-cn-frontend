import { documentMetadata, SiteAffairsDocumentPage } from "../../_components/site-affairs-document-page";

export function generateMetadata() {
  return documentMetadata("terms");
}

export default function Page() {
  return <SiteAffairsDocumentPage code="terms" />;
}
