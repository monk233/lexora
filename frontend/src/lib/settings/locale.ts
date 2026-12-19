/* Locale resolution for the settings window.
 *
 * `state.app.locale` is the backend-resolved effective locale (zh|en) for
 * `app.language=system`; an explicit zh/en setting applies immediately, which
 * also makes the optimistic language switch localize before the backend
 * broadcast arrives. If the save fails the state rollback restores the old
 * language automatically.
 */
import { normalizeLocale, type Locale } from "@/lib/i18n";

import type { StatePayload } from "./types";

export function guessSettingsLocale(): Locale {
  if (typeof navigator !== "undefined") {
    const language = navigator.languages?.[0] ?? navigator.language;
    if (language) return normalizeLocale(language);
  }
  if (typeof document !== "undefined" && document.documentElement.lang) {
    return normalizeLocale(document.documentElement.lang);
  }
  return "en";
}

export function effectiveSettingsLocale(
  state: StatePayload | null,
  initialLocale?: Locale
): Locale {
  if (!state) return initialLocale ?? guessSettingsLocale();
  const setting = state.settings?.app?.language;
  if (setting === "zh" || setting === "en") return setting;
  return normalizeLocale(state.app?.locale || initialLocale || "en");
}

/** Locale for non-React callbacks (toasts, event handlers). */
export function currentSettingsLocale(
  stateRef: { current: StatePayload | null },
  initialLocale?: Locale
): Locale {
  return effectiveSettingsLocale(stateRef.current, initialLocale);
}
