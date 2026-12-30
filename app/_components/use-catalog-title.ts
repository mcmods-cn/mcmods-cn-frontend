"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { useI18n } from "../_lib/i18n-provider";
import { catalogSections } from "../_lib/project-catalog.mts";
import { brandedTitle, normalizeMetadataSiteName } from "../_lib/site-brand-metadata.mts";
import { useSiteBrand } from "./site-brand-provider";

// The root layout's request metadata does not rerun on a client language change.
export function useCatalogTitle(projectName?: string) {
  const { siteName } = useSiteBrand();
  const { t } = useI18n();
  const section = catalogSections.get(usePathname().split("/")[1]);
  const title = projectName?.trim() || (section && t(section));
  useEffect(() => {
    if (title) document.title = brandedTitle(normalizeMetadataSiteName(siteName), title).default;
  }, [siteName, title]);
}
