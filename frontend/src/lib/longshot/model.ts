/* Long-screenshot models shared by the preview window and the control bar.
 *
 * Ported from web/shared/tauri-api.js `window.longshotAPI`, web/longshot.js,
 * web/longshot-bar.js and contract §11.14 (latest: §11.14.4). The live state
 * lives in Rust; these pages are event-driven renderers over the same
 * `longshot_*` commands.
 */

export type LongshotDirection = "vertical" | "horizontal";

export type LongshotWindowLabel = "longshot" | "longshot-bar";

/** Shared `{ok,error,hint}` envelope produced by the legacy safeInvoke wrapper. */
export interface LongshotResult {
  ok: boolean;
  error?: string;
  hint?: string;
}

/**
 * Payload emitted by Rust as `longshot-progress` to both long-shot windows
 * (and returned by `longshot_state`/`longshot_preview`, plus `ok` and data).
 */
export interface LongshotProgress {
  /** Present on command results; absent on emitted progress payloads. */
  ok?: boolean;
  error?: string;
  hint?: string;
  width?: number;
  height?: number;
  frames?: number;
  revision?: number;
  stalled?: boolean;
  autoscroll?: boolean;
  direction?: LongshotDirection;
  done?: boolean;
}

export interface LongshotStateResult extends LongshotProgress {
  dataUrl?: string;
}

export interface LongshotPreviewResult extends LongshotStateResult {
  dataUrl?: string;
}

export interface LongshotPreviewReadyResult extends LongshotResult {
  shown?: boolean;
}

export interface LongshotAutoscrollResult extends LongshotResult {
  autoscroll?: boolean;
}

export interface LongshotDirectionResult extends LongshotResult {
  direction?: LongshotDirection;
}

export interface LongshotFinishResult extends LongshotResult {
  width?: number;
  height?: number;
  pinId?: number;
}

export interface LongshotStartResult extends LongshotResult {
  width?: number;
  height?: number;
  direction?: LongshotDirection;
}

/**
 * The real `window.longshotAPI` surface (web/shared/tauri-api.js). Every method
 * is optional so fakes can omit commands, mirroring the legacy runtime guards.
 */
export interface LongshotApi {
  start?: (index: number, rect: Record<string, unknown>) => Promise<LongshotStartResult>;
  state?: () => Promise<LongshotStateResult>;
  preview?: () => Promise<LongshotPreviewResult>;
  previewReady?: () => Promise<LongshotPreviewReadyResult>;
  autoscroll?: (enabled: boolean) => Promise<LongshotAutoscrollResult>;
  direction?: (direction: LongshotDirection) => Promise<LongshotDirectionResult>;
  finish?: () => Promise<LongshotFinishResult>;
  cancel?: () => Promise<LongshotResult>;
  onStarted?: (callback: (payload: unknown) => void) => () => void;
  onProgress?: (callback: (payload: LongshotProgress) => void) => () => void;
  onCancelled?: (callback: (payload: unknown) => void) => () => void;
}

/** Mutable debug snapshot mirrored on `window.__longshotState` (legacy hook). */
export interface LongshotPreviewDebugState {
  direction: LongshotDirection;
  width: number;
  height: number;
  frames: number;
  stalled: boolean;
  done: boolean;
  cancelled: boolean;
  ready: boolean;
  revision: number;
  renderedRevision: number;
  renders: number;
  frontLayer: number;
  lastRenderMs: number;
  stateCalls: number;
  previewCalls: number;
  progressEvents: number;
  imageSrcLength: number;
  previewShown: boolean;
}

/** Mutable debug snapshot mirrored on `window.__longshotBarState` (legacy hook). */
export interface LongshotBarDebugState {
  direction: LongshotDirection;
  frames: number;
  width: number;
  height: number;
  busy: boolean;
  ready: boolean;
  done: boolean;
  progressEvents: number;
  directionCalls: number;
  finishCalls: number;
  cancelCalls: number;
  autoscroll: boolean;
  autoscrollCalls: number;
  lastError: string;
}

export type LongshotStatusTone = "" | "error";

