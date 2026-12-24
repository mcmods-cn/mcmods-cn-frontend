import { metadataMessages } from "../../_lib/page-metadata";
import type { Metadata } from "next";
import { LogShareTool } from "../../_components/log-share-tool";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await metadataMessages()).label("logShare.tool.title"), robots: { index: false, follow: false } };
}

export default function LogShareToolPage() { return <LogShareTool />; }
