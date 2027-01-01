"use client";

import dynamic from "next/dynamic";
import { useI18n } from "../_lib/i18n-provider";
export type { sourceLineAttributes } from "./markdown-document";

export type MarkdownRendererProps = {
  markdown: string;
  emptyText: string;
  referencePath?: readonly string[];
  commentFloorLinks?: boolean;
  documentOutline?: {
    anchors: ReadonlyMap<string, string>;
    onChange: (items: Array<{ id: string; text: string }>) => void;
  };
};

const RichDocument = dynamic(() => import("./markdown-document").then(module => module.MarkdownRenderer), {
  loading: () => <div aria-hidden="true" className="ui-skeleton h-24" />,
});

export function MarkdownRenderer(props: MarkdownRendererProps) {
  const { t } = useI18n();
  if (typeof props.markdown !== "string") return <p role="alert">{t("common.loadFailed")}</p>;
  if (!props.markdown.trim()) return <p className="text-[var(--muted)]">{props.emptyText}</p>;
  return <RichDocument {...props} />;
}
