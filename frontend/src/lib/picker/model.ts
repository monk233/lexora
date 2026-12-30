/* Picker window pure model, constants and helpers (R2 P3).
 *
 * Ported from web/picker.js, web/shared/constants.js and web/shared/lang.js.
 * Everything here is DOM-free and receives an injected translate function so
 * the controller and tests use the exact legacy wording and ordering.
 */
import type { TranslateFunction } from "@/lib/i18n";
import { LANGUAGES } from "@/lib/i18n/languages";
import { detectSourceLang } from "@/lib/quick/model";

export type PickerSurface = "panel" | "toolbar";
export type PickerLocale = "zh" | "en";
export type PickerPanelMode = "auto" | "scroll";
export type ImageAction = "ocr" | "translate" | "explain" | "custom";
export type PickerStreamKind = "translate" | "polish" | "assist" | "custom" | "image" | "followup";

export interface PickerResult {
  ok: boolean;
  error?: string;
  hint?: string;
  pinned?: boolean;
  requestId?: string;
  suggestions?: unknown[];
  [key: string]: unknown;
}

export interface PickerCustomSkill {
  id: string;
  label: string;
  icon: string;
  kind: "text" | "image";
}

export interface PickerSkillMeta {
  id: string;
  label: string;
  description: string;
  icon: string;
  kind: "text" | "image";
  builtin: boolean;
}

export interface PickerConfig {
  skills?: unknown;
  captureSkills?: unknown;
  customSkills?: unknown;
  compact?: unknown;
  defaultTargetLang?: unknown;
  searchEngine?: unknown;
  suggestionsAvailable?: unknown;
  panelMode?: unknown;
  panelPinned?: unknown;
  locale?: unknown;
  [key: string]: unknown;
}

export interface PickerDataPayload {
  text?: unknown;
  programName?: unknown;
  config?: PickerConfig | null;
  app?: { locale?: unknown } | null;
  [key: string]: unknown;
}

export interface PickerImagePayload {
  requestId?: unknown;
  action?: unknown;
  skillId?: unknown;
  label?: unknown;
  targetLang?: unknown;
  clipboard?: unknown;
  hint?: unknown;
  [key: string]: unknown;
}

export interface PickerImage {
  requestId: string;
  action: ImageAction;
  skillId: string;
  label: string;
  targetLang: string;
  clipboard: boolean;
  hint: string;
  /* Optional recognised text (used only as suggestion-prefetch context). */
  ocrText?: string;
  cachedText?: string;
  sourceText?: string;
  text?: string;
}

export interface PickerStreamEvent {
  requestId?: unknown;
  type?: unknown;
  text?: unknown;
  message?: unknown;
  hint?: unknown;
  targetLang?: unknown;
  [key: string]: unknown;
}

export interface PickerFollowupHistoryEntry {
  question: string;
  answer: string;
}

export interface PickerFollowupTurn extends PickerFollowupHistoryEntry {
  id: string;
}

/**
 * The legacy `window.pickerAPI` surface used by the new renderer. The real
 * adapter lives in ./api.ts and calls the same Tauri commands/events; tests
 * inject a fake implementation.
 */
