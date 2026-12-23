import { CatalogPageFallback } from "../_components/catalog-list-ui";
import { Suspense } from "react";
import { ServerCatalog } from "../_components/server-catalog";

export default function ServersPage() {
  return (
    <Suspense fallback={<CatalogPageFallback />}>
      <ServerCatalog />
    </Suspense>
  );
}
