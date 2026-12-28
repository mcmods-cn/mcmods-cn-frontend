import type { Metadata } from "next";
import { MissingDocument } from "./_components/missing-page";
import { metadataMessages } from "./_lib/page-metadata";

export async function generateMetadata(): Promise<Metadata> {
  const { label } = await metadataMessages();
  return {
    title: "404 · " + label("common.pageMissing"),
    description: label("missingScene.description"),
    robots: { index: false, follow: false },
  };
}

export default function NotFound() {
  return <MissingDocument />;
}
