export function resolveTheme(saved: string | null, dark: boolean) {
  return saved === "light" || saved === "dark" ? saved : dark ? "dark" : "light";
}

// This parser-blocking script runs in the head before any page can paint.
export const initializeTheme = `(() => {
  let saved = null;
  try { saved = localStorage.getItem("mcmods-theme"); } catch {}
  const theme = (${resolveTheme.toString()})(saved, matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", theme === "dark");
})();`;
