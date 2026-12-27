export const filingFields = ["icpNumber", "icpUrl", "publicSecurityNumber", "publicSecurityUrl"] as const;
export type FilingField = typeof filingFields[number];
export type SiteFilings = Record<FilingField, string>;
export const filingDefaults = {
  icpUrl: "https://beian.miit.gov.cn/",
  publicSecurityUrl: "https://beian.mps.gov.cn/",
};

export function readFilings(value: Partial<SiteFilings>): SiteFilings {
  const text = (key: FilingField) => typeof value[key] === "string" ? value[key].trim() : "";
  return {
    icpNumber: text("icpNumber"), icpUrl: text("icpUrl"),
    publicSecurityNumber: text("publicSecurityNumber"), publicSecurityUrl: text("publicSecurityUrl"),
  };
}

// Validate the original authority before URL can repair slashes, drop controls,
// convert Unicode hostnames or reinterpret abbreviated and octal IPv4 addresses.
export function validFilingURL(input: string) {
  const value = input.trim();
  if (/\p{Cc}/u.test(input) || /[\s\\<>"]/.test(value) || new TextEncoder().encode(value).length > 2048) return false;
  const parts = /^https:\/\/(\[[0-9A-Fa-f:.]+\]|[a-zA-Z0-9.-]+)(?::(\d+))?(?:[/?#]|$)/.exec(value);
  if (!parts || (parts[2] && Number(parts[2]) === 0)) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || /\p{Cc}/u.test(decodeURIComponent(value))) return false;
    const host = parts[1];
    if (host.startsWith("[")) return url.hostname.startsWith("[");
    return host.length <= 253 && host.toLowerCase() === url.hostname &&
      host.split(".").every(label => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  } catch {
    return false;
  }
}

export function invalidFilingField(values: SiteFilings) {
  return filingFields.find(key => {
    const value = values[key];
    return key.endsWith("Url")
      ? !!value.trim() && !validFilingURL(value)
      : [...value.trim()].length > 128 || /\p{Cc}/u.test(value.trim());
  });
}
