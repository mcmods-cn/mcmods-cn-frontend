import { loadLocaleDictionary } from "../../../../_lib/locale-dictionaries.mts";
import { normalizeUILocale } from "../../../../_lib/ui-locale.mts";
import { messageBundles, projectMessages, type MessageBundle } from "../../../../_lib/route-messages.mts";

export async function GET(_request: Request, context: { params: Promise<{ locale: string; bundle: string }> }) {
  const { locale, bundle } = await context.params;
  const code = normalizeUILocale(locale);
  if (!code || code !== locale || !Object.hasOwn(messageBundles, bundle)) return new Response(null, { status: 404 });
  const dictionary = await loadLocaleDictionary(code);
  return Response.json(projectMessages(dictionary.default, bundle as MessageBundle), {
    headers: { "Cache-Control": "public, max-age=0, must-revalidate", "X-Content-Type-Options": "nosniff" },
  });
}
