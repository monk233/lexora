/**
 * Existing frames follow the Windows colour scheme through
 * `prefers-color-scheme`. Rare UI and the Lexora tokens switch on
 * `data-theme="dark"`, so mirror the media query onto the document.
 */
export function initSystemTheme(): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => undefined;
  }
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    document.documentElement.dataset.theme = media.matches ? "dark" : "light";
  };
  apply();
  media.addEventListener?.("change", apply);
  return () => media.removeEventListener?.("change", apply);
}