export interface PickerApi {
  surface?: PickerSurface;
  live?: boolean;
  ready(): Promise<PickerResult>;
  onData(callback: (payload: PickerDataPayload) => void): () => void;
  onHidden(callback: () => void): () => void;
  onRunSkill(callback: (payload: { skill?: unknown } | null) => void): () => void;
  onImage(callback: (payload: PickerImagePayload) => void): () => void;
  onTranslateEvent(callback: (event: PickerStreamEvent) => void): () => void;
  close(): Promise<PickerResult>;
  pin(pinned: boolean, remember?: boolean): Promise<PickerResult>;
  panelState(open: boolean): Promise<PickerResult>;
  activate(active: boolean): Promise<PickerResult>;
  resize(width: number, height: number): Promise<PickerResult>;
  runToolbarSkill(skill: string): Promise<PickerResult>;
  copy(text: string): Promise<PickerResult>;
  openSettings(): Promise<PickerResult>;
  translate(requestId: string, text: string, targetLang: string): Promise<PickerResult>;
  abortTranslate(requestId: string): Promise<PickerResult>;
  assist(requestId: string, action: string, text: string): Promise<PickerResult>;
  customSkill(
    requestId: string,
    skillId: string,
    text: string,
    programName: string
  ): Promise<PickerResult>;
  polish(requestId: string, text: string): Promise<PickerResult>;
  followup(
    requestId: string,
    text: string,
    previousAnswer: string,
    question: string,
    history: PickerFollowupHistoryEntry[]
  ): Promise<PickerResult>;
  captureRetry(requestId: string, targetLang: string): Promise<PickerResult>;
  captureSwitchSkill?(
    requestId: string,
    action: ImageAction,
    skillId: string,
    targetLang: string
  ): Promise<PickerResult>;
  captureFollowup(
    requestId: string,
    question: string,
    previousAnswer: string,
    history: PickerFollowupHistoryEntry[]
  ): Promise<PickerResult>;
  openExternal(url: string): Promise<PickerResult>;
  cancelFollowups(requestId: string): Promise<PickerResult>;
  generateFollowups(
    requestId: string,
    skill: string,
    source: string,
    initialAnswer: string,
    history: PickerFollowupHistoryEntry[]
  ): Promise<PickerResult>;
  dragPanel(dx: number, dy: number): Promise<PickerResult>;
  disableInApp(programName: string): Promise<PickerResult>;
  disableTool(): Promise<PickerResult>;
  startCapture(presetSkillId: string): Promise<PickerResult>;
  updateSettings?(patch: Record<string, unknown>): Promise<PickerResult>;
}

/* ---- Constants (web/picker.js) ----------------------------------------- */

export const MAX_TOOLBAR_WIDTH = 560;
export const COMPACT_MAX_TOOLBAR_WIDTH = 420;
export const TOOLBAR_BUTTON_GAP = 2;
/** Transparent outer padding of the picker stage (left+right / top+bottom). */
export const STAGE_PADDING = 0;
export const STAGE_GAP = 6;

export const PANEL_SIZE_KEY = "lexora.panelSize";
export const PANEL_MIN_WIDTH = 360;
export const PANEL_MIN_HEIGHT = 240;
export const DEFAULT_PANEL_WIDTH = 520;
export const DEFAULT_PANEL_HEIGHT = 360;
export const AUTO_PANEL_WIDTH = 360;
export const AUTO_PANEL_MAX_HEIGHT = 760;
export const AUTO_PANEL_SCREEN_MARGIN = 80;
export const AUTO_PANEL_RESIZE_INTERVAL_MS = 200;
export const AUTO_PANEL_HEIGHT_STEP = 48;
export const FALLBACK_TARGET_LANG = "zh";
export const DEFAULT_CUSTOM_ICON = "sparkles";
export const SUGGESTION_WAIT_MS = 3000;
export const SUGGESTION_DISPATCH_DELAY_MS = 50;
export const FALLBACK_SKILLS: readonly string[] = [
  "translate",
  "summarize",
  "explain",
  "polish",
  "read",
  "copy",
  "screenshot",
  "search",
];

export const IMAGE_ACTION_LABELS: Record<ImageAction, string> = {
  ocr: "capture.ocr",
  translate: "capture.translate",
  explain: "capture.explain",
  custom: "picker.image.custom",
};

export interface BuiltinSkillSpec {
  id: string;
  label: string;
  icon: string;
  description: string;
  kind?: "image";
}

/** LP.SKILLS from web/shared/constants.js (fallback wording before i18n). */
export const BUILTIN_SKILLS: readonly BuiltinSkillSpec[] = [
  {
    id: "translate",
    label: "翻译",
    icon: "languages",
    description: "用默认目标语言翻译选中文本",
  },
  {
    id: "summarize",
    label: "总结",
    icon: "list",
    description: "用简体中文提炼选中文本的要点",
  },
  {
    id: "explain",
    label: "解释",
    icon: "lightbulb",
    description: "用简体中文解释含义、背景与关键概念",
  },
  {
    id: "polish",
    label: "润色",
    icon: "wand-sparkles",
    description: "润色选中文本，让表达更通顺自然",
  },
  { id: "read", label: "朗读", icon: "volume-2", description: "用 Windows 系统语音朗读选中文本" },
  { id: "copy", label: "复制", icon: "copy", description: "把选中文本复制到剪贴板" },
  {
    id: "screenshot",
    label: "截图",
    icon: "scan-eye",
    description: "框选屏幕区域，复制、提取文字、翻译或解释图片",
    kind: "image",
  },
  { id: "search", label: "搜索", icon: "search", description: "用所选搜索引擎搜索选中文本" },
];

