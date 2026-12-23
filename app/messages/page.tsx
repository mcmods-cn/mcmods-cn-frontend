import { CatalogPageFallback } from "../_components/catalog-list-ui";
import { MessagesCenter } from "../_components/messages-center";
import { Suspense } from "react";

export default function MessagesPage() {
  return <Suspense fallback={<CatalogPageFallback />}><MessagesCenter /></Suspense>;
}
