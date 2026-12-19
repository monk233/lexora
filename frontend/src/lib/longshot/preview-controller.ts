/* Event/state machine for the long-screenshot preview window.
 *
 * This is a faithful port of the legacy web/longshot.js scheduler:
 *   - boot subscribes to `longshot-progress` / `longshot-cancelled`, then calls
 *     `longshot_state` and `longshot_preview` once;
 *   - a changed/advanced progress payload schedules a throttled (80ms)
 *     `longshot_preview` fetch; an in-flight fetch receives at most one queued
 *     follow-up;
 *   - a 1s `longshot_state` fallback keeps polling while the session is live;
 *   - `done` (limit reached) / `cancelled` lock the page against late events,
 *     late fetches and further polling.
 *
 * DOM painting (double buffering, decode tokens, previewReady) lives in
 * hooks/useLongshotPreview.ts; this module owns the observable state snapshot
 * (`window.__longshotState`) and all timing/race decisions so they are unit
 * testable with an injected scheduler and fake API.
 */
import type {
  LongshotApi,
  LongshotPreviewDebugState,
  LongshotPreviewResult,
  LongshotProgress,
  LongshotStateResult,
} from "./model";
import { positiveNumber } from "./model";

export const PREVIEW_THROTTLE_MS = 80;
export const STATE_FALLBACK_MS = 1000;

export interface LongshotPreviewControllerOptions {
  api: LongshotApi;
  /** Browser preview without __TAURI__.core: always refetch on progress. */
  previewMode?: boolean;
  onPreview: (dataUrl: string) => void;
  onChange?: (state: LongshotPreviewDebugState) => void;
  now?: () => number;
  setTimeoutFn?: (callback: () => void, ms: number) => number;
  clearTimeoutFn?: (handle: number) => void;
}

export interface LongshotPreviewController {
  readonly state: LongshotPreviewDebugState;
  /** Subscribe to events and run the initial state/preview load. Returns the unsubscriber. */
  start(): () => void;
  dispose(): void;
  isLocked(): boolean;
  /** Called by the renderer after the new layer was decoded and promoted. */
  markRendered(dataUrlLength: number, startedAt: number, layerIndex: number): void;
  /** Legacy `window.__longshotRefresh`: refresh state + preview now. */
  refresh(): Promise<void>;
  /** Exposed for tests / imperative callers (same as the event handlers). */
  handleProgress(payload: LongshotProgress | null | undefined): void;
  handleCancelled(): void;
}

