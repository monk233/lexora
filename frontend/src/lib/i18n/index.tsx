/* React i18n runtime for the frontend windows.
 *
 * Ported from web/shared/i18n.js and web/shared/lang.js. Message catalogs live
 * in ./messages and target languages in ./languages.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import { MESSAGES, type MessageCatalog, type MessageLocale } from "./messages";

export type Locale = "zh" | "en";
export type TranslateParams = Record<string, unknown>;
export type TranslateFunction = (key: string, params?: TranslateParams) => string;

export interface I18nValue {
  locale: Locale;
  t: TranslateFunction;
}

export interface I18nProviderProps {
  locale: Locale | string;
  children: ReactNode;
}

/* zh* -> zh, en* -> en, anything else falls back to en. */
export function normalizeLocale(value: unknown): Locale {
  const raw = String(value == null ? "" : value)
    .trim()
    .toLowerCase();
  if (raw.indexOf("zh") === 0) {
    return "zh";
  }
  if (raw.indexOf("en") === 0) {
    return "en";
  }
  return "en";
}

function lookup(locale: MessageLocale, key: string): string | undefined {
  const messages: MessageCatalog = MESSAGES[locale];
  return Object.prototype.hasOwnProperty.call(messages, key) ? messages[key] : undefined;
}

function interpolate(text: string, params?: TranslateParams): string {
  if (!params) {
    return text;
  }
  return text.replace(/\{([a-zA-Z0-9_]+)\}/g, function (match, name: string) {
    return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match;
  });
}

/* Current locale first, then English, then the key itself. */
export function translate(locale: Locale | string, key: string, params?: TranslateParams): string {
  const target = normalizeLocale(locale);
  let text = lookup(target, key);
  if (text === undefined) {
    text = lookup("en", key);
  }
  if (text === undefined) {
    return String(key);
  }
  return interpolate(String(text), params);
}

export function languageLabel(locale: Locale | string, code: string | null | undefined): string {
  const raw = String(code == null ? "" : code).trim();
  if (!raw) {
    return "";
  }
  const key = "language." + raw.toLowerCase();
  const text = translate(locale, key);
  if (text !== key) {
    return text;
  }
  return raw;
}

const I18nContext = createContext<I18nValue>({
  locale: "en",
  t: (key, params) => translate("en", key, params),
});

export function I18nProvider({ locale, children }: I18nProviderProps) {
  const normalized = normalizeLocale(locale);
  const t = useCallback<TranslateFunction>(
    (key, params) => translate(normalized, key, params),
    [normalized]
  );
  const value = useMemo<I18nValue>(() => ({ locale: normalized, t }), [normalized, t]);

  useEffect(() => {
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.lang = normalized === "zh" ? "zh-CN" : "en";
    }
  }, [normalized]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
