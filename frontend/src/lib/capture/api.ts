/*
 * Real Tauri wrappers for the capture overlay (`capture-*` windows).
 *
 * Mirrors the legacy `window.captureAPI` / `window.longshotAPI` objects in
 * `web/shared/tauri-api.js`. Every listener is pinned to this overlay's label so
 * `capture-armed` events addressed to another monitor are never received
 * (contract §10.1). `tauri.ts` is shared and intentionally not modified here.
 */
import { invokeSafe, subscribeWindowEvent, type InvokeResult } from "@/lib/tauri";

import { captureWindowLabel, type CaptureRect, type CustomImageSkill } from "./model";

export interface CaptureMonitorInfo extends InvokeResult {
  dataUrl?: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  index?: number;
  preset?: { skillId?: string; label?: string } | null;
}

export interface CaptureHoverResult extends InvokeResult {
  rect?: CaptureRect | null;
}

export interface CaptureCursorResult extends InvokeResult {
  x?: number;
  y?: number;
  active?: boolean;
}

export interface CaptureLayoutResult extends InvokeResult {
  monitors?: Array<Partial<CaptureRect> & { index?: number }>;
  bounds?: Partial<CaptureRect> | null;
}

export interface CaptureLongshotOutcome extends InvokeResult {
  width?: number;
  height?: number;
  pinId?: number;
  frames?: number;
}

export interface CaptureLegacyProgress {
  frame?: number;
  height?: number;
}

export interface CaptureSelectionStatePayload {
  phase?: "selecting" | "editing" | string;
  owner?: number;
  rect?: { x?: number; y?: number; width?: number; height?: number } | null;
}