export const SKILL_MAP: Record<string, BuiltinSkillSpec> = Object.fromEntries(
  BUILTIN_SKILLS.map((skill) => [skill.id, skill])
);

export const DEFAULT_SKILL_IDS: readonly string[] = BUILTIN_SKILLS.map((skill) => skill.id);

export interface SearchEngineSpec {
  value: string;
  label: string;
  url: string;
}

export const SEARCH_ENGINES: readonly SearchEngineSpec[] = [
  { value: "google", label: "Google", url: "https://www.google.com/search?q=" },
  { value: "baidu", label: "百度", url: "https://www.baidu.com/s?wd=" },
  { value: "bing", label: "Bing", url: "https://www.bing.com/search?q=" },
];

export const SEARCH_ENGINE_MAP: Record<string, SearchEngineSpec> = Object.fromEntries(
  SEARCH_ENGINES.map((engine) => [engine.value, engine])
);
export const DEFAULT_SEARCH_ENGINE = "google";

/** Legacy custom-skill icon aliases from web/shared/skill-icons.js. */
export const LEGACY_SKILL_ICON_ALIASES: Record<string, string> = {
  sparkles: "sparkles",
  wand: "wand-sparkles",
  pen: "pen-line",
  book: "book-open",
  globe: "earth",
  code: "code",
  list: "list",
  chat: "message-circle",
  lightbulb: "lightbulb",
  quote: "quote",
  briefcase: "briefcase",
  star: "star",
};

/* ---- Generic helpers ---------------------------------------------------- */

export function hasOwn(object: object | null | undefined, key: string): boolean {
  return !!object && Object.prototype.hasOwnProperty.call(object, key);
}

/** Legacy wording helper: label from `skill.<id>` or the shared fallback. */
export function skillLabel(t: TranslateFunction, id: string): string {
  const key = `skill.${id}`;
  const text = t(key);
  if (text !== key) return text;
  const meta = SKILL_MAP[id];
  return meta ? meta.label : String(id);
}

export function skillDescription(t: TranslateFunction, id: string): string {
  const key = `skill.${id}.desc`;
  const text = t(key);
  if (text !== key) return text;
  const meta = SKILL_MAP[id];
  return meta && meta.description ? meta.description : "";
}

export function isBuiltinSkill(skill: string): boolean {
  return hasOwn(SKILL_MAP, skill) || DEFAULT_SKILL_IDS.includes(skill);
}

export function defaultCustomIcon(): string {
  return DEFAULT_CUSTOM_ICON;
}

export function builtinSkillMeta(t: TranslateFunction, skill: string): PickerSkillMeta {
  const entry = SKILL_MAP[skill] || null;
  const label = skillLabel(t, skill);
  const description = skillDescription(t, skill);
  return {
    id: skill,
    label: label || (entry && entry.label) || skill,
    description: description || (entry && entry.description) || "",
    icon: (entry && entry.icon) || defaultCustomIcon(),
    kind: (entry && entry.kind) || (skill === "screenshot" ? "image" : "text"),
    builtin: true,
  };
}

export function defaultSearchEngine(): string {
  return hasOwn(SEARCH_ENGINE_MAP, DEFAULT_SEARCH_ENGINE) ? DEFAULT_SEARCH_ENGINE : "google";
}

export function normalizeSearchEngine(value: unknown): string {
  const code = String(value == null ? "" : value)
    .trim()
    .toLowerCase();
  if (code && hasOwn(SEARCH_ENGINE_MAP, code)) return code;
  return defaultSearchEngine();
}

const DIRECT_LINK_COMMON_TLDS = new Set([
  "com", "org", "net", "edu", "gov", "mil", "int", "io", "ai", "dev", "app",
  "cn", "uk", "jp", "de", "fr", "ca", "au", "ru", "kr", "tw", "hk", "sg",
  "me", "tv", "info", "biz", "co", "xyz", "top", "site", "online", "store",
  "tech", "cloud", "club", "vip", "wang", "shop", "pro", "fun", "icu", "link",
  "live", "news", "wiki", "page", "run", "gg", "fm", "ly", "im", "is", "eu",
  "nl", "se", "ch", "es", "it", "br", "in", "mx", "pl", "tr", "id", "vn",
  "th", "ph", "my", "us",
]);

const DIRECT_LINK_PATH_TLDS = new Set(["rs", "so", "sh", "to", "cc"]);

