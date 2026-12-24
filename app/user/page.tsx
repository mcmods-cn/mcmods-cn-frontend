import { CatalogPageFallback } from "../_components/catalog-list-ui";
import { UserHome } from "../_components/user-home";
import { Suspense } from "react";

export default function UserPage() {
  return <Suspense fallback={<CatalogPageFallback />}><UserHome /></Suspense>;
}