export interface CaptureStatePayload {
  app?: { locale?: string; [key: string]: unknown };
  settings?: {
    picker?: {
      compact?: boolean;
      captureSkills?: string[];
      customSkills?: CustomImageSkill[];
      defaultTargetLang?: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/** Injectable surface: tests substitute a fake implementation. */
export interface CaptureApi {
  monitor(index: number): Promise<CaptureMonitorInfo>;
  ready(index: number): Promise<{ ok: boolean; error?: string; hint?: string }>;
  copy(
    index: number,
    rect: CaptureRect,
    annotations: string,
    globalRect: CaptureRect | null
  ): Promise<{ ok: boolean; error?: string; hint?: string }>;
  skill(
    requestId: string,
    index: number,
    rect: CaptureRect,
    action: string,
    skillId: string,
    targetLang: string,
    annotations: string,
    globalRect: CaptureRect | null
  ): Promise<{ ok: boolean; clipboard?: boolean; error?: string; hint?: string }>;
  pin(
    index: number,
    rect: CaptureRect,
    annotations: string,
    globalRect: CaptureRect | null
  ): Promise<{
    ok: boolean;
    id?: number;
    width?: number;
    height?: number;
    error?: string;
    hint?: string;
  }>;
  close(): Promise<{ ok: boolean }>;
  layout(): Promise<CaptureLayoutResult>;
  copyText(text: string): Promise<{ ok: boolean; error?: string; hint?: string }>;
  hover(x: number, y: number): Promise<CaptureHoverResult>;
  cursor(): Promise<CaptureCursorResult>;
  /** Manual-scroll long screenshot (contract §11.14); the current oracle path. */
  longshotStart?(index: number, rect: CaptureRect): Promise<InvokeResult>;
  /** Deprecated automatic long screenshot — fallback only when `longshotStart` is absent. */
  captureLongshot?(index: number, rect: CaptureRect): Promise<CaptureLongshotOutcome>;
  onArmed(callback: (payload?: unknown) => void): () => void;
  onSelectionState(callback: (payload: CaptureSelectionStatePayload) => void): () => void;
  broadcastSelection(
    phase: "selecting" | "editing",
    rect: CaptureRect | null,
    owner: number
  ): void | Promise<void>;
  onCopyColor(callback: () => void): () => void;
  broadcastCopyColor(): void | Promise<void>;
  onLongshotStarted(callback: (payload?: unknown) => void): () => void;
  onLongshotCancelled(callback: (payload?: unknown) => void): () => void;
  onLongshotProgress?(callback: (payload: CaptureLegacyProgress) => void): () => void;
  onLongshotDone?(callback: (payload: CaptureLongshotOutcome) => void): () => void;
  getState(): Promise<CaptureStatePayload | null>;
}

/** Tauri's event API is only exposed through `window.__TAURI__`; this stays local. */
function emitGlobal<T>(event: string, payload: T): Promise<void> | void {
  const eventApi = window.__TAURI__?.event as unknown as
    | { emit?: (name: string, data: T) => Promise<unknown> | void }
    | undefined;
  if (typeof eventApi?.emit !== "function") return undefined;
  try {
    const pending = eventApi.emit(event, payload);
    if (pending && typeof (pending as Promise<unknown>).then === "function") {
      return Promise.resolve(pending).then(() => undefined);
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function createCaptureApi(monitor: number): CaptureApi {
  const label = captureWindowLabel(monitor);
  return {
    monitor: (value) =>
      invokeSafe("capture_monitor_info", { index: Number(value) || 0 }) as unknown as Promise<CaptureMonitorInfo>,
    ready: (value) =>
      invokeSafe("capture_ready", { index: Number(value) || 0 }) as unknown as Promise<{
        ok: boolean;
        error?: string;
        hint?: string;
      }>,
    copy: (value, rect, annotations, globalRect) =>
      invokeSafe("capture_copy", {
        index: Number(value) || 0,
        rect: rect || {},
        annotations: annotations ? String(annotations) : "",
        globalRect: globalRect || null,
      }),
    skill: (requestId, value, rect, action, skillId, targetLang, annotations, globalRect) =>
      invokeSafe("capture_skill", {
        requestId: String(requestId == null ? "" : requestId),
        index: Number(value) || 0,
        rect: rect || {},
        action: String(action == null ? "" : action),
        skillId: String(skillId == null ? "" : skillId),
        targetLang: String(targetLang == null ? "" : targetLang),
        annotations: annotations ? String(annotations) : "",
        globalRect: globalRect || null,
      }),
    pin: (value, rect, annotations, globalRect) =>
      invokeSafe("capture_pin", {
        index: Number(value) || 0,
        rect: rect || {},
        annotations: annotations ? String(annotations) : "",
        globalRect: globalRect || null,
      }),
    close: () => invokeSafe("capture_close", {}),
    layout: () => invokeSafe("capture_layout", {}) as unknown as Promise<CaptureLayoutResult>,
    copyText: (text) => invokeSafe("capture_copy_text", { text: String(text == null ? "" : text) }),
    hover: (x, y) =>
      invokeSafe("capture_hover_at", {
        x: Math.round(Number(x) || 0),
        y: Math.round(Number(y) || 0),
      }) as unknown as Promise<CaptureHoverResult>,
    cursor: () => invokeSafe("capture_cursor", {}) as unknown as Promise<CaptureCursorResult>,
    longshotStart: (value, rect) =>
      invokeSafe("longshot_start", { index: Number(value) || 0, rect: rect || {} }) as unknown as Promise<InvokeResult>,
    captureLongshot: (value, rect) =>
      invokeSafe("capture_longshot", { index: Number(value) || 0, rect: rect || {} }) as unknown as Promise<CaptureLongshotOutcome>,
    onArmed: (callback) => subscribeWindowEvent("capture-armed", label, () => callback()),
    onSelectionState: (callback) =>
      subscribeWindowEvent<CaptureSelectionStatePayload>("capture-selection-state", label, (payload) =>
        callback(payload || {})
      ),
    broadcastSelection: (phase, rect, owner) =>
      emitGlobal("capture-selection-state", {
        phase: phase === "editing" ? "editing" : "selecting",
        rect: rect || null,
        owner: Number(owner) || 0,
      }),
    onCopyColor: (callback) => subscribeWindowEvent("capture-copy-color", label, () => callback()),
    broadcastCopyColor: () => emitGlobal("capture-copy-color", {}),
    onLongshotStarted: (callback) => subscribeWindowEvent("longshot-started", label, () => callback()),
    onLongshotCancelled: (callback) => subscribeWindowEvent("longshot-cancelled", label, () => callback()),
    onLongshotProgress: (callback) =>
      subscribeWindowEvent<CaptureLegacyProgress>("capture-longshot-progress", label, (payload) =>
        callback(payload || {})
      ),
    onLongshotDone: (callback) =>
      subscribeWindowEvent<CaptureLongshotOutcome>("capture-longshot-done", label, (payload) =>
        callback(payload || {})
      ),
    getState: async () => {
      const result = await invokeSafe<CaptureStatePayload>("get_state");
      if (!result || result.ok === false) return null;
      return result as unknown as CaptureStatePayload;
    },
  };
}

/** Default API bound to this page's own `?monitor=` index. */
export const captureAPI: CaptureApi = createCaptureApi(
  (() => {
    try {
      const match = /[?&]monitor=(\d+)/.exec(window.location.search || "");
      return match ? Math.max(0, parseInt(match[1], 10) || 0) : 0;
    } catch {
      return 0;
    }
  })()
);
