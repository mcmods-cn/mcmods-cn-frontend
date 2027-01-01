import { documentMetadata, SiteAffairsDocumentPage } from "../../_components/site-affairs-document-page";

export function generateMetadata() {
  return documentMetadata("about");
}

export default function Page() {
  return <SiteAffairsDocumentPage code="about" />;
}
