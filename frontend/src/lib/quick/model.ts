import { LANGUAGES } from "@/lib/i18n/languages";

export const MAX_CHARS = 20000;
export const MAX_HISTORY = 500;
export const QUICK_WIDTH = 900;
export const MIN_WINDOW_HEIGHT = 420;
export const MAX_WINDOW_HEIGHT = 760;
export const WINDOW_SCREEN_MARGIN = 80;

/** Extra common source languages beyond the 38 target languages. */
export const EXTRA_SOURCE_LANGS = [
  "sv",
  "no",
  "da",
  "fi",
  "el",
  "hu",
  "ro",
  "sk",
  "sl",
  "hr",
  "sr",
  "lt",
  "lv",
  "et",
  "is",
  "bg",
  "be",
  "az",
  "uz",
  "ka",
  "hy",
  "sq",
  "ca",
  "cy",
  "ga",
  "mt",
  "af",
  "sw",
] as const;

export interface LanguageOption {
  value: string;
  label: string;
}

export interface QuickConfig {
  enabled: boolean;
  hotkey: string;
  sourceLang: string;
  targetLang: string;
  prompt: string;
  wordLookupPrompt?: string;
  pinned: boolean;
}

export interface QuickHistoryEntry {
  id: string;
  source: string;
  target: string;
  sourceLang?: string;
  targetLang?: string;
  createdAt?: number;
  elapsedMs?: number;
}

export interface QuickReadyResult {
  ok: boolean;
  error?: string;
  hint?: string;
  locale?: string;
  quick?: Partial<QuickConfig>;
  promptDefault?: string;
}

export interface QuickStreamEvent {
  requestId?: string;
  type?: string;
  text?: string;
  elapsedMs?: number;
  message?: string;
  hint?: string;
}

export interface QuickLocalePayload {
  locale?: string;
}

export interface QuickResult {
  ok: boolean;
  error?: string;
  hint?: string;
  [key: string]: unknown;
}

export interface QuickApi {
  ready(): Promise<QuickReadyResult>;
  hide(): Promise<QuickResult>;
  pin(pinned: boolean): Promise<QuickResult>;
  setTargetLang(targetLang: string): Promise<QuickResult>;
  setSourceLang(sourceLang: string): Promise<QuickResult>;
  translate(
    requestId: string,
    text: string,
    targetLang: string,
    sourceLang: string
  ): Promise<QuickResult>;
  abortTranslate(requestId: string): Promise<QuickResult>;
  historyList(): Promise<QuickResult>;
  historyDelete(id: string): Promise<QuickResult>;
  historyClear(): Promise<QuickResult>;
  copy(text: string): Promise<QuickResult>;
  resize(width: number, height: number): Promise<QuickResult>;
  dragPanel(dx: number, dy: number): Promise<QuickResult>;
  onTranslateEvent(callback: (event: QuickStreamEvent) => void): () => void;
  onShow(callback: (payload: unknown) => void): () => void;
  onLocale(callback: (payload: QuickLocalePayload | string) => void): () => void;
}

export const DEFAULT_QUICK_CONFIG: QuickConfig = {
  enabled: true,
  hotkey: "Alt+Space",
  sourceLang: "auto",
  targetLang: "auto",
  prompt: "",
  wordLookupPrompt: "",
  pinned: false,
};

type Translate = (key: string, params?: Record<string, string | number>) => string;

/** Resolve `language.<code>` in the active pack with legacy fallbacks. */
export function languageName(t: Translate, raw: unknown, fallback?: string): string {
  const code = String(raw == null ? "" : raw).trim();
  if (!code) return "";
  const key = `language.${code.toLowerCase()}`;
  const value = t(key);
  if (value !== key) return value;
  const base = LANGUAGES.find((language) => language.value === code.toLowerCase())?.label;
  return fallback ?? base ?? code;
}

export function translateLabel(t: Translate, key: string): string {
  const value = t(key);
  return value === key ? key.split(".").pop() || key : value;
}

/** auto + the 38 project languages + the extra common source codes, deduped. */
export function buildSourceLanguages(t: Translate): LanguageOption[] {
  const result: LanguageOption[] = [{ value: "auto", label: translateLabel(t, "quick.lang.auto") }];
  const seen = new Set(["auto"]);
  for (const language of LANGUAGES) {
    if (!language.value || seen.has(language.value)) continue;
    seen.add(language.value);
    result.push({ value: language.value, label: languageName(t, language.value, language.label) });
  }
  for (const code of EXTRA_SOURCE_LANGS) {
    if (seen.has(code)) continue;
    seen.add(code);
    result.push({ value: code, label: languageName(t, code) });
  }
  return result;
}

export function normalizeSourceLang(raw: unknown, sourceLanguages: readonly LanguageOption[]): string {
  const value = String(raw == null ? "" : raw).trim();
  if (!value) return "auto";
  return sourceLanguages.some((language) => language.value === value) ? value : "auto";
}

