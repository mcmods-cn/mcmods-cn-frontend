import { metadataMessages } from "../../../_lib/page-metadata";
import type { Metadata } from "next";
import { LogShareViewer } from "../../../_components/log-share-viewer";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await metadataMessages()).label("logShare.fallbackTitle"), robots: { index: false, follow: false, nocache: true } };
}

export default async function LogSharePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <LogShareViewer code={code} />;
}
