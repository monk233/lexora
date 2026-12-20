import type { Locale } from "@/lib/i18n";

/** Best-effort UI locale for the standalone recording windows. The settings
 * window has the persisted app locale; these helper windows start before (or
 * without) settings state, so they follow the OS/webview language the same way
 * the quick-chat window does. `initialLocale` lets tests pin the catalog. */
export function guessRecordLocale(): Locale {
  try {
    const raw =
      (typeof navigator !== "undefined" && (navigator.language || "zh")) || "zh";
    return raw.toLowerCase().startsWith("zh") ? "zh" : "en";
  } catch {
    return "zh";
  }
}