export function normalizeTargetLang(raw: unknown): string {
  const value = String(raw == null ? "" : raw).trim().toLowerCase();
  if (value === "auto") return "auto";
  return LANGUAGES.some((language) => language.value === value) ? value : "auto";
}

/** Count Unicode code points like Rust's `chars().count()`. */
export function countChars(text: unknown): number {
  if (text === null || text === undefined) return 0;
  return Array.from(String(text)).length;
}

/** Mirrors Rust `quicktranslate::detect_source_lang`'s script heuristic. */
export function detectSourceLang(text: unknown): string {
  const value = String(text == null ? "" : text);
  if (/[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/.test(value)) return "ja";
  if (/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(value)) return "zh";
  if (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/.test(value)) return "ko";
  if (/[\u0400-\u04ff]/.test(value)) return "ru";
  if (/[\u0600-\u06ff\u0750-\u077f]/.test(value)) return "ar";
  if (/[\u0e00-\u0e7f]/.test(value)) return "th";
  if (/[\u0900-\u097f]/.test(value)) return "hi";
  if (/[\u0590-\u05ff]/.test(value)) return "he";
  return "en";
}

/** Target shown while quick/panel target is in automatic mode. */
export function resolveAutoTargetLang(text: unknown, locale: string): string {
  const ui = locale === "en" ? "en" : "zh";
  return detectSourceLang(text) === ui ? "en" : ui;
}

export function filterHistory(
  entries: readonly QuickHistoryEntry[] | unknown,
  query: unknown
): QuickHistoryEntry[] {
  const list = Array.isArray(entries) ? (entries as unknown[]) : [];
  const needle = String(query == null ? "" : query).trim().toLowerCase();
  const valid = list.filter(
    (entry): entry is QuickHistoryEntry => !!entry && typeof entry === "object"
  );
  if (!needle) return valid.slice();
  return valid.filter((entry) => {
    const source = String(entry.source == null ? "" : entry.source).toLowerCase();
    const target = String(entry.target == null ? "" : entry.target).toLowerCase();
    return source.includes(needle) || target.includes(needle);
  });
}

/** "1.1 秒" / "1.1s", or an em dash for missing/zero/negative values. */
export function formatElapsed(milliseconds: unknown, t: Translate): string {
  if (milliseconds === null || milliseconds === undefined || milliseconds === "") return "—";
  const value = Number(milliseconds);
  if (!Number.isFinite(value) || value <= 0) return "—";
  return t("quick.elapsedSeconds", { seconds: (value / 1000).toFixed(1) });
}

export function formatElapsedText(milliseconds: unknown, t: Translate): string {
  if (milliseconds === null || milliseconds === undefined || milliseconds === "") {
    return t("quick.elapsedNone");
  }
  const value = Number(milliseconds);
  if (!Number.isFinite(value) || value <= 0) return t("quick.elapsedNone");
  return t("quick.elapsed", { time: formatElapsed(value, t) });
}

/** Local history timestamp, 2026/11/02 10:15. */
export function formatHistoryTime(milliseconds: unknown): string {
  const value = Number(milliseconds);
  if (!Number.isFinite(value) || value <= 0) return "";
  const date = new Date(value);
  const pad = (number: number) => (number < 10 ? `0${number}` : String(number));
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function makeRequestId(): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `quick-${Date.now().toString(36)}-${`000000${random}`.slice(-6)}`;
}

/** trim + truncate to the backend limit in code points. */
export function normalizeInput(text: unknown): string {
  const value = String(text == null ? "" : text).trim();
  const chars = Array.from(value);
  return chars.length > MAX_CHARS ? chars.slice(0, MAX_CHARS).join("") : value;
}

export function sourceLanguageLabel(
  t: Translate,
  raw: unknown,
  sourceLanguages: readonly LanguageOption[]
): string {
  const value = String(raw == null ? "" : raw).trim();
  if (!value || value === "auto") return "";
  if (sourceLanguages.some((language) => language.value === value)) {
    return languageName(t, value);
  }
  return value.toUpperCase();
}

export function singleLine(text: unknown, emptyLabel: string): string {
  let value = String(text == null ? "" : text)
    .replace(/\s+/g, " ")
    .trim();
  if (value.length > 120) value = `${value.slice(0, 120)}…`;
  return value || emptyLabel;
}

export function historyMeta(
  entry: QuickHistoryEntry,
  t: Translate,
  sourceLanguages: readonly LanguageOption[]
): string {
  if (!entry || typeof entry !== "object") return "";
  const parts: string[] = [];
  const time = formatHistoryTime(entry.createdAt);
  if (time) parts.push(time);
  const from = sourceLanguageLabel(t, entry.sourceLang, sourceLanguages);
  const to = entry.targetLang ? languageName(t, entry.targetLang) : "";
  if (from && to) parts.push(`${from} → ${to}`);
  else if (to) parts.push(to);
  return parts.join(" · ");
}