declare global {
  interface Window {
    __longshotState?: LongshotPreviewDebugState;
    __longshotRefresh?: () => Promise<void>;
    __longshotBarState?: LongshotBarDebugState;
  }
}

/**
 * Legacy `positiveNumber`: finite and > 0 → rounded; anything else → 0.
 * Width/height/frames are only ever overwritten by positive values.
 */
export function positiveNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

export function normalizeDirection(value: unknown): LongshotDirection {
  return value === "horizontal" ? "horizontal" : "vertical";
}

export function oppositeDirection(direction: LongshotDirection): LongshotDirection {
  return direction === "horizontal" ? "vertical" : "horizontal";
}

/** Reading a payload field never lets a missing/zero value erase known state. */
export function applyLongshotState(
  state: {
    direction: LongshotDirection;
    width: number;
    height: number;
    frames: number;
    autoscroll: boolean;
  },
  result: LongshotProgress | null | undefined
): {
  direction: LongshotDirection;
  width: number;
  height: number;
  frames: number;
  autoscroll: boolean;
} {
  if (!result || result.ok === false) return state;
  const width = positiveNumber(result.width);
  const height = positiveNumber(result.height);
  const frames = positiveNumber(result.frames);
  return {
    direction:
      result.direction === "horizontal" || result.direction === "vertical"
        ? result.direction
        : state.direction,
    width: width || state.width,
    height: height || state.height,
    frames: frames || state.frames,
    autoscroll: typeof result.autoscroll === "boolean" ? result.autoscroll : state.autoscroll,
  };
}

/** Reads `?lang=`; empty means "keep the document/navigator guess". */
export function longshotQueryLang(search: string = window.location.search): string {
  try {
    return new URLSearchParams(search).get("lang") || "";
  } catch {
    return "";
  }
}

/**
 * Initial UI language for a long-shot window: `?lang=` first, then the
 * document language, then the navigator language (legacy behaviour).
 */
export function longshotInitialLocale(
  search: string = window.location.search,
  documentLang?: string,
  navigatorLang?: string
): string {
  const fromQuery = longshotQueryLang(search);
  if (fromQuery) return fromQuery;
  const htmlLang =
    documentLang !== undefined
      ? documentLang
      : typeof document !== "undefined"
        ? document.documentElement.lang
        : "";
  if (htmlLang) return htmlLang;
  const nav =
    navigatorLang !== undefined
      ? navigatorLang
      : typeof navigator !== "undefined"
        ? navigator.language
        : "";
  return nav || "zh";
}

/** Optional `?theme=light|dark` override (Rust keeps appending only `lang`). */
export function longshotQueryTheme(search: string = window.location.search): "light" | "dark" | null {
  try {
    const theme = (new URLSearchParams(search).get("theme") || "").trim().toLowerCase();
    if (theme === "light" || theme === "dark") return theme;
  } catch {
    /* ignore */
  }
  return null;
}

/** Legacy failure formatter: `error || fallback` plus optional `：hint`. */
export function longshotFailureText(
  result: { error?: string; hint?: string } | null | undefined,
  fallback: string,
  separator = ": "
): string {
  const message = (result && result.error) || fallback;
  const hint = (result && result.hint) || "";
  return hint ? `${message}${separator}${hint}` : message;
}

/** Legacy thrown-error formatter used by the control bar. */
export function longshotErrorText(error: unknown, unknownFallback = "Unknown error"): string {
  if (!error) return unknownFallback;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  try {
    return String(error);
  } catch {
    return unknownFallback;
  }
}

/** Parameters for `longshot.status` / `longshot.statusAuto` (frame defaults to 1). */
export function longshotStatusParams(
  width: number,
  height: number,
  frames: number
): { frame: number; width: number; height: number } {
  return { frame: frames || 1, width, height };
}

/**
 * Double buffering: the next preview always decodes on the other <img> layer
 * so the previous frame stays visible until the new one is ready.
 */
export function nextLayerIndex(frontLayer: number): 0 | 1 {
  return frontLayer % 2 === 0 ? 1 : 0;
}