const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function isValidIpv4Host(host: string): { valid: boolean; localOrPrivate: boolean } {
  const parts = host.split(".");
  if (parts.length !== 4) return { valid: false, localOrPrivate: false };
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return { valid: false, localOrPrivate: false };
    const value = Number(part);
    if (value < 0 || value > 255) return { valid: false, localOrPrivate: false };
    nums.push(value);
  }
  const [a, b] = nums;
  const localOrPrivate =
    a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  return { valid: true, localOrPrivate };
}

function isValidPort(port: string): boolean {
  if (!/^\d{1,5}$/.test(port)) return false;
  const num = Number(port);
  return num >= 1 && num <= 65535;
}

/**
 * Returns a normalized `http://` or `https://` URL when `raw` looks like a
 * direct web link, or `null` when it should be sent to the search engine.
 */
export function resolveDirectLink(raw: string): string | null {
  let cleaned = String(raw ?? "").trim();
  if (!cleaned || /\s/.test(cleaned)) return null;

  // Strip a single matching pair of wrapper characters.
  const pairs: Array<[string, string]> = [
    ["<", ">"],
    ['"', '"'],
    ["'", "'"],
    ["(", ")"],
    ["（", "）"],
  ];
  for (const [open, close] of pairs) {
    if (cleaned.length >= 2 && cleaned.startsWith(open) && cleaned.endsWith(close)) {
      cleaned = cleaned.slice(open.length, cleaned.length - close.length).trim();
      break;
    }
  }
  cleaned = cleaned.replace(/[。，；：！？、]+$/u, "").trim();
  if (!cleaned || /\s/.test(cleaned)) return null;

  // Explicit http(s) URL.
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      const host = parsed.hostname.toLowerCase();
      if (!host) return null;
      if (host !== "localhost" && !host.includes(".") && !host.startsWith("[")) return null;
      return cleaned;
    } catch {
      return null;
    }
  }

  // Reject non-http(s) URI schemes while allowing `host:port` shorthand.
  if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned)) {
    if (!/^(localhost|\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9.-]+\.[a-z]{2,}):\d{1,5}(?:[/?#].*)?$/i.test(cleaned)) {
      return null;
    }
  }

  const authorityEnd = cleaned.search(/[/?#]/);
  const authority = authorityEnd >= 0 ? cleaned.slice(0, authorityEnd) : cleaned;
  const hasPath = authorityEnd >= 0;
  if (!authority || authority.includes("@")) return null;

  const portMatch = /^(.*):(\d+)$/.exec(authority);
  const host = portMatch ? portMatch[1] : authority;
  const port = portMatch ? portMatch[2] : "";
  if (port && !isValidPort(port)) return null;

  const lowerHost = host.toLowerCase();
  let candidate: string | null = null;

  if (lowerHost === "localhost") {
    if (port || hasPath) {
      candidate = `http://${cleaned}`;
    }
  } else {
    const ipv4 = isValidIpv4Host(lowerHost);
    if (ipv4.valid) {
      if (port || hasPath || ipv4.localOrPrivate) {
        candidate = `http://${cleaned}`;
      }
    } else if (lowerHost.includes(".")) {
      const labels = lowerHost.split(".");
      if (labels.every((label) => DNS_LABEL_RE.test(label))) {
        const tld = labels[labels.length - 1];
        if (/^[a-z]{2,}$/.test(tld)) {
          const isWww = lowerHost.startsWith("www.");
          if (
            isWww ||
            DIRECT_LINK_COMMON_TLDS.has(tld) ||
            (hasPath && DIRECT_LINK_PATH_TLDS.has(tld))
          ) {
            candidate = `https://${cleaned}`;
          }
        }
      }
    }
  }

  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return candidate;
  } catch {
    return null;
  }
}

export function parseCustomSkills(raw: unknown): Record<string, PickerCustomSkill> {
  const result: Record<string, PickerCustomSkill> = {};
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const id = String(item.id || "").trim();
    if (!id || hasOwn(result, id)) continue;
    result[id] = {
      id,
      label: String(item.label || "").trim() || id,
      icon: String(item.icon || "").trim() || defaultCustomIcon(),
      kind: String(item.kind || "").trim().toLowerCase() === "image" ? "image" : "text",
    };
  }
  return result;
}

