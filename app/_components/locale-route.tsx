"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { RouteBundleContext } from "../_lib/i18n-provider";
import { bundleForPath, type MessageBundle } from "../_lib/route-messages.mts";

export function LocaleRoute({ initial, children }: { initial: MessageBundle; children: React.ReactNode }) {
  const current = bundleForPath(usePathname(), useSearchParams().has("editor"));
  return <RouteBundleContext value={{ current, initial }}>{children}</RouteBundleContext>;
}
