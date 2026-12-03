type Messages = { [key: string]: string | Messages };

export function messagesWithFallback(base: Messages, own: Messages): Messages {
  const merged = { ...base };
  for (const [key, value] of Object.entries(own)) {
    const fallback = base[key];
    merged[key] = typeof value === "object" && typeof fallback === "object"
      ? messagesWithFallback(fallback, value)
      : value;
  }
  return merged;
}