export function parseSkills(raw: unknown): string[] {
  const seen: Record<string, boolean> = {};
  const skills: string[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const id = typeof entry === "string" ? entry.trim() : "";
    if (!id || hasOwn(seen, id)) continue;
    seen[id] = true;
    skills.push(id);
  }
  return skills.length ? skills : DEFAULT_SKILL_IDS.slice();
}

/** AI image skills available from the screenshot toolbar when config is absent. */
export const FALLBACK_CAPTURE_SKILLS: readonly string[] = ["ocr", "translate", "explain"];

/** Enabled screenshot-toolbar ids, in configured order. Missing config uses
 * the built-in image skills; an explicit empty list means "only fixed buttons". */
export function parseCaptureSkills(raw: unknown): string[] {
  if (!Array.isArray(raw)) return FALLBACK_CAPTURE_SKILLS.slice();
  const seen: Record<string, boolean> = {};
  const skills: string[] = [];
  for (const entry of raw) {
    const id = typeof entry === "string" ? entry.trim() : "";
    if (!id || hasOwn(seen, id)) continue;
    seen[id] = true;
    skills.push(id);
  }
  return skills;
}

export function normalizePanelMode(value: unknown): PickerPanelMode {
  return String(value == null ? "" : value)
    .trim()
    .toLowerCase() === "scroll"
    ? "scroll"
    : "auto";
}

/** Valid positive sizes are clamped up to the 360x240 minimum; no maximum. */
export function validPanelSize(
  width: unknown,
  height: unknown
): { width: number; height: number } | null {
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return { width: Math.max(PANEL_MIN_WIDTH, w), height: Math.max(PANEL_MIN_HEIGHT, h) };
}

type SizeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function loadPanelSize(storage?: SizeStorage | null): { width: number; height: number } | null {
  try {
    const target = storage === undefined ? window.localStorage : storage;
    if (!target) return null;
    const raw = target.getItem(PANEL_SIZE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const value = parsed as { width?: unknown; height?: unknown };
    return validPanelSize(value.width, value.height);
  } catch {
    return null;
  }
}

export function savePanelSize(
  size: { width: number; height: number },
  storage?: SizeStorage | null
): void {
  try {
    const target = storage === undefined ? window.localStorage : storage;
    if (!target) return;
    target.setItem(PANEL_SIZE_KEY, JSON.stringify({ width: size.width, height: size.height }));
  } catch {
    /* persistence is a convenience; ignore quota/security errors */
  }
}

export function clearPanelSize(storage?: SizeStorage | null): void {
  try {
    const target = storage === undefined ? window.localStorage : storage;
    if (!target) return;
    target.removeItem(PANEL_SIZE_KEY);
  } catch {
    /* ignore */
  }
}

export function imageTargetLanguageCode(raw: unknown): string {
  const value = String(raw == null ? "" : raw)
    .trim()
    .toLowerCase();
  if (!value || value === "auto") return "";
  return languageCodes().has(value) ? value : "";
}

let cachedLanguageCodes: Set<string> | null = null;
function languageCodes(): Set<string> {
  if (!cachedLanguageCodes) {
    cachedLanguageCodes = new Set(LANGUAGES.map((language) => language.value));
  }
  return cachedLanguageCodes;
}

/** Normalize a target language code, falling back to zh like the legacy code. */
export function normalizeTargetLang(code: unknown): string {
  const value = String(code == null ? "" : code)
    .trim()
    .toLowerCase();
  return codeIsTargetLanguage(value) ? value : FALLBACK_TARGET_LANG;
}

export function codeIsTargetLanguage(value: string): boolean {
  return languageCodes().has(value);
}

export function resolveTargetLang(
  text: unknown,
  configured: unknown,
  uiLocale: string = "zh",
  sourceLang: unknown = "auto"
): string {
  const value = String(configured || "auto").toLowerCase();
  if (value && value !== "auto") return value;
  const ui = uiLocale === "en" ? "en" : "zh";
  const selectedSource = String(sourceLang == null ? "auto" : sourceLang).trim().toLowerCase();
  const detected =
    selectedSource && selectedSource !== "auto"
      ? selectedSource
      : detectSourceLang(String(text == null ? "" : text));
  return detected === ui ? "en" : ui;
}

export function imageTitleKey(action: string): string {
  if (action === "custom") return "picker.image.custom";
  return hasOwn(IMAGE_ACTION_LABELS, action) ? `capture.${action}` : "";
}

export function imageFailureTitleKey(action: string): string {
  if (action === "ocr") return "picker.error.titleOcr";
  if (action === "translate") return "picker.error.titleTranslate";
  if (action === "explain") return "picker.error.titleExplain";
  return "picker.error.titleCustom";
}

export function imageFailureTitle(
  t: TranslateFunction,
  action: string,
  label?: string
): string {
  if (action === "ocr") return t("picker.error.titleOcr");
  if (action === "translate") return t("picker.error.titleTranslate");
  if (action === "explain") return t("picker.error.titleExplain");
  return t("picker.error.titleCustom", { label: label || t(IMAGE_ACTION_LABELS.custom) });
}

export function imageEmptyMessage(
  t: TranslateFunction,
  action: string,
  label?: string
): string {
  if (action === "ocr") return t("picker.empty.ocr");
  if (action === "translate") return t("picker.empty.imageTranslate");
  if (action === "explain") return t("picker.empty.imageExplain");
  return t("picker.empty.imageCustom", { label: label || t(IMAGE_ACTION_LABELS.custom) });
}

export function imageErrorHint(
  t: TranslateFunction,
  request: { imageAction?: string },
  message: string
): string {
  const text = String(message || "");
  if (
    /API Key|apiKey|401|403|429|Unauthorized|认证|服务地址|baseUrl|超时|timeout|未安装|未配置|模型|视觉/i.test(
      text
    )
  ) {
    return t("picker.hint.imageService");
  }
  if (request.imageAction === "ocr") return t("picker.hint.imageOcrRetry");
  return t("picker.hint.imageRetry");
}

export function requestFailureTitle(
  t: TranslateFunction,
  request: { kind: PickerStreamKind; imageAction?: ImageAction; label?: string; action?: string }
): string {
  if (request.kind === "image") {
    return imageFailureTitle(t, request.imageAction || "explain", request.label);
  }
  if (request.kind === "custom") {
    return t("picker.error.titleCustom", {
      label: request.label || t("picker.label.customSkill"),
    });
  }
  if (request.kind === "polish") return t("picker.error.titlePolish");
  if (request.kind === "assist") {
    return t("picker.error.titleAssist", { label: request.label || t("picker.label.generic") });
  }
  return t("picker.error.titleTranslate");
}

export function emptyResultMessage(
  t: TranslateFunction,
  request: { kind: PickerStreamKind; imageAction?: ImageAction; label?: string; action?: string }
): string {
  if (request.kind === "image") {
    return imageEmptyMessage(t, request.imageAction || "explain", request.label);
  }
  if (request.kind === "custom") return t("picker.empty.custom");
  if (request.kind === "polish") return t("picker.empty.polish");
  if (request.kind === "assist") {
    return t("picker.empty.assist", { label: request.label || t("picker.label.generic") });
  }
  return t("picker.empty.translate");
}

export function hintForError(t: TranslateFunction, message: string, kind: string): string {
  const text = String(message || "");
  if (/API Key|apiKey|401|403|429|Unauthorized|认证|服务地址|baseUrl|超时|timeout/i.test(text)) {
    return t("picker.hint.checkOnlineApi");
  }
  if (/引擎|GGUF|llama|本地模型|模型|未安装|未配置|未选择/i.test(text)) {
    return t("picker.hint.checkLocalModel");
  }
  if (kind === "custom") return t("picker.hint.customService");
  if (kind === "polish") return t("picker.hint.polishService");
  if (kind === "assist") return t("picker.hint.assistService");
  return t("picker.hint.translateService");
}

export function friendlyError(t: TranslateFunction, message: unknown): string {
  const text = String(message == null ? "" : message).trim();
  if (!text || text === "undefined" || text === "null") return t("common.unknownError");
  return text;
}

/** Normalizes a `picker-image` payload the way handleImageEvent does. */
export function normalizeImageEvent(
  t: TranslateFunction,
  payload: PickerImagePayload | null | undefined
): PickerImage | null {
  const event = payload && typeof payload === "object" ? payload : {};
  const requestId = String(event.requestId || "").trim();
  if (!requestId) return null;
  let action = String(event.action || "").trim().toLowerCase();
  if (!hasOwn(IMAGE_ACTION_LABELS, action)) action = "explain";
  const typedAction = action as ImageAction;
  return {
    requestId,
    action: typedAction,
    skillId: String(event.skillId || ""),
    label: String(event.label || "").trim() || t(IMAGE_ACTION_LABELS[typedAction]),
    targetLang: String(event.targetLang || ""),
    clipboard: event.clipboard === true,
    hint: String(event.hint || "").trim(),
  };
}

/* ---- Legacy default locale guess --------------------------------------- */

export function guessPickerLocale(lang?: string | null): PickerLocale {
  let guessed = "";
  if (typeof lang === "string" && lang) guessed = lang;
  else if (typeof document !== "undefined" && document.documentElement) {
    guessed = document.documentElement.lang || "";
  }
  if (!guessed && typeof navigator !== "undefined") guessed = navigator.language || "";
  const raw = String(guessed).trim().toLowerCase();
  if (raw.startsWith("zh")) return "zh";
  if (raw.startsWith("en")) return "en";
  return "en";
}

/* ---- Toolbar overflow measurement --------------------------------------- */

export interface ToolbarLayoutMetrics {
  /** Flex gap between skill buttons and the trailing controls. */
  gap: number;
  /** Toolbar padding + border + outer stage padding (px). */
  chrome: number;
  dividerWidth: number;
  moreWidth: number;
  maxWidth: number;
  overflowBias?: number;
}

/**
 * Exact legacy cutoff algorithm (web/picker.js renderToolbar): keep the first
 * leading run of skills whose width plus gaps, divider, "more" button and
 * toolbar chrome fits in `maxWidth - overflowBias`.
 */
export function computeToolbarCutoff(
  buttonWidths: readonly number[],
  metrics: ToolbarLayoutMetrics
): number {
  const fixed =
    metrics.gap +
    metrics.dividerWidth +
    metrics.gap +
    metrics.moreWidth +
    metrics.chrome;
  const max = metrics.maxWidth - (metrics.overflowBias || 0);
  let used = 0;
  for (let index = 0; index < buttonWidths.length; index += 1) {
    const next = used + (index ? metrics.gap : 0) + buttonWidths[index];
    if (next + fixed > max) return index;
    used = next;
  }
  return buttonWidths.length;
}

/* ---- Markdown -> plain text for speech/copy ----------------------------- */

export { markdownToPlain as plainFromMarkdown } from "@/lib/markdown";
export { LANGUAGES };

/* ---- Repetition guard (ported verbatim from web/picker.js) -------------- */

export interface RepetitionTarget {
  kind?: PickerStreamKind | string;
  imageAction?: string;
}

export interface RepetitionResult {
  text: string;
  repeated: boolean;
}

/* Conservative, exact natural-language repetition only. OCR remains literal.
 * A bounded tail keeps the periodic search independent of answer length. */
export function guardRepetition(
  text: string,
  request?: RepetitionTarget | null,
  source?: string
): RepetitionResult {
  text = String(text || "");
  const unchanged = { text, repeated: false };
  if (request && request.kind === "image" && request.imageAction === "ocr") return unchanged;
  const preserveSource =
    !!request && (request.kind === "translate" || request.kind === "polish");
  function normalizeBlock(value: string): string {
    return value
      .replace(/^\s*(?:[-*+] |\d+[.)] )/gm, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }
  function sourceCopies(pattern: RegExp): number {
    if (!preserveSource || !source) return 0;
    const blocks = new RegExp(pattern.source, "g");
    let previous = "";
    let count = 0;
    let maximum = 0;
    let block: RegExpExecArray | null;
    while ((block = blocks.exec(String(source)))) {
      const value = normalizeBlock(block[0]);
      count = value && value === previous ? count + 1 : 1;
      previous = value;
      maximum = Math.max(maximum, count);
    }
    return maximum;
  }
  let regions: { start: number; end: number }[] = [];
  let fence: string | null = null;
  let quote = false;
  let offset = 0;
  let start = 0;
  text.split("\n").forEach(function (line) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!line.trim()) quote = false;
    if (/^ {0,3}>/.test(line)) quote = true;
    const protectedLine =
      !!fence ||
      !!marker ||
      quote ||
      /^(?: {4}|\t)/.test(line) ||
      line.indexOf("|") !== -1;
    if (marker) {
      if (!fence) fence = marker[1];
      else if (
        marker[1][0] === fence[0] &&
        marker[1].length >= fence.length &&
        /^\s*$/.test(line.slice(marker[0].length))
      ) {
        fence = null;
      }
    }
    if (protectedLine) {
      if (offset > start) regions.push({ start, end: offset });
      start = offset + line.length + 1;
    }
    offset += line.length + 1;
  });
  if (start < text.length) regions.push({ start, end: text.length });
  // Split around inline code without changing source offsets or the output.
  // An unmatched delimiter protects the tail while its closing chunk is pending.
  const proseRegions: { start: number; end: number }[] = [];
  regions.forEach(function (region) {
    const content = text.slice(region.start, region.end);
    const delimiters = /`+/g;
    let cursor = 0;
    let opening: RegExpExecArray | null;
    while ((opening = delimiters.exec(content))) {
      if (opening.index > cursor) {
        proseRegions.push({ start: region.start + cursor, end: region.start + opening.index });
      }
      let closing: RegExpExecArray | null = null;
      let candidate: RegExpExecArray | null;
      while ((candidate = delimiters.exec(content))) {
        if (candidate[0].length === opening[0].length) {
          closing = candidate;
          break;
        }
      }
      if (!closing) {
        cursor = content.length;
        break;
      }
      cursor = delimiters.lastIndex;
    }
    if (cursor < content.length) {
      proseRegions.push({ start: region.start + cursor, end: region.end });
    }
  });
  regions = proseRegions;
  for (let r = 0; r < regions.length; r += 1) {
    const region = regions[r];
    let base = Math.max(region.start, region.end - 4096);
    // Avoid treating a truncated first line as a complete Markdown block.
    if (base > region.start) {
      const newline = text.indexOf("\n", base);
      if (newline >= 0 && newline < region.end) base = newline + 1;
    }
    const tail = text.slice(base, region.end);
    const regionText = text.slice(region.start, region.end);
    const blockPatterns = [
      /[^\n]+(?:\n(?!\s*\n|\s*(?:[-*+] |\d+[.)] ))[^\n]+)*/g,
      /[^\n]+/g,
    ];
    for (let pattern = 0; pattern < blockPatterns.length; pattern += 1) {
      const blocks = blockPatterns[pattern];
      const allowedCopies = Math.max(sourceCopies(blockPatterns[0]), sourceCopies(blockPatterns[1]));
      let previous = "";
      let count = 0;
      let firstEnd = 0;
      let block: RegExpExecArray | null;
      while ((block = blocks.exec(regionText))) {
        let value = block[0].trim();
        const prose = value.replace(/^\s*(?:[-*+] |\d+[.)] )/, "");
        const han = prose.match(/[\u3400-\u9fff]/g) || [];
        const words = prose.match(/[A-Za-z]+/g) || [];
        if (han.length < 10 && (prose.length < 24 || words.length < 4)) {
          previous = "";
          count = 0;
          continue;
        }
        value = normalizeBlock(value);
        if (value === previous) count += 1;
        else {
          previous = value;
          count = 1;
          firstEnd = block.index + block[0].length;
        }
        if (count >= 3 && count > allowedCopies) {
          return { text: text.slice(0, region.start + firstEnd).trimEnd(), repeated: true };
        }
      }
    }
    const cycles = /([\s\S]{24,1024}?)\1{3,}/g;
    let cycle: RegExpExecArray | null;
    while ((cycle = cycles.exec(tail))) {
      // Repeated source paragraphs may also match the character-cycle detector.
      if (
        preserveSource &&
        cycle[0].split(cycle[1]).length - 1 <=
          Math.max(sourceCopies(blockPatterns[0]), sourceCopies(blockPatterns[1]))
      ) {
        continue;
      }
      const unit = Array.from(cycle[1]);
      if (unit.length < 24) continue;
      // Repeated short terms are not a long-form generation loop.
      let shortPeriod = false;
      for (let size = 1; size < 24 && size < unit.length; size += 1) {
        if (unit.every((ch, i) => ch === unit[i % size])) {
          shortPeriod = true;
          break;
        }
      }
      if (!shortPeriod) {
        let cycleStart = base + cycle.index;
        const length = cycle[1].length;
        while (cycleStart > region.start && text[cycleStart - 1] === text[cycleStart + length - 1]) {
          cycleStart -= 1;
        }
        return { text: text.slice(0, cycleStart + length).trimEnd(), repeated: true };
      }
    }
  }
  return unchanged;
}

export function skillOpensPanel(skill: string, meta: PickerSkillMeta): boolean {
  if (skill === "translate" || skill === "summarize" || skill === "explain" || skill === "polish") {
    return true;
  }
  if (skill === "read" || skill === "copy" || skill === "search" || skill === "screenshot") {
    return false;
  }
  return meta.kind !== "image";
}
