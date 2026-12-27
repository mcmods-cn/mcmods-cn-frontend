import { safeSiteLogoURL } from "./_lib/site-logo-url.mts";
import { pageMetadata } from "./_lib/page-metadata";
import { cache } from "react";
import type { Metadata, Viewport } from "next";
import { LocaleRoute } from "./_components/locale-route";
import { bundleForPath, projectMessages } from "./_lib/route-messages.mts";
import { cookies, headers } from "next/headers";
import "./globals.css";
import { initializeTheme } from "./_lib/theme.mts";
import { ThemeProvider } from "./_components/theme-provider";
import { SiteShell } from "./_components/site-shell";
import { loadLocaleDictionary } from "./_lib/locale-dictionaries.mts";
import { I18nProvider } from "./_lib/i18n-provider";
import { IconfontLoader } from "./_components/iconfont";
import { SiteBrandProvider } from "./_components/site-brand-provider";
import { resolveIconfontConfig } from "./_lib/iconfont-url.mts";
import { loadPublicBrand, normalizeMetadataSiteName } from "./_lib/site-brand-metadata.mts";
import { defaultUILocale, normalizeUILocale, uiLocaleCookieName } from "./_lib/ui-locale.mts";

import { serverAPIURL } from "./_lib/server-api-url";

// Nonces and the initial dictionary belong to the current request only.
export const dynamic = "force-dynamic";

export const viewport: Viewport = { colorScheme: "light dark", viewportFit: "cover" };

const requestBrand = cache(() => loadPublicBrand(serverAPIURL));

export async function generateMetadata(): Promise<Metadata> {
  const brandRequest = requestBrand();
  const [brand, metadata] = await Promise.all([
    brandRequest, pageMetadata(brandRequest.then(value => normalizeMetadataSiteName(value?.siteName))),
  ]);
  const logo = safeSiteLogoURL(brand?.logoUrl);
  return {
    ...metadata,
    icons: { icon: logo || { url: "/favicon.svg", type: "image/svg+xml", sizes: "any" } },
  };
}

const iconfontConfig = resolveIconfontConfig(
  process.env.NEXT_PUBLIC_ICONFONT_SYMBOL_URL,
  process.env.NEXT_PUBLIC_ICONFONT_SYMBOL_INTEGRITY,
);

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const brandRequest = requestBrand();
  const [cookieStore, request] = await Promise.all([cookies(), headers()]);
  const initialLocale = normalizeUILocale(cookieStore.get(uiLocaleCookieName)?.value) ?? defaultUILocale;
  const bundle = bundleForPath(request.get("x-site-path") ?? "/", request.get("x-site-editor") === "1");
  const [dictionary, brand] = await Promise.all([loadLocaleDictionary(initialLocale), brandRequest]);
  const initialMessages = projectMessages(dictionary.default, bundle);
  return (
    <html lang={initialLocale} dir="ltr" className="h-full" suppressHydrationWarning>
      <head><script nonce={request.get("x-nonce") ?? undefined} dangerouslySetInnerHTML={{ __html: initializeTheme }} /></head>
      <body className="min-h-full font-sans antialiased">
        <IconfontLoader symbolUrl={iconfontConfig?.symbolUrl} integrity={iconfontConfig?.integrity} />
        <ThemeProvider>
          <LocaleRoute initial={bundle}>
            <I18nProvider initialLocale={initialLocale} initialMessages={initialMessages}>
              <SiteBrandProvider initial={brand}><SiteShell>{children}</SiteShell></SiteBrandProvider>
            </I18nProvider>
          </LocaleRoute>
        </ThemeProvider>
      </body>
    </html>
  );
}