export function createLongshotPreviewController(
  options: LongshotPreviewControllerOptions
): LongshotPreviewController {
  const api = options.api;
  const previewMode =
    options.previewMode ??
    !(typeof window !== "undefined" && Boolean(window.__TAURI__?.core));
  const now =
    options.now ??
    (() =>
      typeof performance !== "undefined" && typeof performance.now === "function"
        ? performance.now()
        : Date.now());
  const setTimer =
    options.setTimeoutFn ??
    ((callback: () => void, ms: number) => window.setTimeout(callback, ms) as unknown as number);
  const clearTimer =
    options.clearTimeoutFn ?? ((handle: number) => window.clearTimeout(handle));

  const state: LongshotPreviewDebugState = {
    direction: "vertical",
    width: 0,
    height: 0,
    frames: 0,
    stalled: false,
    done: false,
    cancelled: false,
    ready: false,
    revision: 0,
    renderedRevision: 0,
    renders: 0,
    frontLayer: 0,
    lastRenderMs: 0,
    stateCalls: 0,
    previewCalls: 0,
    progressEvents: 0,
    imageSrcLength: 0,
    previewShown: false,
  };

  let previewTimer = 0;
  let fallbackTimer = 0;
  let previewInflight = false;
  let previewQueued = false;
  let disposed = false;
  let stopEvents: (() => void) | null = null;

  function notify(): void {
    if (disposed) return;
    try {
      options.onChange?.(state);
    } catch {
      /* observers must never break the scheduler */
    }
  }

  function locked(): boolean {
    return state.done || state.cancelled;
  }

  function isLocked(): boolean {
    return disposed || locked();
  }

  function applyState(result: LongshotProgress | LongshotStateResult | null | undefined): {
    changed: boolean;
    revisionAdvanced: boolean;
  } {
    if (!result || result.ok === false) {
      return { changed: false, revisionAdvanced: false };
    }
    let changed = false;
    const width = positiveNumber(result.width);
    const height = positiveNumber(result.height);
    if (width && width !== state.width) {
      state.width = width;
      changed = true;
    }
    if (height && height !== state.height) {
      state.height = height;
      changed = true;
    }
    const frames = positiveNumber(result.frames);
    if (frames && frames !== state.frames) {
      state.frames = frames;
      changed = true;
    }
    if (result.direction === "horizontal" || result.direction === "vertical") {
      state.direction = result.direction;
    }
    if (typeof result.stalled === "boolean") {
      state.stalled = result.stalled;
    }
    if (typeof result.done === "boolean") {
      state.done = state.done || result.done;
    }
    const revision = positiveNumber(result.revision);
    const revisionAdvanced = revision > state.revision;
    if (revisionAdvanced) {
      state.revision = revision;
    }
    return { changed, revisionAdvanced };
  }

  function callState(): Promise<LongshotStateResult> {
    if (typeof api.state !== "function") return Promise.resolve({ ok: false });
    try {
      return Promise.resolve(api.state());
    } catch (error) {
      return Promise.reject(error);
    }
  }

  function callPreview(): Promise<LongshotPreviewResult> {
    if (typeof api.preview !== "function") return Promise.resolve({ ok: false });
    try {
      return Promise.resolve(api.preview());
    } catch (error) {
      return Promise.reject(error);
    }
  }

  function clearPreviewTimer(): void {
    if (previewTimer) {
      clearTimer(previewTimer);
      previewTimer = 0;
    }
  }

  function clearFallbackTimer(): void {
    if (fallbackTimer) {
      clearTimer(fallbackTimer);
      fallbackTimer = 0;
    }
  }

  function schedulePreview(): void {
    if (isLocked() || previewTimer) return;
    previewTimer = setTimer(() => {
      previewTimer = 0;
      if (isLocked()) return;
      void fetchPreview();
    }, PREVIEW_THROTTLE_MS);
  }

  function fetchPreview(): Promise<void> {
    if (isLocked()) return Promise.resolve();
    if (previewInflight) {
      previewQueued = true;
      return Promise.resolve();
    }
    previewInflight = true;
    state.previewCalls += 1;
    notify();
    return callPreview()
      .then((result) => {
        if (isLocked()) return;
        if (!result || result.ok === false) return;
        applyState(result);
        notify();
        if (result.dataUrl) {
          try {
            options.onPreview(String(result.dataUrl));
          } catch {
            /* the current front layer simply stays visible */
          }
        }
      })
      .catch(() => {
        /* transient while the session is closing; the preview surface has no error UI */
      })
      .then(() => {
        previewInflight = false;
        if (previewQueued) {
          previewQueued = false;
          if (!isLocked()) schedulePreview();
        }
      });
  }

  function handleProgress(payload: LongshotProgress | null | undefined): void {
    if (disposed || !payload || state.done || state.cancelled) return;
    state.progressEvents += 1;
    const progressRevision = positiveNumber(payload.revision);
    const info = applyState(payload);
    const unrendered = progressRevision > 0 && progressRevision > state.renderedRevision;
    if (info.changed || unrendered || previewMode) schedulePreview();
    notify();
  }

  function handleCancelled(): void {
    if (disposed || state.cancelled) return;
    state.cancelled = true;
    clearPreviewTimer();
    clearFallbackTimer();
    notify();
  }

  function initialLoad(): Promise<void> {
    state.stateCalls += 1;
    notify();
    return callState()
      .then((result) => {
        if (disposed) return;
        if (result && result.ok !== false) {
          applyState(result);
          notify();
        }
      })
      .catch(() => {
        /* transient while the session is starting */
      })
      .then(() => {
        if (disposed) return;
        state.ready = true;
        notify();
        void fetchPreview();
        scheduleFallback();
      });
  }

  function scheduleFallback(): void {
    clearFallbackTimer();
    if (isLocked()) return;
    fallbackTimer = setTimer(() => {
      fallbackTimer = 0;
      if (isLocked()) return;
      void fallbackTick();
    }, STATE_FALLBACK_MS);
  }

  function fallbackTick(): Promise<void> {
    if (isLocked()) return Promise.resolve();
    state.stateCalls += 1;
    notify();
    return callState()
      .then((result) => {
        if (isLocked()) return;
        if (!result || result.ok === false) return;
        const info = applyState(result);
        if (
          info.revisionAdvanced ||
          (!state.imageSrcLength && info.changed) ||
          state.revision > state.renderedRevision
        ) {
          schedulePreview();
        }
        if (!state.imageSrcLength) void fetchPreview();
        notify();
      })
      .catch(() => {
        /* transient while the session is closing */
      })
      .then(() => {
        if (!isLocked()) scheduleFallback();
      });
  }

  function start(): () => void {
    if (disposed) return () => undefined;
    if (stopEvents) return stopEvents;
    const offs: Array<() => void> = [];
    if (typeof api.onProgress === "function") {
      try {
        const off = api.onProgress(handleProgress);
        if (typeof off === "function") offs.push(off);
      } catch {
        /* the 1s state fallback still refreshes the preview */
      }
    }
    if (typeof api.onCancelled === "function") {
      try {
        const off = api.onCancelled(handleCancelled);
        if (typeof off === "function") offs.push(off);
      } catch {
        /* the shell destroys the window anyway */
      }
    }
    stopEvents = () => {
      for (const off of offs.splice(0)) {
        try {
          off();
        } catch {
          /* already disposed */
        }
      }
    };
    void initialLoad();
    return stopEvents;
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearPreviewTimer();
    clearFallbackTimer();
    previewQueued = false;
    if (stopEvents) {
      const stop = stopEvents;
      stopEvents = null;
      stop();
    }
  }

  function markRendered(dataUrlLength: number, startedAt: number, layerIndex: number): void {
    if (disposed || locked()) return;
    state.frontLayer = layerIndex;
    state.renders += 1;
    state.lastRenderMs = Math.round(now() - startedAt);
    state.renderedRevision = state.revision;
    state.imageSrcLength = dataUrlLength;
    /* The window is created hidden: show it only after the first frame is
     * painted so the start of a long screenshot never flashes white. */
    if (!state.previewShown && typeof api.previewReady === "function") {
      state.previewShown = true;
      try {
        Promise.resolve(api.previewReady()).catch(() => {
          /* the shell shows it after a fallback delay anyway */
        });
      } catch {
        /* the shell shows it after a fallback delay anyway */
      }
    }
    notify();
  }

  function refresh(): Promise<void> {
    if (disposed) return Promise.resolve();
    return callState()
      .then((result) => {
        if (disposed) return;
        if (result && result.ok !== false) {
          applyState(result);
          notify();
        }
        return fetchPreview();
      })
      .catch(() => {
        /* transient while the session is closing */
      })
      .then(() => undefined);
  }

  return {
    state,
    start,
    dispose,
    isLocked,
    markRendered,
    refresh,
    handleProgress,
    handleCancelled,
  };
}
