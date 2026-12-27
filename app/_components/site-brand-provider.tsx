"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { safeSiteLogoURL } from "../_lib/site-logo-url.mts";
import { apiRequest } from "../_lib/api";

export type SiteBrand = {
  siteName: string;
  logoUrl: string;
  revision?: number;
};

const defaultSiteBrand: SiteBrand = { siteName: "Mcmods-cn", logoUrl: "" };
const SiteBrandContext = createContext<SiteBrand>(defaultSiteBrand);

export function SiteBrandProvider({ children, initial }: { children: React.ReactNode; initial?: SiteBrand }) {
  const router = useRouter();
  const [brand, setBrand] = useState(() => initial ? normalizeSiteBrand(initial) : defaultSiteBrand);
  const hasInitial = !!initial;
  useEffect(() => {
    if (!initial?.revision) return;
    queueMicrotask(() => setBrand(current => (current.revision ?? 0) >= initial.revision! ? current : normalizeSiteBrand(initial)));
  }, [initial]);
  useEffect(() => {
    let pending: AbortController | undefined;
    function load() {
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      void apiRequest<Partial<SiteBrand>>("/api/v1/site/config", { cache: "no-store", signal: controller.signal })
        .then((value) => {
          // A router refresh can deliver a newer revision while the read is in flight.
          if (!controller.signal.aborted) setBrand(current =>
            (value.revision ?? 0) < (current.revision ?? 0) ? current : normalizeSiteBrand(value));
        })
        .catch(() => {
          // Keep the last valid branding during an outage.
        });
    }
    function refreshBrand() {
      load();
      router.refresh();
    }
    if (!hasInitial) load();
    window.addEventListener("mcmods-site-brand-change", refreshBrand);
    return () => {
      pending?.abort();
      window.removeEventListener("mcmods-site-brand-change", refreshBrand);
    };
  }, [router, hasInitial]);

  return <SiteBrandContext.Provider value={brand}>{children}</SiteBrandContext.Provider>;
}

export function useSiteBrand() {
  return useContext(SiteBrandContext);
}

function normalizeSiteBrand(value: Partial<SiteBrand>): SiteBrand {
  const siteName = typeof value.siteName === "string" && value.siteName.trim() ? value.siteName.trim() : defaultSiteBrand.siteName;
  const logoUrl = safeSiteLogoURL(value.logoUrl);
  return { siteName, logoUrl, revision: value.revision };
}
