"use client";

import { useLayoutEffect, useRef } from "react";
import { useI18n } from "../_lib/i18n-provider";

const owners = new Set<{ message: () => string; retainOnSearch: boolean }>();

// One listener set per window, even with multiple dirty composers. A modal or
// Activity disconnect unregisters its owner without persisting private text.
function guardNavigation() {
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  let previous = location.href;
  let approved = "";
  let expires = 0;
  function confirm(to: string) {
    const destination = new URL(to, location.href);
    const current = new URL(previous);
    // Locale tabs only switch the visible fields of the same multilingual draft.
    const editor = new URL(destination);
    editor.searchParams.delete("editLocale");
    current.searchParams.delete("editLocale");
    if (destination.origin !== current.origin ||
        (destination.pathname === current.pathname && editor.search === current.search)) return true;
    if (approved === destination.href) return true;
    // Search changes inside the inbox keep every conversation mounted in its draft map.
    const owner = [...owners].find(owner => destination.pathname !== current.pathname || !owner.retainOnSearch);
    const message = owner?.message();
    if (message && !window.confirm(message)) return false;
    approved = destination.href;
    clearTimeout(expires);
    expires = window.setTimeout(() => { approved = ""; }, 3000);
    return true;
  }
  function leave(event: BeforeUnloadEvent) {
    if (approved) return;
    event.preventDefault();
    event.returnValue = true;
  }
  function click(event: MouseEvent) {
    if (event.defaultPrevented || event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
    if (!confirm(link.href)) { event.preventDefault(); event.stopPropagation(); }
  }
  function navigate(event: Event) {
    const { destination, hashChange } = event as Event & { destination: { url: string; sameDocument: boolean }; hashChange: boolean };
    if (event.defaultPrevented || hashChange || !destination.sameDocument || !event.cancelable) return;
    if (!confirm(destination.url)) event.preventDefault();
  }
  function committed() {
    previous = location.href;
    approved = "";
  }
  function traverse(event: PopStateEvent) {
    if (!confirm(location.href)) {
      event.stopImmediatePropagation();
      history.pushState(null, "", previous);
    } else committed();
  }
  window.addEventListener("beforeunload", leave);
  window.addEventListener("popstate", traverse, true);
  document.addEventListener("click", click, true);
  navigation?.addEventListener("navigate", navigate);
  navigation?.addEventListener("currententrychange", committed);
  return () => {
    clearTimeout(expires);
    window.removeEventListener("beforeunload", leave);
    window.removeEventListener("popstate", traverse, true);
    document.removeEventListener("click", click, true);
    navigation?.removeEventListener("navigate", navigate);
    navigation?.removeEventListener("currententrychange", committed);
  };
}

let release: (() => void) | undefined;
export function useDraftWarning(dirty: boolean, retainOnSearch = false) {
  const { t } = useI18n();
  const unregister = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    if (!dirty) return;
    const owner = { message: () => t("common.discardChangesConfirm"), retainOnSearch };
    owners.add(owner);
    release ??= guardNavigation();
    unregister.current = () => {
      owners.delete(owner);
      if (!owners.size) { release?.(); release = undefined; }
    };
    return unregister.current;
  }, [dirty, retainOnSearch, t]);
  // Release this owner synchronously before a receipt redirects the current page.
  return () => unregister.current();
}
