/* Theme application for the settings window.
 *
 * `app.theme` accepts system | light | dark (Rust normalizes invalid values to
 * system). The active choice drives `data-theme` on <html>, which both Rare UI
 * and the Lexora token layer consume. Before the first state arrives the entry
 * follows the Windows colour scheme; once state arrives the saved choice wins.
 */
import type { ThemeSetting } from "./types";
import { applyTasteTheme, initTasteTheme } from "@/lib/taste/theme";

export function normalizeTheme(value: unknown): ThemeSetting {
  const raw = String(value ?? "");
  return raw === "light" || raw === "dark" ? raw : "system";
}

function matchMediaDark(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return null;
  }
  return window.matchMedia("(prefers-color-scheme: dark)");
}

export function applyTheme(theme: ThemeSetting): void {
  if (typeof document === "undefined" || !document.documentElement) return;
  if (theme === "light" || theme === "dark") {
    document.documentElement.dataset.theme = theme;
    applyTasteTheme();
    return;
  }
  const media = matchMediaDark();
  document.documentElement.dataset.theme = media?.matches ? "dark" : "light";
  applyTasteTheme();
}

/** Apply a theme and, for `system`, track later OS scheme changes. Returns a
 * disposer that removes the media listener. */
export function watchTheme(theme: ThemeSetting): () => void {
  initTasteTheme();
  applyTheme(theme);
  if (theme !== "system") return () => undefined;
  const media = matchMediaDark();
  if (!media) return () => undefined;
  const onChange = () => applyTheme("system");
  media.addEventListener?.("change", onChange);
  return () => media.removeEventListener?.("change", onChange);
}
