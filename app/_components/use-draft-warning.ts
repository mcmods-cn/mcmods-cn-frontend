"use client";

import { useEffect } from "react";
import { useI18n } from "../_lib/i18n-provider";

// Keep private drafts in the owning React session. A document can contain
// several open composers, so ask only once for a single navigation.
const checked = new WeakSet<MouseEvent>();

export function useDraftWarning(dirty: boolean) {
  const { t } = useI18n();
  useEffect(() => {
    if (!dirty) return;
    function leave(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    function navigate(event: MouseEvent) {
      if (event.defaultPrevented || checked.has(event) || event.button !== 0 ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
      const destination = new URL(link.href, location.href);
      // Native unload covers external links. In-page filters and section links
      // leave the composer mounted and keep the draft.
      if (destination.origin !== location.origin || destination.pathname === location.pathname) return;
      checked.add(event);
      if (!window.confirm(t("common.discardChangesConfirm"))) event.preventDefault();
    }
    window.addEventListener("beforeunload", leave);
    document.addEventListener("click", navigate, true);
    return () => {
      window.removeEventListener("beforeunload", leave);
      document.removeEventListener("click", navigate, true);
    };
  }, [dirty, t]);
}
