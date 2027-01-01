import { Suspense } from "react";
import { ReleaseManager } from "../../_components/release-manager";

export const metadata = { robots: { index: false, follow: false } };

export default function FilesPage() {
  return <Suspense><ReleaseManager /></Suspense>;
}
