/* Real Tauri IPC wrapper for the two long-screenshot windows.
 *
 * Mirrors `window.longshotAPI` in web/shared/tauri-api.js command-for-command
 * and argument-for-argument. Events are subscribed with an explicit target
 * label (contract §10.1): Rust emits `longshot-progress` separately to the
 * `longshot` and `longshot-bar` webviews, and the default Any target would leak
 * other windows' events into these short-lived pages.
 */
import { invokeSafe, subscribeWindowEvent } from "@/lib/tauri";

import type {
  LongshotApi,
  LongshotAutoscrollResult,
  LongshotDirection,
  LongshotDirectionResult,
  LongshotFinishResult,
  LongshotPreviewReadyResult,
  LongshotPreviewResult,
  LongshotProgress,
  LongshotResult,
  LongshotStartResult,
  LongshotStateResult,
  LongshotWindowLabel,
} from "./model";

interface WindowWithTauriWindow {
  __TAURI__?: {
    window?: {
      getCurrentWindow?: () => { label?: unknown };
    };
  };
}

/**
 * Resolve the fixed event label for this page. Prefer the real Tauri window
 * label, fall back to the entry URL, then to the caller's compile-time label.
 */
export function resolveLongshotLabel(fallback: LongshotWindowLabel): LongshotWindowLabel {
  try {
    const tauri = (window as unknown as WindowWithTauriWindow).__TAURI__;
    const label = tauri?.window?.getCurrentWindow?.()?.label;
    if (label === "longshot" || label === "longshot-bar") return label;
  } catch {
    /* getCurrentWindow is unavailable outside a Tauri webview */
  }
  try {
    const path = window.location.pathname || "";
    if (/\/longshot-bar\.html$/i.test(path)) return "longshot-bar";
    if (/\/longshot\.html$/i.test(path)) return "longshot";
  } catch {
    /* location unavailable */
  }
  return fallback;
}

function call<T extends object>(command: string, args: Record<string, unknown> = {}) {
  return invokeSafe<T>(command, args) as Promise<LongshotResult & T & { ok: boolean }>;
}

/**
 * Build the long-shot API for one fixed window label. The returned object has
 * every method from the legacy `window.longshotAPI` and is what production
 * pages use; tests inject their own `LongshotApi` instead.
 */
export function createLongshotApi(fallback: LongshotWindowLabel): LongshotApi {
  const label = resolveLongshotLabel(fallback);
  const on = <T,>(eventName: string, callback: (payload: T) => void) =>
    subscribeWindowEvent<T>(eventName, label, (payload) => {
      if (typeof callback === "function") callback(payload);
    });
  return {
    start: (index, rect) =>
      call<LongshotStartResult>("longshot_start", {
        index: Number(index) || 0,
        rect: rect || {},
      }) as unknown as Promise<LongshotStartResult>,
    state: () =>
      call<LongshotStateResult>("longshot_state", {}) as unknown as Promise<LongshotStateResult>,
    preview: () =>
      call<LongshotPreviewResult>("longshot_preview", {}) as unknown as Promise<LongshotPreviewResult>,
    previewReady: () =>
      call<LongshotPreviewReadyResult>("longshot_preview_ready", {}) as unknown as Promise<LongshotPreviewReadyResult>,
    autoscroll: (enabled) =>
      call<LongshotAutoscrollResult>("longshot_autoscroll", {
        enabled: enabled === true,
      }) as unknown as Promise<LongshotAutoscrollResult>,
    direction: (direction) =>
      call<LongshotDirectionResult>("longshot_direction", {
        direction: String(direction == null ? "vertical" : direction),
      }) as unknown as Promise<LongshotDirectionResult>,
    finish: () =>
      call<LongshotFinishResult>("longshot_finish", {}) as unknown as Promise<LongshotFinishResult>,
    cancel: () => call<LongshotResult>("longshot_cancel", {}) as unknown as Promise<LongshotResult>,
    onStarted: (callback) => on<unknown>("longshot-started", callback),
    onProgress: (callback) => on<LongshotProgress>("longshot-progress", callback),
    onCancelled: (callback) => on<unknown>("longshot-cancelled", callback),
  };
}

/** Preview window API: fixed `longshot` label. */
export const longshotAPI: LongshotApi = createLongshotApi("longshot");

/** Control bar API: fixed `longshot-bar` label. */
export const longshotBarAPI: LongshotApi = createLongshotApi("longshot-bar");

/** Re-exported for callers that only need the legacy direction type. */
export type { LongshotDirection };
