/*
 * Capture overlay session controller (R2 P5).
 *
 * This hook owns the mutable session state that used to live in the closure of
 * `web/capture.js`: generation-guarded polling of `capture_monitor_info`,
 * `capture_ready`, global physical selection math, the QQ-style hover/loupe,
 * toolbar actions, annotation engine lifecycle, colour picking and the manual
 * long-screenshot live mode (contract §10 / §11).
 *
 * The React tree only renders the snapshot and calls the small action surface
 * returned here. Pointer/keyboard listeners are document/window listeners, like
 * the old page, because the annotation engine attaches its own canvas pointer
 * listeners and the text-area overlay is appended directly to <body>.
 */
import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, RefObject } from "react";

import {
  CaptureAnnotate,
  type AnnotationEditor,
  type AnnotationHistoryState,
  type AnnotationOptions,
  type AnnotationTool,
  type SelectionRect,
} from "@/lib/annotation-editor";
import type {
  CaptureApi,
  CaptureHoverResult,
  CaptureLegacyProgress,
  CaptureLongshotOutcome,
  CaptureMonitorInfo,
  CaptureSelectionStatePayload,
  CaptureStatePayload,
} from "@/lib/capture/api";
import {
  CLICK_SLOP,
  DEFAULT_CAPTURE_SKILLS,
  GENERIC_LOAD_ERROR,
  HINT_FADE_MS,
  HINT_VISIBLE_MS,
  HOVER_THROTTLE_MS,
  MIN_SELECTION_PHYSICAL,
  MONITOR_POLL_ATTEMPTS,
  MONITOR_POLL_INTERVAL,
  READY_RETRIES,
  READY_RETRY_DELAY,
  SELECT_BROADCAST_MS,
  TOAST_MS,
  clamp,
  collectCustomImageSkills,
  currentDpr,
  dprFrom,
  errorMessage,
  globalToLocalRect,
  isConfigEnabled,
  isCrossScreenSelection,
  layoutBoundsFor,
  localToPhysicalPoint,
  normalizeCaptureSkills,
  normalizeGlobalRect,
  ownerForRect,
  physicalRect,
  pointFromEvent,
  pointInRect,
  positiveNumber,
  rawPointFromEvent,
  resolveMonitors,
  sameGlobalRect,
  sameLocalRect,
  selectionBoundsFor,
  selectionCoversViewport,
  viewportSize,
} from "@/lib/capture/model";
import type {
  CaptureColorPanel,
  CaptureDrag,
  CaptureRect,
  CaptureTone,
  CustomImageSkill,
  HandleDir,
  MonitorInfo,
  Point,
  Size,
} from "@/lib/capture/model";
import { normalizeHex } from "@/lib/capture/color";
import { normalizeLocale, type TranslateFunction } from "@/lib/i18n";

export interface CaptureToastState {
  message: string;
  tone: CaptureTone;
}

export interface CaptureLoupeState {
  x: number;
  y: number;
  color: string;
  copied: boolean;
}

export interface CaptureSnapshot {
  monitor: number;
  generation: number;
  armedCount: number;
  readyCount: number;
  phase: "selecting" | "editing";
  shotReady: boolean;
  dataUrl: string;
  imageWidth: number;
  imageHeight: number;
  originX: number;
  originY: number;
  layout: MonitorInfo[];
  layoutBounds: CaptureRect | null;
  selection: CaptureRect | null;
  selectionOwner: number;
  /** Local CSS intersection of `selection` with this overlay. */
  rect: CaptureRect | null;
  crossScreen: boolean;
  drag: CaptureDrag | null;
  hoverLocal: CaptureRect | null;
  hoverGlobal: CaptureRect | null;
  viewWidth: number;
  viewHeight: number;
  dpr: number;
  busy: boolean;
  closed: boolean;
  tool: AnnotationTool | null;
  options: AnnotationOptions;
  longshotActive: boolean;
  longshotLegacy: boolean;
  longshotProgress: { frame: number; height: number } | null;
  pickingColor: boolean;
  compact: boolean;
  captureSkills: string[];
  customSkills: Record<string, CustomImageSkill>;
  preset: { skillId: string; label: string } | null;
  targetLang: string;
  loadError: { key: string; detail: string } | null;
  errorVisible: boolean;
  toast: CaptureToastState | null;
  hintKey: string | null;
  hintFading: boolean;
  colorPanel: CaptureColorPanel;
  loupe: CaptureLoupeState | null;
  overSelection: boolean;
}

export interface CaptureActions {
  beginCapture(index?: number): void;
  handleImageLoaded(): void;
  handleImageError(): void;
  retryLoad(): void;
  closeError(): void;
  selectTool(id: string | null): void;
  setEditorOption(key: keyof AnnotationOptions, value: unknown): void;
  setShapeMode(mode: string): void;
  setColorPanel(panel: CaptureColorPanel): void;
  startColorPicking(): void;
  handleBarAction(action: string, skillId?: string): void;
  handlePreset(): void;
  beginResize(event: ReactMouseEvent<HTMLElement>, dir: HandleDir): void;
}

export interface CaptureSessionController {
  snapshot: CaptureSnapshot;
  history: AnnotationHistoryState;
  imageRef: RefObject<HTMLImageElement>;
  canvasRef: RefObject<HTMLCanvasElement>;
  barRef: RefObject<HTMLDivElement>;
  paletteRef: RefObject<HTMLDivElement>;
  sizeRef: RefObject<HTMLDivElement>;
  actions: CaptureActions;
}

interface CaptureHandlers {
  beginCapture(index?: number): void;
  onArmed(): void;
  onSelectionState(payload: CaptureSelectionStatePayload): void;
  onCopyColor(): void;
  onLongshotStarted(): void;
  onLongshotCancelled(): void;
  onLegacyProgress(payload: CaptureLegacyProgress): void;
  onLegacyDone(payload: CaptureLongshotOutcome): void;
  onMouseDown(event: MouseEvent): void;
  onMouseMove(event: MouseEvent): void;
  onMouseUp(event: MouseEvent): void;
  onKeyDown(event: KeyboardEvent): void;
  onBlur(): void;
  onMouseOut(event: MouseEvent): void;
  onResize(): void;
  onContextMenu(event: MouseEvent): void;
  onColorPickPointerDown(event: PointerEvent): void;
  onDocumentPointerDownCapture(event: PointerEvent): void;
  handleImageLoaded(): void;
  handleImageError(): void;
}

export interface UseCaptureSessionArgs {
  api: CaptureApi;
  t: TranslateFunction;
  onLocale?: (locale: "zh" | "en") => void;
  search?: string;
}

function createInitialSnapshot(monitor: number, view: Size, dpr: number): CaptureSnapshot {
  return {
    monitor,
    generation: 0,
    armedCount: 0,
    readyCount: 0,
    phase: "selecting",
    shotReady: false,
    dataUrl: "",
    imageWidth: 0,
    imageHeight: 0,
    originX: 0,
    originY: 0,
    layout: [],
    layoutBounds: null,
    selection: null,
    selectionOwner: -1,
    rect: null,
    crossScreen: false,
    drag: null,
    hoverLocal: null,
    hoverGlobal: null,
    viewWidth: view.width,
    viewHeight: view.height,
    dpr: dprFrom(dpr),
    busy: false,
    closed: false,
    tool: null,
    options: { ...CaptureAnnotate.DEFAULT_OPTIONS },
    longshotActive: false,
    longshotLegacy: false,
    longshotProgress: null,
    pickingColor: false,
    compact: false,
    captureSkills: [...DEFAULT_CAPTURE_SKILLS],
    customSkills: {},
    preset: null,
    targetLang: "auto",
    loadError: null,
    errorVisible: false,
    toast: null,
    hintKey: null,
    hintFading: false,
    colorPanel: "none",
    loupe: null,
    overSelection: false,
  };
}

function copyRect(rect: CaptureRect): CaptureRect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

function debugWindow(): Record<string, unknown> {
  return window as unknown as Record<string, unknown>;
}

function isUiTarget(target: EventTarget | null): boolean {
  const element = target as Element | null;
  if (!element || typeof element.closest !== "function") return false;
  return !!element.closest(
    ".capture-bar, .capture-error-bar, .selection-handle, #capture-palette, #palette-color-popover, #palette-custom-color, #capture-longshot-progress, #capture-loupe"
  );
}

function rectFromUnknown(raw: unknown): CaptureRect | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const rect = {
    x: Math.round(Number(value.x) || 0),
    y: Math.round(Number(value.y) || 0),
    width: Math.max(0, Math.round(Number(value.width) || 0)),
    height: Math.max(0, Math.round(Number(value.height) || 0)),
  };
  if (rect.width <= 0 || rect.height <= 0) return null;
  return rect;
}

export function useCaptureSession({ api, t, onLocale, search }: UseCaptureSessionArgs): CaptureSessionController {
  const initialRef = useRef<{ monitor: number; view: Size; dpr: number } | null>(null);
  if (!initialRef.current) {
    const searchString = search ?? (typeof window !== "undefined" ? window.location.search : "");
    const match = /[?&]monitor=(\d+)/.exec(searchString || "");
    initialRef.current = {
      monitor: match ? Math.max(0, parseInt(match[1], 10) || 0) : 0,
      view: viewportSize(),
      dpr: currentDpr(),
    };
  }
  const initial = initialRef.current;

  const snapRef = useRef<CaptureSnapshot | null>(null);
  if (!snapRef.current) snapRef.current = createInitialSnapshot(initial.monitor, initial.view, initial.dpr);
  const [snapshot, setSnapshot] = useState<CaptureSnapshot>(() => snapRef.current as CaptureSnapshot);
  const [history, setHistoryState] = useState<AnnotationHistoryState>({
    canUndo: false,
    canRedo: false,
    hasAnnotations: false,
  });
  const historyRef = useRef<AnnotationHistoryState>(history);
  historyRef.current = history;

  const apiRef = useRef(api);
  apiRef.current = api;
  const tRef = useRef(t);
  tRef.current = t;
  const onLocaleRef = useRef(onLocale);
  onLocaleRef.current = onLocale;

  const imageRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<AnnotationEditor | null>(null);

  const generationRef = useRef(0);
  const readySignaledRef = useRef(false);
  const pollTimerRef = useRef<number | null>(null);
  const readyTimerRef = useRef<number | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const hoverPendingRef = useRef<Point | null>(null);
  const hoverSeqRef = useRef(0);
  const hoverOwnerRef = useRef(-1);
  const clickSeqRef = useRef(0);
  const broadcastTimerRef = useRef<number | null>(null);
  const broadcastAtRef = useRef(0);
  const loupePendingRef = useRef<Point | null>(null);
  const loupeTimerRef = useRef<number | null>(null);
  const loupeFrameRef = useRef<number | null>(null);
  const loupeCopyTimerRef = useRef<number | null>(null);
  const samplerRef = useRef<CanvasRenderingContext2D | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const hintFadeTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const paintTimerRef = useRef<number | null>(null);
  const handlersRef = useRef<CaptureHandlers | null>(null);

  /* ------------------------------------------------------------------ */
  /* Snapshot helpers                                                    */
  /* ------------------------------------------------------------------ */

  function fallbackMonitorFor(s: CaptureSnapshot): MonitorInfo {
    return {
      index: s.monitor,
      x: s.originX,
      y: s.originY,
      width: s.imageWidth || Math.round(s.viewWidth * s.dpr),
      height: s.imageHeight || Math.round(s.viewHeight * s.dpr),
    };
  }

  function currentMonitorRectFor(s: CaptureSnapshot): MonitorInfo {
    for (const monitor of s.layout) {
      if (monitor.index === s.monitor) return monitor;
    }
    return fallbackMonitorFor(s);
  }

  function monitorsFor(s: CaptureSnapshot): MonitorInfo[] {
    return resolveMonitors(s.layout, fallbackMonitorFor(s));
  }

  function boundsFor(s: CaptureSnapshot): CaptureRect {
    return selectionBoundsFor(s.layoutBounds, currentMonitorRectFor(s));
  }

  function commit(patch: Partial<CaptureSnapshot>): CaptureSnapshot {
    const current = snapRef.current as CaptureSnapshot;
    const next: CaptureSnapshot = { ...current, ...patch };
    next.dpr = dprFrom(next.dpr);
    const monitor = currentMonitorRectFor(next);
    const monitors = resolveMonitors(next.layout, monitor);
    next.crossScreen =
      !next.closed &&
      next.phase === "editing" &&
      !!next.selection &&
      isCrossScreenSelection(next.selection, monitors);
    next.rect = next.selection
      ? globalToLocalRect(
          next.selection,
          { x: next.originX, y: next.originY },
          next.dpr,
          { width: next.viewWidth, height: next.viewHeight }
        )
      : null;
    snapRef.current = next;
    try {
      debugWindow().__captureState = next;
    } catch {
      /* diagnostics only */
    }
    setSnapshot(next);
    return next;
  }

  function updateHistory(next: AnnotationHistoryState): void {
    historyRef.current = next;
    setHistoryState(next);
  }

  function syncCanvasVisibility(historyOverride?: AnnotationHistoryState): void {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const s = snapRef.current as CaptureSnapshot;
    const hasAnnotations = (historyOverride || historyRef.current).hasAnnotations;
    const visible =
      !!editorRef.current && s.shotReady && !s.closed && (s.tool !== null || hasAnnotations);
    canvas.hidden = !visible;
  }

  function onAnnotationHistory(next: AnnotationHistoryState): void {
    updateHistory(next);
    syncCanvasVisibility(next);
  }

  function refreshAnnotationClip(): void {
    const editor = editorRef.current;
    if (!editor || !historyRef.current.hasAnnotations) return;
    try {
      /* `selectAnnotationAt` outside every box clears the selection and
       * schedules a render, which re-applies the crop clip after the selection
       * moved/resized (the engine's public surface has no explicit invalidate). */
      const selectAt = (editor as unknown as { selectAnnotationAt?: (x: number, y: number) => unknown })
        .selectAnnotationAt;
      if (typeof selectAt === "function") selectAt.call(editor, -1, -1);
    } catch {
      /* annotation layer is optional */
    }
  }

  function editorInteracting(editor: AnnotationEditor): boolean {
    const candidate = (editor as unknown as { isInteracting?: () => boolean }).isInteracting;
    if (typeof candidate !== "function") return false;
    try {
      return !!candidate.call(editor);
    } catch {
      return false;
    }
  }

  function clearTimer(ref: { current: number | null }): void {
    if (ref.current !== null) {
      window.clearTimeout(ref.current);
      ref.current = null;
    }
  }

  function cancelLoupeFrame(): void {
    if (loupeFrameRef.current === null) return;
    window.cancelAnimationFrame?.(loupeFrameRef.current);
    window.clearTimeout(loupeFrameRef.current);
    loupeFrameRef.current = null;
  }

  function hideHint(): void {
    clearTimer(hintTimerRef);
    clearTimer(hintFadeTimerRef);
    const s = snapRef.current as CaptureSnapshot;
    if (s.hintKey === null && !s.hintFading) return;
    commit({ hintKey: null, hintFading: false });
  }

  function showHint(key: string): void {
    clearTimer(hintTimerRef);
    clearTimer(hintFadeTimerRef);
    commit({ hintKey: key, hintFading: false });
    hintTimerRef.current = window.setTimeout(() => {
      hintTimerRef.current = null;
      commit({ hintFading: true });
      hintFadeTimerRef.current = window.setTimeout(() => {
        hintFadeTimerRef.current = null;
        commit({ hintKey: null, hintFading: false });
      }, HINT_FADE_MS);
    }, HINT_VISIBLE_MS);
  }

  function toastNow(message: string, tone: CaptureTone = "info", duration: number = TOAST_MS): void {
    clearTimer(toastTimerRef);
    commit({ toast: { message: String(message || ""), tone } });
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      commit({ toast: null });
    }, duration);
  }

  /* ------------------------------------------------------------------ */
  /* Annotation engine + toolbar actions                                 */
  /* ------------------------------------------------------------------ */

  function resetAnnotations(): void {
    const editor = editorRef.current;
    if (editor) {
      try {
        editor.reset();
        editor.setTool(null);
      } catch {
        /* ignore broken canvas */
      }
    }
    updateHistory({ canUndo: false, canRedo: false, hasAnnotations: false });
    commit({
      tool: null,
      longshotActive: false,
      longshotLegacy: false,
      longshotProgress: null,
      pickingColor: false,
      colorPanel: "none",
    });
    syncCanvasVisibility();
  }

  function applyTool(next: AnnotationTool | null): void {
    commit({ tool: next, overSelection: false });
    const editor = editorRef.current;
    if (editor) {
      try {
        editor.setTool(next);
      } catch {
        /* ignore */
      }
      if (next === "shape") commit({ options: editor.getOptions() });
    }
    if (next) {
      hideHint();
    } else {
      commit({ pickingColor: false, colorPanel: "none" });
    }
    syncCanvasVisibility();
  }

  function selectTool(id: string | null): void {
    let next: string | null = id ? String(id).trim().toLowerCase() : null;
    const s = snapRef.current as CaptureSnapshot;
    if (next) {
      if (!isConfigEnabled(s.captureSkills, next)) return;
      if (!(CaptureAnnotate.TOOLS as readonly string[]).includes(next)) return;
      if (s.tool === next) next = null;
    }
    if ((next as string | null) === s.tool) return;
    applyTool(next as AnnotationTool | null);
  }

  function setEditorOption(key: keyof AnnotationOptions, value: unknown): void {
    const editor = editorRef.current;
    if (!editor) return;
    try {
      editor.setOption(key, value);
      if (key === "color" && typeof value === "string") {
        const normalized = normalizeHex(value);
        if (normalized) editor.setOption("color", normalized);
      }
      commit({ options: editor.getOptions() });
    } catch {
      /* ignore invalid option */
    }
  }

  function setShapeMode(mode: string): void {
    const editor = editorRef.current;
    if (!editor) return;
    try {
      editor.setShapeMode(mode);
      commit({ options: editor.getOptions() });
    } catch {
      /* ignore */
    }
  }

  function setColorPanel(panel: CaptureColorPanel): void {
    if ((snapRef.current as CaptureSnapshot).colorPanel === panel) return;
    commit({ colorPanel: panel });
  }

  function stopColorPicking(): void {
    if (!(snapRef.current as CaptureSnapshot).pickingColor) return;
    commit({ pickingColor: false });
  }

  function startColorPicking(): void {
    const s = snapRef.current as CaptureSnapshot;
    if (s.pickingColor) return;
    const editor = editorRef.current;
    if (!editor || typeof editor.sampleColor !== "function") {
      toastNow(tRef.current("capture.toast.pickColorUnavailable"), "error", 2200);
      return;
    }
    commit({ pickingColor: true, colorPanel: "none" });
  }

  function onColorPickPointerDown(event: PointerEvent): void {
    const s = snapRef.current as CaptureSnapshot;
    if (!s.pickingColor) return;
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    let color: string | null = null;
    try {
      const editor = editorRef.current;
      color =
        editor && typeof editor.sampleColor === "function"
          ? (editor.sampleColor(event.clientX, event.clientY) as string | null)
          : null;
    } catch {
      color = null;
    }
    stopColorPicking();
    if (color) {
      setEditorOption("color", color);
      toastNow(tRef.current("capture.toast.colorPicked", { color }), "success", 2200);
    } else {
      toastNow(tRef.current("capture.toast.colorUnavailable"), "error", 2200);
    }
  }

  function failureText(result: { error?: string; hint?: string } | null | undefined, fallback: string): string {
    const message = (result && result.error) || fallback;
    const hint = (result && result.hint) || "";
    return hint ? String(message) + tRef.current("common.detailSeparator") + String(hint) : String(message);
  }

  function canInteract(s: CaptureSnapshot): boolean {
    return !s.closed && s.shotReady && !!s.selection && s.phase === "editing";
  }

  function exportAnnotations(): string {
    const editor = editorRef.current;
    const s = snapRef.current as CaptureSnapshot;
    if (!editor || !editor.hasAnnotations() || !s.rect) return "";
    try {
      return editor.renderToPng(copyRect(s.rect)) || "";
    } catch {
      return "";
    }
  }

  function closeOverlay(): void {
    if ((snapRef.current as CaptureSnapshot).closed) return;
    clearTimer(pollTimerRef);
    clearTimer(hoverTimerRef);
    clearTimer(loupeTimerRef);
    cancelLoupeFrame();
    clearTimer(loupeCopyTimerRef);
    clearTimer(hintTimerRef);
    clearTimer(hintFadeTimerRef);
    clearTimer(toastTimerRef);
    clearTimer(broadcastTimerRef);
    clearTimer(readyTimerRef);
    clearTimer(paintTimerRef);
    hoverPendingRef.current = null;
    loupePendingRef.current = null;
    commit({
      closed: true,
      drag: null,
      overSelection: false,
      pickingColor: false,
      colorPanel: "none",
      longshotActive: false,
      longshotLegacy: false,
      longshotProgress: null,
      hintKey: null,
      hintFading: false,
      toast: null,
      loupe: null,
    });
    const currentApi = apiRef.current;
    if (currentApi && typeof currentApi.close === "function") {
      try {
        const pending = currentApi.close();
        if (pending && typeof (pending as Promise<unknown>).catch === "function") {
          void (pending as Promise<unknown>).catch(() => undefined);
        }
      } catch {
        /* the window is going away; nothing to report */
      }
    }
  }

  function cancelCapture(): void {
    if ((snapRef.current as CaptureSnapshot).closed) return;
    if ((snapRef.current as CaptureSnapshot).tool) applyTool(null);
    closeOverlay();
  }

  function copyImage(): void {
    const s = snapRef.current as CaptureSnapshot;
    const currentApi = apiRef.current;
    if (!canInteract(s) || s.busy) return;
    if (!currentApi || typeof currentApi.copy !== "function") {
      toastNow(tRef.current("capture.serviceUnavailable"), "error", TOAST_MS);
      return;
    }
    commit({ busy: true });
    const generation = generationRef.current;
    const annotations = exportAnnotations();
    const rect = physicalRect(s.rect, { width: s.imageWidth, height: s.imageHeight }, { width: s.viewWidth, height: s.viewHeight });
    const selection = s.selection ? copyRect(s.selection) : null;
    let request: Promise<{ ok: boolean; error?: string; hint?: string }>;
    try {
      request = Promise.resolve(currentApi.copy(s.monitor, rect, annotations, selection));
    } catch (error) {
      request = Promise.reject(error);
    }
    Promise.resolve(request).then(
      (result) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (cur.closed || generation !== generationRef.current) return;
        commit({ busy: false });
        if (result && result.ok) return;
        toastNow(
          tRef.current("capture.toast.copyFailed", {
            error: failureText(result, tRef.current("common.unknownError")),
          }),
          "error",
          TOAST_MS
        );
      },
      (error) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (cur.closed || generation !== generationRef.current) return;
        commit({ busy: false });
        toastNow(
          tRef.current("capture.toast.copyFailed", {
            error: errorMessage(error, tRef.current("common.unknownError")),
          }),
          "error",
          TOAST_MS
        );
      }
    );
  }

  function runSkill(action: string, skillId: string): void {
    const s = snapRef.current as CaptureSnapshot;
    const currentApi = apiRef.current;
    if (!canInteract(s) || s.busy) return;
    if (!currentApi || typeof currentApi.skill !== "function") {
      toastNow(tRef.current("capture.serviceUnavailable"), "error", TOAST_MS);
      return;
    }
    commit({ busy: true });
    const generation = generationRef.current;
    const annotations = exportAnnotations();
    const rect = physicalRect(s.rect, { width: s.imageWidth, height: s.imageHeight }, { width: s.viewWidth, height: s.viewHeight });
    const selection = s.selection ? copyRect(s.selection) : null;
    const requestId = `capture-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let request: Promise<{ ok: boolean; clipboard?: boolean; error?: string; hint?: string }>;
    try {
      request = Promise.resolve(
        currentApi.skill(
          requestId,
          s.monitor,
          rect,
          action,
          skillId || "",
          s.targetLang || "auto",
          annotations,
          selection
        )
      );
    } catch (error) {
      request = Promise.reject(error);
    }
    Promise.resolve(request).then(
      (result) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (cur.closed || generation !== generationRef.current) return;
        commit({ busy: false });
        if (result && result.ok) return;
        toastNow(
          tRef.current("capture.toast.processFailed", {
            error: failureText(result, tRef.current("capture.toast.requestFailed")),
          }),
          "error",
          TOAST_MS
        );
      },
      (error) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (cur.closed || generation !== generationRef.current) return;
        commit({ busy: false });
        toastNow(
          tRef.current("capture.toast.processFailed", {
            error: errorMessage(error, tRef.current("common.unknownError")),
          }),
          "error",
          TOAST_MS
        );
      }
    );
  }

  function pinImage(): void {
    const s = snapRef.current as CaptureSnapshot;
    const currentApi = apiRef.current;
    if (!isConfigEnabled(s.captureSkills, "pin")) return;
    if (!canInteract(s) || s.busy || s.longshotActive) return;
    if (!currentApi || typeof currentApi.pin !== "function") {
      toastNow(tRef.current("capture.serviceUnavailable"), "error", TOAST_MS);
      return;
    }
    commit({ busy: true });
    const generation = generationRef.current;
    const annotations = exportAnnotations();
    const rect = physicalRect(s.rect, { width: s.imageWidth, height: s.imageHeight }, { width: s.viewWidth, height: s.viewHeight });
    const selection = s.selection ? copyRect(s.selection) : null;
    let request: Promise<{ ok: boolean; error?: string; hint?: string }>;
    try {
      request = Promise.resolve(currentApi.pin(s.monitor, rect, annotations, selection));
    } catch (error) {
      request = Promise.reject(error);
    }
    Promise.resolve(request).then(
      (result) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (cur.closed || generation !== generationRef.current) return;
        commit({ busy: false });
        if (result && result.ok) {
          toastNow(tRef.current("capture.toast.pinned"), "success", 1600);
          closeOverlay();
          return;
        }
        toastNow(
          tRef.current("capture.toast.pinFailed", {
            error: failureText(result, tRef.current("common.unknownError")),
          }),
          "error",
          TOAST_MS
        );
      },
      (error) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (cur.closed || generation !== generationRef.current) return;
        commit({ busy: false });
        toastNow(
          tRef.current("capture.toast.pinFailed", {
            error: errorMessage(error, tRef.current("common.unknownError")),
          }),
          "error",
          TOAST_MS
        );
      }
    );
  }

  function handleBarAction(action: string, skillId?: string): void {
    if (action === "confirm") copyImage();
    else if (action === "ocr" || action === "translate" || action === "explain") runSkill(action, "");
    else if (action === "custom") runSkill("custom", String(skillId || ""));
    else if (action === "pin") pinImage();
    else if (action === "longshot") startLongshot();
    else if (action === "undo") editorRef.current?.undo();
    else if (action === "redo") editorRef.current?.redo();
    else if (action === "cancel") cancelCapture();
  }

  function handlePreset(): void {
    const s = snapRef.current as CaptureSnapshot;
    if (!s.preset || !canInteract(s) || s.busy) return;
    runSkill("custom", s.preset.skillId);
  }

  /* ------------------------------------------------------------------ */
  /* Loupe                                                               */
  /* ------------------------------------------------------------------ */

  function hideLoupe(): void {
    clearTimer(loupeTimerRef);
    cancelLoupeFrame();
    clearTimer(loupeCopyTimerRef);
    loupePendingRef.current = null;
    if ((snapRef.current as CaptureSnapshot).loupe !== null) commit({ loupe: null });
  }

  function samplePixel(centerX: number, centerY: number): string {
    const image = imageRef.current;
    if (!image) return "#000000";
    let context = samplerRef.current;
    if (!context) {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      context = canvas.getContext("2d", { willReadFrequently: true });
      samplerRef.current = context;
    }
    if (!context) return "#000000";
    try {
      const naturalWidth = image.naturalWidth || snapRef.current?.imageWidth || 1;
      const naturalHeight = image.naturalHeight || snapRef.current?.imageHeight || 1;
      const x = clamp(centerX, 0, Math.max(0, Math.min(snapRef.current?.imageWidth || naturalWidth, naturalWidth) - 1));
      const y = clamp(centerY, 0, Math.max(0, Math.min(snapRef.current?.imageHeight || naturalHeight, naturalHeight) - 1));
      context.clearRect(0, 0, 1, 1);
      context.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
      const data = context.getImageData(0, 0, 1, 1).data;
      return (
        "#" +
        [data[0], data[1], data[2]]
          .map((value) => ("0" + value.toString(16)).slice(-2))
          .join("")
          .toUpperCase()
      );
    } catch {
      return "#000000";
    }
  }

  function flushLoupe(): void {
    const point = loupePendingRef.current;
    loupePendingRef.current = null;
    const s = snapRef.current as CaptureSnapshot;
    if (!point || !s.shotReady || s.closed) return;
    if (s.pickingColor || (s.phase === "editing" && s.tool)) {
      if (s.loupe !== null) commit({ loupe: null });
      return;
    }
    const imageWidth = s.imageWidth || s.viewWidth;
    const imageHeight = s.imageHeight || s.viewHeight;
    if (imageWidth <= 0 || imageHeight <= 0) return;
    const scaleX = imageWidth / s.viewWidth;
    const scaleY = imageHeight / s.viewHeight;
    const centerX = clamp(Math.floor(point.x * scaleX), 0, imageWidth - 1);
    const centerY = clamp(Math.floor(point.y * scaleY), 0, imageHeight - 1);
    const color = samplePixel(centerX, centerY);
    const previous = s.loupe;
    commit({
      loupe: {
        x: point.x,
        y: point.y,
        color,
        copied: !!(previous && previous.copied && previous.color === color),
      },
    });
  }

  function updateLoupe(point: Point, event: MouseEvent | null): void {
    const s = snapRef.current as CaptureSnapshot;
    if (!s.shotReady || s.closed) {
      hideLoupe();
      return;
    }
    if (isUiTarget(event ? event.target : null) || s.pickingColor || (s.phase === "editing" && s.tool)) {
      hideLoupe();
      return;
    }
    loupePendingRef.current = point;
    // Coalesce pointer moves to one sample per display frame. The old 40ms
    // timer capped the loupe at ~25fps; rAF keeps the native cursor cadence.
    if (loupeFrameRef.current !== null) return;
    if (typeof window.requestAnimationFrame === "function") {
      loupeFrameRef.current = window.requestAnimationFrame(() => {
        loupeFrameRef.current = null;
        flushLoupe();
      });
    } else {
      loupeFrameRef.current = window.setTimeout(() => {
        loupeFrameRef.current = null;
        flushLoupe();
      }, 0);
    }
  }

  function copyLoupeColor(): boolean {
    const s = snapRef.current as CaptureSnapshot;
    if (!s.loupe || !s.loupe.color) return false;
    const color = s.loupe.color;
    const currentApi = apiRef.current;
    if (currentApi && typeof currentApi.copyText === "function") {
      try {
        const pending = currentApi.copyText(color);
        if (pending && typeof (pending as Promise<unknown>).catch === "function") {
          void (pending as Promise<unknown>).catch(() => undefined);
        }
      } catch {
        /* the hint still shows the colour */
      }
    }
    commit({ loupe: { ...s.loupe, copied: true } });
    clearTimer(loupeCopyTimerRef);
    loupeCopyTimerRef.current = window.setTimeout(() => {
      loupeCopyTimerRef.current = null;
      const cur = snapRef.current as CaptureSnapshot;
      if (cur.loupe) commit({ loupe: { ...cur.loupe, copied: false } });
    }, 1200);
    return true;
  }

  function requestLoupeCopy(): void {
    const currentApi = apiRef.current;
    if (!currentApi || typeof currentApi.broadcastCopyColor !== "function") {
      copyLoupeColor();
      return;
    }
    try {
      const pending = currentApi.broadcastCopyColor();
      if (pending === undefined) copyLoupeColor();
    } catch {
      copyLoupeColor();
    }
  }

  function onCopyColor(): void {
    if ((snapRef.current as CaptureSnapshot).loupe) copyLoupeColor();
  }

  /* ------------------------------------------------------------------ */
  /* Cross-overlay selection sync + hover                                */
  /* ------------------------------------------------------------------ */

  function broadcastSelection(): void {
    const s = snapRef.current as CaptureSnapshot;
    if (
      s.phase === "selecting" &&
      s.drag &&
      s.drag.mode === "select" &&
      !s.drag.moved &&
      s.drag.snapGlobal
    ) {
      broadcastHover(s.drag.snapGlobal);
      return;
    }
    const currentApi = apiRef.current;
    if (!currentApi || typeof currentApi.broadcastSelection !== "function") return;
    try {
      const rect = s.phase === "editing" || s.selection ? (s.selection ? copyRect(s.selection) : null) : null;
      currentApi.broadcastSelection(s.phase, rect, s.phase === "editing" ? s.selectionOwner : s.monitor);
    } catch {
      /* other overlays keep their last rendered slice */
    }
  }

  function broadcastSelectionThrottled(): void {
    const now = Date.now();
    if (now - broadcastAtRef.current >= SELECT_BROADCAST_MS) {
      broadcastAtRef.current = now;
      broadcastSelection();
      return;
    }
    if (broadcastTimerRef.current !== null) return;
    broadcastTimerRef.current = window.setTimeout(() => {
      broadcastTimerRef.current = null;
      broadcastAtRef.current = Date.now();
      broadcastSelection();
    }, SELECT_BROADCAST_MS);
  }

  function broadcastSelectionReset(): void {
    const currentApi = apiRef.current;
    if (!currentApi || typeof currentApi.broadcastSelection !== "function") return;
    try {
      currentApi.broadcastSelection("selecting", null, (snapRef.current as CaptureSnapshot).monitor);
    } catch {
      /* ignore */
    }
  }

  function broadcastHover(rect: CaptureRect | null): void {
    const currentApi = apiRef.current;
    if (!currentApi || typeof currentApi.broadcastSelection !== "function") return;
    try {
      currentApi.broadcastSelection(
        "selecting",
        rect ? copyRect(rect) : null,
        -2 - (snapRef.current as CaptureSnapshot).monitor
      );
    } catch {
      /* ignore */
    }
  }

  function requestHover(point: Point): void {
    const currentApi = apiRef.current;
    if (!currentApi || typeof currentApi.hover !== "function") return;
    const s = snapRef.current as CaptureSnapshot;
    hoverPendingRef.current = localToPhysicalPoint(point, { x: s.originX, y: s.originY }, s.dpr);
    if (hoverTimerRef.current !== null) return;
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      flushHover();
    }, HOVER_THROTTLE_MS);
  }

  function flushHover(): void {
    const pending = hoverPendingRef.current;
    hoverPendingRef.current = null;
    const currentApi = apiRef.current;
    if (!pending || !currentApi || typeof currentApi.hover !== "function") return;
    const generation = generationRef.current;
    const sequence = ++hoverSeqRef.current;
    let request: Promise<CaptureHoverResult | null>;
    try {
      request = Promise.resolve(currentApi.hover(pending.x, pending.y));
    } catch (error) {
      request = Promise.reject(error);
    }
    Promise.resolve(request).then(
      (result) => {
        const s = snapRef.current as CaptureSnapshot;
        if (generation !== generationRef.current || sequence !== hoverSeqRef.current || s.closed) return;
        if (s.phase !== "selecting" || s.drag) return;
        const rect = result && result.ok && result.rect ? rectFromUnknown(result.rect) : null;
        setHoverRect(rect, generation);
      },
      () => {
        /* keep the previous snap; the next mousemove retries */
      }
    );
  }

  function setHoverRect(globalRect: CaptureRect | null, generation: number): void {
    const s = snapRef.current as CaptureSnapshot;
    if (generation !== generationRef.current || s.closed) return;
    const local = globalRect
      ? globalToLocalRect(globalRect, { x: s.originX, y: s.originY }, s.dpr, {
          width: s.viewWidth,
          height: s.viewHeight,
        })
      : null;
    const changed = !sameGlobalRect(globalRect, s.hoverGlobal) || hoverOwnerRef.current !== s.monitor;
    hoverOwnerRef.current = s.monitor;
    const sameLocal = sameLocalRect(local, s.hoverLocal);
    commit({ hoverGlobal: globalRect ? copyRect(globalRect) : null, hoverLocal: local });
    if (changed) broadcastHover(globalRect);
    if (sameLocal) return;
  }

  function clearHover(): void {
    hoverSeqRef.current += 1;
    clickSeqRef.current += 1;
    clearTimer(hoverTimerRef);
    hoverPendingRef.current = null;
    const s = snapRef.current as CaptureSnapshot;
    if (hoverOwnerRef.current === s.monitor) broadcastHover(null);
    hoverOwnerRef.current = -1;
    if (s.hoverGlobal !== null || s.hoverLocal !== null) commit({ hoverGlobal: null, hoverLocal: null });
  }

  function requestInitialHover(): void {
    const currentApi = apiRef.current;
    if (!currentApi || typeof currentApi.cursor !== "function") return;
    const generation = generationRef.current;
    const sequence = hoverSeqRef.current;
    let request: Promise<{ ok: boolean; x?: number; y?: number; active?: boolean }>;
    try {
      request = Promise.resolve(currentApi.cursor());
    } catch (error) {
      request = Promise.reject(error);
    }
    Promise.resolve(request).then(
      (result) => {
        const s = snapRef.current as CaptureSnapshot;
        if (
          generation !== generationRef.current ||
          sequence !== hoverSeqRef.current ||
          s.drag ||
          s.closed ||
          s.phase !== "selecting"
        ) {
          return;
        }
        if (!result || !result.ok || result.active !== true) return;
        if (!Number.isFinite(result.x) || !Number.isFinite(result.y)) return;
        const point = {
          x: ((result.x as number) - s.originX) / s.dpr,
          y: ((result.y as number) - s.originY) / s.dpr,
        };
        if (point.x < 0 || point.y < 0 || point.x > s.viewWidth || point.y > s.viewHeight) return;
        requestHover(point);
      },
      () => {
        /* snapping is optional */
      }
    );
  }

  function onSelectionState(payload: CaptureSelectionStatePayload): void {
    const s = snapRef.current as CaptureSnapshot;
    if (!payload || s.closed || !s.shotReady) return;
    if (payload.phase === "selecting" && Number(payload.owner) <= -2) {
      const hoverOwner = -2 - Number(payload.owner);
      if (hoverOwner === s.monitor || s.drag || s.selection || s.phase !== "selecting") return;
      if (!payload.rect && hoverOwnerRef.current !== hoverOwner) return;
      hoverOwnerRef.current = payload.rect ? hoverOwner : -1;
      const globalRect = payload.rect ? rectFromUnknown(payload.rect) : null;
      commit({
        hoverGlobal: globalRect ? copyRect(globalRect) : null,
        hoverLocal: globalRect
          ? globalToLocalRect(globalRect, { x: s.originX, y: s.originY }, s.dpr, {
              width: s.viewWidth,
              height: s.viewHeight,
            })
          : null,
      });
      return;
    }
    const phase: "selecting" | "editing" = payload.phase === "editing" ? "editing" : "selecting";
    const rect = payload.rect ? rectFromUnknown(payload.rect) : null;
    if (phase === s.phase && sameGlobalRect(rect, s.selection)) {
      guardCrossScreen();
      return;
    }
    if (s.drag && phase !== "editing") return;
    const wasEditing = s.phase === "editing";
    commit({
      phase,
      selection: rect,
      selectionOwner: phase === "editing" ? ownerForRect(rect, monitorsOfSnapshot(s)) : -1,
      hoverLocal: null,
      hoverGlobal: null,
      overSelection: false,
    });
    if (!rect) {
      if (wasEditing) resetAnnotations();
      hideHint();
    }
    guardCrossScreen();
    refreshAnnotationClip();
  }

  function monitorsOfSnapshot(s: CaptureSnapshot): MonitorInfo[] {
    return resolveMonitors(s.layout, fallbackMonitorFor(s));
  }

  /* ------------------------------------------------------------------ */
  /* Settings / layout / load error                                      */
  /* ------------------------------------------------------------------ */

  function guardCrossScreen(): void {
    const s = snapRef.current as CaptureSnapshot;
    if (!s.crossScreen) return;
    if (s.tool) applyTool(null);
    const editor = editorRef.current;
    if (editor && editor.hasAnnotations()) {
      resetAnnotations();
      toastNow(tRef.current("capture.toast.crossScreenAnnotations"), "info", TOAST_MS);
    }
  }

  async function loadPickerSettings(generation: number): Promise<void> {
    let result: CaptureStatePayload | null = null;
    try {
      result = await apiRef.current.getState();
    } catch {
      return;
    }
    if (!result || generation !== generationRef.current) return;
    const payload = ((result as { state?: CaptureStatePayload }).state || result) as CaptureStatePayload;
    if (payload.app && payload.app.locale && onLocaleRef.current) {
      onLocaleRef.current(normalizeLocale(payload.app.locale));
    }
    const picker = payload.settings && payload.settings.picker;
    if (!picker) return;
    const current = snapRef.current as CaptureSnapshot;
    const customSkills = collectCustomImageSkills(
      picker.customSkills,
      tRef.current("capture.imageSkill")
    );
    const captureSkills = normalizeCaptureSkills(picker.captureSkills, customSkills);
    commit({
      compact: picker.compact === true,
      targetLang: picker.defaultTargetLang ? String(picker.defaultTargetLang) : current.targetLang,
      customSkills,
      captureSkills,
    });
    if (current.tool && !isConfigEnabled(captureSkills, current.tool)) applyTool(null);
  }

  function loadLayout(generation: number): void {
    const currentApi = apiRef.current;
    if (!currentApi || typeof currentApi.layout !== "function") return;
    let request: Promise<{ ok: boolean; monitors?: unknown; bounds?: unknown }>;
    try {
      request = Promise.resolve(currentApi.layout()) as unknown as Promise<{
        ok: boolean;
        monitors?: unknown;
        bounds?: unknown;
      }>;
    } catch (error) {
      request = Promise.reject(error);
    }
    Promise.resolve(request).then(
      (result) => {
        const s = snapRef.current as CaptureSnapshot;
        if (generation !== generationRef.current || s.closed) return;
        if (!result || !result.ok || !Array.isArray(result.monitors) || !result.monitors.length) return;
        const layout: MonitorInfo[] = (result.monitors as Array<Record<string, unknown>>).map((monitor) => ({
          index: Number(monitor.index) || 0,
          x: Number(monitor.x) || 0,
          y: Number(monitor.y) || 0,
          width: Number(monitor.width) || 0,
          height: Number(monitor.height) || 0,
        }));
        const rawBounds = result.bounds as Record<string, unknown> | null | undefined;
        const layoutBounds = rawBounds
          ? {
              x: Number(rawBounds.x) || 0,
              y: Number(rawBounds.y) || 0,
              width: Number(rawBounds.width) || 0,
              height: Number(rawBounds.height) || 0,
            }
          : layoutBoundsFor(layout);
        const nextMonitors = resolveMonitors(layout, fallbackMonitorFor(s));
        commit({
          layout,
          layoutBounds,
          selectionOwner:
            s.selection && s.phase === "editing" ? ownerForRect(s.selection, nextMonitors) : s.selectionOwner,
        });
        guardCrossScreen();
      },
      () => {
        /* keep the single-monitor fallback */
      }
    );
  }

  /* ------------------------------------------------------------------ */
  /* Loading: poll monitor -> paint image -> ready                        */
  /* ------------------------------------------------------------------ */

  function beginCapture(index?: number): void {
    const current = snapRef.current as CaptureSnapshot;
    const parsedIndex = Number(index);
    const monitor =
      Number.isFinite(parsedIndex) && parsedIndex >= 0 ? Math.floor(parsedIndex) : current.monitor;
    generationRef.current += 1;
    const generation = generationRef.current;
    readySignaledRef.current = false;

    clearTimer(pollTimerRef);
    clearTimer(readyTimerRef);
    clearTimer(hoverTimerRef);
    clearTimer(broadcastTimerRef);
    clearTimer(loupeTimerRef);
    cancelLoupeFrame();
    clearTimer(loupeCopyTimerRef);
    clearTimer(readyTimerRef);
    clearTimer(paintTimerRef);
    hoverPendingRef.current = null;
    loupePendingRef.current = null;
    hoverOwnerRef.current = -1;
    hoverSeqRef.current += 1;
    clickSeqRef.current += 1;
    broadcastAtRef.current = 0;

    const editor = editorRef.current;
    if (editor) {
      try {
        editor.reset();
        editor.setTool(null);
      } catch {
        /* ignore */
      }
    }
    updateHistory({ canUndo: false, canRedo: false, hasAnnotations: false });

    const view = viewportSize();
    commit({
      monitor,
      generation,
      phase: "selecting",
      shotReady: false,
      dataUrl: "",
      preset: null,
      imageWidth: 0,
      imageHeight: 0,
      originX: 0,
      originY: 0,
      layout: [],
      layoutBounds: null,
      selection: null,
      selectionOwner: -1,
      rect: null,
      crossScreen: false,
      drag: null,
      hoverLocal: null,
      hoverGlobal: null,
      viewWidth: view.width,
      viewHeight: view.height,
      dpr: currentDpr(),
      busy: false,
      closed: false,
      tool: null,
      options: editor ? editor.getOptions() : current.options,
      longshotActive: false,
      longshotLegacy: false,
      longshotProgress: null,
      pickingColor: false,
      colorPanel: "none",
      loadError: null,
      errorVisible: false,
      toast: null,
      hintKey: null,
      hintFading: false,
      loupe: null,
      overSelection: false,
      captureSkills: [...DEFAULT_CAPTURE_SKILLS],
      customSkills: {},
    });
    syncCanvasVisibility();
    void loadPickerSettings(generation);
    const currentApi = apiRef.current;
    if (!currentApi || typeof currentApi.monitor !== "function") {
      showLoadError(generation, { key: "capture.serviceUnavailable" });
      return;
    }
    pollMonitor(generation, 0);
  }

  function pollMonitor(generation: number, attempt: number): void {
    const s = snapRef.current as CaptureSnapshot;
    if (generation !== generationRef.current || s.closed) return;
    let request: Promise<CaptureMonitorInfo>;
    try {
      request = Promise.resolve(apiRef.current.monitor(s.monitor));
    } catch (error) {
      request = Promise.reject(error);
    }
    Promise.resolve(request).then(
      (result) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (generation !== generationRef.current || cur.closed) return;
        if (result && result.ok && result.dataUrl) {
          paintShot(generation, result);
          return;
        }
        scheduleMonitorPoll(generation, attempt + 1, result || {});
      },
      (error) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (generation !== generationRef.current || cur.closed) return;
        scheduleMonitorPoll(generation, attempt + 1, {
          detail: errorMessage(error, ""),
        });
      }
    );
  }

  function scheduleMonitorPoll(
    generation: number,
    attempt: number,
    lastResult: { error?: string; hint?: string; detail?: string }
  ): void {
    const s = snapRef.current as CaptureSnapshot;
    if (generation !== generationRef.current || s.closed) return;
    if (attempt >= MONITOR_POLL_ATTEMPTS) {
      const detail = lastResult && (lastResult.error || lastResult.hint || lastResult.detail);
      if (detail) showLoadError(generation, { detail: String(detail) });
      else showLoadError(generation, { key: "capture.waitTimeout" });
      return;
    }
    clearTimer(pollTimerRef);
    pollTimerRef.current = window.setTimeout(() => {
      pollTimerRef.current = null;
      pollMonitor(generation, attempt);
    }, MONITOR_POLL_INTERVAL);
  }

  function paintShot(generation: number, result: CaptureMonitorInfo): void {
    const s = snapRef.current as CaptureSnapshot;
    if (generation !== generationRef.current || s.closed) return;
    const rawPreset = result.preset;
    const preset =
      rawPreset && rawPreset.skillId
        ? { skillId: String(rawPreset.skillId), label: String(rawPreset.label || "") }
        : null;
    const originX = Number(result.x);
    const originY = Number(result.y);
    commit({
      dataUrl: String(result.dataUrl),
      shotReady: false,
      preset,
      imageWidth: positiveNumber(result.width),
      imageHeight: positiveNumber(result.height),
      originX: Number.isFinite(originX) ? originX : 0,
      originY: Number.isFinite(originY) ? originY : 0,
      phase: "selecting",
      selection: null,
      selectionOwner: -1,
      drag: null,
      hoverLocal: null,
      hoverGlobal: null,
      overSelection: false,
      errorVisible: false,
    });
  }

  function handleImageLoaded(): void {
    const image = imageRef.current;
    const s = snapRef.current as CaptureSnapshot;
    if (!image || !s.dataUrl || s.shotReady) return;
    if (image.getAttribute("src") !== s.dataUrl) return;
    onShotLoaded(s.generation);
  }

  function handleImageError(): void {
    const image = imageRef.current;
    const s = snapRef.current as CaptureSnapshot;
    if (!s.dataUrl || s.shotReady || s.closed) return;
    if (image && image.getAttribute("src") !== s.dataUrl) return;
    showLoadError(s.generation, { generic: true });
  }

  function onShotLoaded(generation: number): void {
    const s = snapRef.current as CaptureSnapshot;
    if (generation !== generationRef.current || s.shotReady || s.closed) return;
    const image = imageRef.current;
    const view = viewportSize();
    const imageWidth = s.imageWidth || (image && image.naturalWidth) || view.width;
    const imageHeight = s.imageHeight || (image && image.naturalHeight) || view.height;
    commit({
      shotReady: true,
      imageWidth,
      imageHeight,
      phase: "selecting",
      selection: null,
      selectionOwner: -1,
      drag: null,
      hoverLocal: null,
      hoverGlobal: null,
      overSelection: false,
      viewWidth: view.width,
      viewHeight: view.height,
      dpr: currentDpr(),
      loadError: null,
      errorVisible: false,
      tool: null,
    });
    const editor = editorRef.current;
    if (editor) {
      try {
        editor.setSourceSize(imageWidth, imageHeight);
      } catch {
        /* ignore */
      }
    }
    syncCanvasVisibility();
    loadLayout(generation);
    showHint("capture.selectHint");
    requestInitialHover();
    afterPaint(() => signalReady(generation));
  }

  function afterPaint(callback: () => void): void {
    let called = false;
    let timer = 0;
    const once = () => {
      if (called) return;
      called = true;
      window.clearTimeout(timer);
      /* Only clear the shared ref when it still points at our own timer: a late
       * rAF from a previous capture must never cancel the new capture's
       * fallback timer (hidden windows may not run animation frames). */
      if (paintTimerRef.current === timer) paintTimerRef.current = null;
      callback();
    };
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(once);
      });
    }
    timer = window.setTimeout(once, 300);
    clearTimer(paintTimerRef);
    paintTimerRef.current = timer;
  }

  function signalReady(generation: number): void {
    const s = snapRef.current as CaptureSnapshot;
    if (generation !== generationRef.current || s.closed || readySignaledRef.current) return;
    requestReady(generation, 0, undefined);
  }

  function requestReady(generation: number, attempt: number, onDone?: () => void): void {
    const s = snapRef.current as CaptureSnapshot;
    if (generation !== generationRef.current || s.closed) return;
    const currentApi = apiRef.current;
    if (!currentApi || typeof currentApi.ready !== "function") {
      readySignaledRef.current = true;
      if (onDone) onDone();
      return;
    }
    let request: Promise<{ ok: boolean; error?: string; hint?: string }>;
    try {
      request = Promise.resolve(currentApi.ready(s.monitor));
    } catch (error) {
      request = Promise.reject(error);
    }
    Promise.resolve(request).then(
      (result) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (generation !== generationRef.current || cur.closed) return;
        if (result && result.ok) {
          readySignaledRef.current = true;
          commit({ readyCount: cur.readyCount + 1 });
          if (onDone) onDone();
          return;
        }
        retryReady(generation, attempt, onDone);
      },
      () => {
        const cur = snapRef.current as CaptureSnapshot;
        if (generation !== generationRef.current || cur.closed) return;
        retryReady(generation, attempt, onDone);
      }
    );
  }

  function retryReady(generation: number, attempt: number, onDone?: () => void): void {
    const s = snapRef.current as CaptureSnapshot;
    if (generation !== generationRef.current || s.closed) return;
    if (attempt < READY_RETRIES) {
      clearTimer(readyTimerRef);
      readyTimerRef.current = window.setTimeout(() => {
        readyTimerRef.current = null;
        requestReady(generation, attempt + 1, onDone);
      }, READY_RETRY_DELAY);
      return;
    }
    readySignaledRef.current = true;
    if (onDone) onDone();
  }

  function showLoadError(
    generation: number,
    result: { key?: string; detail?: string; generic?: boolean }
  ): void {
    const s = snapRef.current as CaptureSnapshot;
    if (generation !== generationRef.current || s.closed) return;
    const editor = editorRef.current;
    if (editor) {
      try {
        editor.reset();
        editor.setTool(null);
      } catch {
        /* ignore */
      }
    }
    updateHistory({ canUndo: false, canRedo: false, hasAnnotations: false });
    const key = result.key || "capture.loadFailed";
    let detail = "";
    if (!result.key) {
      const raw = result.detail || "";
      const generic = !raw || result.generic === true || raw === GENERIC_LOAD_ERROR;
      detail = generic ? "" : raw;
    }
    commit({
      shotReady: false,
      dataUrl: "",
      phase: "selecting",
      selection: null,
      selectionOwner: -1,
      drag: null,
      hoverLocal: null,
      hoverGlobal: null,
      busy: false,
      tool: null,
      pickingColor: false,
      colorPanel: "none",
      longshotActive: false,
      longshotLegacy: false,
      longshotProgress: null,
      hintKey: null,
      hintFading: false,
      loupe: null,
      overSelection: false,
      errorVisible: false,
      loadError: { key, detail },
    });
    syncCanvasVisibility();
    const currentApi = apiRef.current;
    if (!currentApi || typeof currentApi.ready !== "function") {
      commit({ errorVisible: true });
      return;
    }
    requestReady(generation, 0, () => {
      const cur = snapRef.current as CaptureSnapshot;
      if (generation !== generationRef.current || cur.closed) return;
      commit({ errorVisible: true });
    });
  }

  function retryLoad(): void {
    beginCapture((snapRef.current as CaptureSnapshot).monitor);
  }

  function closeError(): void {
    cancelCapture();
  }

  /* ------------------------------------------------------------------ */
  /* Selection / resize / pan gestures                                   */
  /* ------------------------------------------------------------------ */

  function startSelecting(point: Point): void {
    const s = snapRef.current as CaptureSnapshot;
    const start = localToPhysicalPoint(point, { x: s.originX, y: s.originY }, s.dpr);
    const snapped = pointInRect(point, s.hoverLocal) && pointInRect(start, s.hoverGlobal);
    const snapGlobal = snapped && s.hoverGlobal ? copyRect(s.hoverGlobal) : null;
    const snapLocal = snapped && s.hoverLocal ? copyRect(s.hoverLocal) : null;
    clearHover();
    broadcastSelectionReset();
    resetAnnotations();
    const cur = snapRef.current as CaptureSnapshot;
    commit({
      phase: "selecting",
      selection: null,
      selectionOwner: -1,
      crossScreen: false,
      drag: { mode: "select", start, snapGlobal, snapLocal, moved: false },
      hoverLocal: null,
      hoverGlobal: null,
      overSelection: false,
      ...(cur.tool ? { tool: null } : {}),
    });
    if (snapGlobal) broadcastHover(snapGlobal);
  }

  function enterEditing(rect: CaptureRect | null): void {
    if (!rect) return;
    const s = snapRef.current as CaptureSnapshot;
    const width = Math.max(MIN_SELECTION_PHYSICAL, Math.round(rect.width));
    const height = Math.max(MIN_SELECTION_PHYSICAL, Math.round(rect.height));
    const clamped = clampMovingSelectionRect(
      {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width,
        height,
      },
      boundsFor(s)
    );
    clearTimer(hoverTimerRef);
    hoverPendingRef.current = null;
    hoverSeqRef.current += 1;
    clickSeqRef.current += 1;
    resetAnnotations();
    const owner = ownerForRect(clamped, monitorsFor(snapRef.current as CaptureSnapshot));
    commit({
      selection: clamped,
      phase: "editing",
      selectionOwner: owner,
      drag: null,
      hoverLocal: null,
      hoverGlobal: null,
      overSelection: false,
    });
    broadcastSelection();
    guardCrossScreen();
    if ((snapRef.current as CaptureSnapshot).selectionOwner === (snapRef.current as CaptureSnapshot).monitor) {
      showHint("capture.editHint");
    }
  }

  function clampMovingSelectionRect(rect: CaptureRect, bounds: CaptureRect): CaptureRect {
    const x = clamp(rect.x, bounds.x, Math.max(bounds.x, bounds.x + bounds.width - rect.width));
    const y = clamp(rect.y, bounds.y, Math.max(bounds.y, bounds.y + bounds.height - rect.height));
    return { x: Math.round(x), y: Math.round(y), width: rect.width, height: rect.height };
  }

  function commitClickAt(point: Point): void {
    const generation = generationRef.current;
    const sequence = ++clickSeqRef.current;
    hoverSeqRef.current += 1;
    clearTimer(hoverTimerRef);
    hoverPendingRef.current = null;
    const fallback = monitorRectOnly(currentMonitorRectFor(snapRef.current as CaptureSnapshot));
    const currentApi = apiRef.current;
    let request: Promise<CaptureHoverResult | null>;
    try {
      request =
        currentApi && typeof currentApi.hover === "function"
          ? Promise.resolve(currentApi.hover(point.x, point.y))
          : Promise.resolve(null);
    } catch (error) {
      request = Promise.reject(error);
    }
    const finish = (result: CaptureHoverResult | null) => {
      const s = snapRef.current as CaptureSnapshot;
      if (
        generation !== generationRef.current ||
        sequence !== clickSeqRef.current ||
        s.closed ||
        s.drag ||
        s.phase !== "selecting"
      ) {
        return;
      }
      const raw = result && result.ok && result.rect ? result.rect : null;
      const rect = raw ? rectFromUnknown(raw) : null;
      enterEditing(rect && pointInRect(point, rect) ? rect : fallback);
    };
    Promise.resolve(request).then(finish, () => finish(null));
  }

  function monitorRectOnly(monitor: MonitorInfo): CaptureRect {
    return { x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height };
  }

  function onMouseDown(event: MouseEvent): void {
    const s = snapRef.current as CaptureSnapshot;
    if (event.button !== 0 || !s.shotReady || s.closed || s.drag) return;
    const editor = editorRef.current;
    if (editor && editorInteracting(editor)) return;
    if (s.tool || s.longshotActive || s.pickingColor) return;
    if (isUiTarget(event.target)) return;
    event.preventDefault();
    hideHint();
    const point = rawPointFromEvent(event);
    if (s.phase !== "editing" || !s.selection) {
      startSelecting(point);
      return;
    }
    const moving =
      !!s.rect &&
      pointInRect(point, s.rect) &&
      !selectionCoversViewport(s.rect, { width: s.viewWidth, height: s.viewHeight });
    if (moving) {
      commit({
        drag: {
          mode: "move",
          start: localToPhysicalPoint(point, { x: s.originX, y: s.originY }, s.dpr),
          origin: copyRect(s.selection),
        },
        overSelection: false,
      });
      return;
    }
    startSelecting(point);
  }

  function onMouseMove(event: MouseEvent): void {
    const s = snapRef.current as CaptureSnapshot;
    const point = rawPointFromEvent(event);
    updateLoupe(point, event);
    if (s.drag && typeof event.buttons === "number" && event.buttons === 0) {
      finishDrag(event);
      return;
    }
    const drag = s.drag;
    if (drag) {
      const current = localToPhysicalPoint(point, { x: s.originX, y: s.originY }, s.dpr);
      if (drag.mode === "select") {
        const slop = CLICK_SLOP * s.dpr;
        const deltaX = Math.abs(current.x - drag.start.x);
        const deltaY = Math.abs(current.y - drag.start.y);
        if (!drag.moved && deltaX < slop && deltaY < slop) {
          commit({ selection: null, selectionOwner: -1 });
        } else {
          const nextDrag = { ...drag, moved: true };
          commit({ drag: nextDrag, selection: normalizeGlobalRect(drag.start, current), selectionOwner: -1 });
        }
        broadcastSelectionThrottled();
        return;
      }
      if (drag.mode === "move") {
        const selection = clampMovingSelectionRect(
          {
            x: drag.origin.x + (current.x - drag.start.x),
            y: drag.origin.y + (current.y - drag.start.y),
            width: drag.origin.width,
            height: drag.origin.height,
          },
          boundsFor(s)
        );
        commit({ selection, selectionOwner: ownerForRect(selection, monitorsFor(s)) });
        refreshAnnotationClip();
        broadcastSelectionThrottled();
        return;
      }
      const selection = resizeSelectionRect(drag, current, boundsFor(s), MIN_SELECTION_PHYSICAL);
      commit({ selection, selectionOwner: ownerForRect(selection, monitorsFor(s)) });
      refreshAnnotationClip();
      broadcastSelectionThrottled();
      return;
    }
    if (s.phase !== "editing" || !s.selection) {
      if (!s.closed && s.shotReady && s.tool === null) requestHover(point);
      if (s.overSelection) commit({ overSelection: false });
      return;
    }
    const over =
      !!s.rect &&
      pointInRect(point, s.rect) &&
      !selectionCoversViewport(s.rect, { width: s.viewWidth, height: s.viewHeight });
    if (over !== s.overSelection) commit({ overSelection: over });
  }

  function resizeSelectionRect(drag: CaptureDrag & { mode: "resize" }, point: Point, bounds: CaptureRect, min: number): CaptureRect {
    const origin = drag.origin;
    const deltaX = point.x - drag.start.x;
    const deltaY = point.y - drag.start.y;
    let left = origin.x;
    let top = origin.y;
    let right = origin.x + origin.width;
    let bottom = origin.y + origin.height;
    const dir = drag.dir;
    if (dir.includes("w")) left = clamp(origin.x + deltaX, bounds.x, right - min);
    if (dir.includes("e")) right = clamp(origin.x + origin.width + deltaX, left + min, bounds.x + bounds.width);
    if (dir.includes("n")) top = clamp(origin.y + deltaY, bounds.y, bottom - min);
    if (dir.includes("s")) bottom = clamp(origin.y + origin.height + deltaY, top + min, bounds.y + bounds.height);
    return {
      x: Math.round(left),
      y: Math.round(top),
      width: Math.round(right - left),
      height: Math.round(bottom - top),
    };
  }

  function onMouseUp(event: MouseEvent): void {
    finishDrag(event);
  }

  function finishDrag(event: MouseEvent | null): void {
    const s = snapRef.current as CaptureSnapshot;
    const drag = s.drag;
    if (!drag) return;
    if (drag.mode === "select") {
      commit({ drag: null });
      const rect = (snapRef.current as CaptureSnapshot).selection;
      if (drag.moved && rect && rect.width >= MIN_SELECTION_PHYSICAL && rect.height >= MIN_SELECTION_PHYSICAL) {
        enterEditing(copyRect(rect));
        return;
      }
      if (drag.moved) {
        commit({ selection: null, selectionOwner: -1, overSelection: false });
        clearHover();
        broadcastSelectionReset();
        return;
      }
      if (drag.snapGlobal) {
        enterEditing(copyRect(drag.snapGlobal));
      } else {
        commitClickAt(drag.start);
      }
      return;
    }
    const cur0 = snapRef.current as CaptureSnapshot;
    const cur = commit({
      drag: null,
      selectionOwner: ownerForRect(cur0.selection, monitorsFor(cur0)),
      overSelection: false,
    });
    broadcastSelection();
    guardCrossScreen();
    refreshAnnotationClip();
    const latest = snapRef.current as CaptureSnapshot;
    if (event && typeof event.clientX === "number") {
      const point = pointFromEvent(event, { width: cur.viewWidth, height: cur.viewHeight });
      const view = { width: latest.viewWidth, height: latest.viewHeight };
      const over =
        !!latest.rect &&
        pointInRect(point, latest.rect) &&
        !selectionCoversViewport(latest.rect, view);
      if (over !== latest.overSelection) commit({ overSelection: over });
    }
  }

  function beginResize(event: ReactMouseEvent<HTMLElement>, dir: HandleDir): void {
    const s = snapRef.current as CaptureSnapshot;
    if (event.button !== 0 || s.drag || s.phase !== "editing" || !s.selection) return;
    if (s.tool || s.longshotActive || s.pickingColor) return;
    event.preventDefault();
    event.stopPropagation();
    hideHint();
    commit({
      drag: {
        mode: "resize",
        dir,
        start: localToPhysicalPoint(rawPointFromEvent(event), { x: s.originX, y: s.originY }, s.dpr),
        origin: copyRect(s.selection),
      },
      overSelection: false,
    });
  }

  function onBlur(): void {
    hideLoupe();
    clearHover();
    const s = snapRef.current as CaptureSnapshot;
    if (!s.drag) {
      guardCrossScreen();
      return;
    }
    if (s.drag.mode === "select") {
      commit({ drag: null, selection: null, selectionOwner: -1, crossScreen: false });
      broadcastSelectionReset();
      return;
    }
    const cur = snapRef.current as CaptureSnapshot;
    commit({ drag: null, selectionOwner: ownerForRect(cur.selection, monitorsFor(cur)) });
    broadcastSelection();
    guardCrossScreen();
    refreshAnnotationClip();
  }

  function onMouseOut(event: MouseEvent): void {
    if (!event || event.relatedTarget) return;
    hideLoupe();
    const s = snapRef.current as CaptureSnapshot;
    if (s.phase === "selecting" && !s.drag) clearHover();
  }

  function onResize(): void {
    const view = viewportSize();
    if (view.width < 32 || view.height < 32) return;
    const s = snapRef.current as CaptureSnapshot;
    if (!s.shotReady) return;
    clearHover();
    clearTimer(loupeTimerRef);
    cancelLoupeFrame();
    loupePendingRef.current = null;
    commit({
      viewWidth: view.width,
      viewHeight: view.height,
      dpr: currentDpr(),
      hoverLocal: null,
      hoverGlobal: null,
    });
  }

  function onKeyDown(event: KeyboardEvent): void {
    const s = snapRef.current as CaptureSnapshot;
    const target = event.target as HTMLElement | null;
    const tag = target && target.tagName ? String(target.tagName).toLowerCase() : "";
    const typing =
      tag === "textarea" ||
      tag === "input" ||
      tag === "select" ||
      !!(target && (target as HTMLElement).isContentEditable);
    const key = String(event.key || "");
    const editor = editorRef.current;
    if ((event.ctrlKey || event.metaKey) && !typing && editor) {
      const lower = key.toLowerCase();
      if (lower === "z" && !event.shiftKey) {
        event.preventDefault();
        editor.undo();
        return;
      }
      if (lower === "y" || (lower === "z" && event.shiftKey)) {
        event.preventDefault();
        editor.redo();
        return;
      }
    }
    if (!typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (key.toLowerCase() === "c") {
        event.preventDefault();
        requestLoupeCopy();
        return;
      }
    }
    if (key !== "Escape") return;
    event.preventDefault();
    if (s.longshotActive) return;
    if (s.pickingColor) {
      stopColorPicking();
      return;
    }
    if (s.colorPanel === "custom") {
      commit({ colorPanel: "none" });
      return;
    }
    if (s.colorPanel === "preset") {
      commit({ colorPanel: "none" });
      return;
    }
    if (editor && s.tool) {
      applyTool(null);
      editor.setTool(null);
      return;
    }
    cancelCapture();
  }

  function onContextMenu(event: MouseEvent): void {
    event.preventDefault();
    if ((snapRef.current as CaptureSnapshot).pickingColor) stopColorPicking();
  }

  /* ------------------------------------------------------------------ */
  /* Manual long screenshot + deprecated automatic fallback              */
  /* ------------------------------------------------------------------ */

  function enterLongshotLive(): void {
    if ((snapRef.current as CaptureSnapshot).closed) return;
    stopColorPicking();
    hideHint();
    hideLoupe();
    commit({
      longshotActive: true,
      longshotLegacy: false,
      busy: false,
      pickingColor: false,
      colorPanel: "none",
      overSelection: false,
    });
  }

  function restoreAfterLongshot(): void {
    stopColorPicking();
    hideLoupe();
    commit({
      longshotActive: false,
      longshotLegacy: false,
      longshotProgress: null,
      busy: false,
    });
    if ((snapRef.current as CaptureSnapshot).closed) return;
  }

  function startLongshot(): void {
    const s = snapRef.current as CaptureSnapshot;
    const currentApi = apiRef.current;
    if (!isConfigEnabled(s.captureSkills, "longshot")) return;
    if (!canInteract(s) || s.busy || s.longshotActive) return;
    if (isCrossScreenSelection(s.selection, monitorsFor(s))) {
      toastNow(tRef.current("capture.crossScreenLongshot"), "info", 1800);
      return;
    }
    const manual = typeof currentApi.longshotStart === "function";
    if (!manual && typeof currentApi.captureLongshot !== "function") {
      toastNow(tRef.current("capture.toast.longshotUnavailable"), "error", TOAST_MS);
      return;
    }
    commit({ busy: true });
    if (!manual) {
      /* The deprecated shell command only resolves after stitching finished;
       * enter the waiting state immediately so progress events and the busy
       * lock are visible for the whole run. */
      commit({
        longshotActive: true,
        longshotLegacy: true,
        longshotProgress: { frame: 0, height: 0 },
        overSelection: false,
      });
    }
    const generation = generationRef.current;
    const rect = physicalRect(
      s.rect,
      { width: s.imageWidth, height: s.imageHeight },
      { width: s.viewWidth, height: s.viewHeight }
    );
    let request: Promise<{ ok: boolean; error?: string; hint?: string; [key: string]: unknown }>;
    try {
      request = manual
        ? (Promise.resolve(currentApi.longshotStart!(s.monitor, rect)) as Promise<{
            ok: boolean;
            error?: string;
            hint?: string;
          }>)
        : (Promise.resolve(currentApi.captureLongshot!(s.monitor, rect)) as Promise<{
            ok: boolean;
            error?: string;
            hint?: string;
          }>);
    } catch (error) {
      request = Promise.reject(error);
    }
    Promise.resolve(request).then(
      (result) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (cur.closed || generation !== generationRef.current) return;
        commit({ busy: false });
        if (result && result.ok === false) {
          if (!manual) {
            commit({ longshotActive: false, longshotLegacy: false, longshotProgress: null });
          }
          toastNow(
            tRef.current("capture.toast.longshotStartFailed", {
              error: failureText(result, tRef.current("common.unknownError")),
            }),
            "error",
            TOAST_MS
          );
          return;
        }
        if (manual) {
          enterLongshotLive();
          return;
        }
        if (!(snapRef.current as CaptureSnapshot).closed) closeOverlay();
      },
      (error) => {
        const cur = snapRef.current as CaptureSnapshot;
        if (cur.closed || generation !== generationRef.current) return;
        commit({ busy: false });
        if (!manual) {
          commit({ longshotActive: false, longshotLegacy: false, longshotProgress: null });
        }
        toastNow(
          tRef.current("capture.toast.longshotStartFailed", {
            error: errorMessage(error, tRef.current("common.unknownError")),
          }),
          "error",
          TOAST_MS
        );
      }
    );
  }

  function onLongshotStarted(): void {
    enterLongshotLive();
  }

  function onLongshotCancelled(): void {
    const s = snapRef.current as CaptureSnapshot;
    if (!s.longshotActive && !s.busy) return;
    restoreAfterLongshot();
    toastNow(tRef.current("capture.toast.longshotCancelled"), "info", 1800);
  }

  function onLegacyProgress(payload: CaptureLegacyProgress): void {
    const s = snapRef.current as CaptureSnapshot;
    if (!s.longshotActive || !s.longshotLegacy) return;
    commit({
      longshotProgress: {
        frame: Math.max(0, Math.round(Number(payload && payload.frame) || 0)),
        height: Math.max(0, Math.round(Number(payload && payload.height) || 0)),
      },
    });
  }

  function onLegacyDone(payload: CaptureLongshotOutcome): void {
    const s = snapRef.current as CaptureSnapshot;
    if (!s.longshotLegacy || s.closed) return;
    if (payload && payload.ok) {
      closeOverlay();
      return;
    }
    commit({ longshotActive: false, longshotLegacy: false, longshotProgress: null, busy: false });
    toastNow(
      tRef.current("capture.toast.processFailed", {
        error: failureText(payload, tRef.current("common.unknownError")),
      }),
      "error",
      TOAST_MS
    );
  }

  function onArmed(): void {
    const s = snapRef.current as CaptureSnapshot;
    commit({ armedCount: s.armedCount + 1 });
    beginCapture(s.monitor);
  }

  /* ------------------------------------------------------------------ */
  /* Effects                                                             */
  /* ------------------------------------------------------------------ */

  /* Editor lifecycle: created once against the persistent img/canvas DOM. */
  useEffect(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image || editorRef.current) return undefined;
    let editor: AnnotationEditor;
    try {
      editor = CaptureAnnotate.create({
        canvas,
        image,
        getSelection: () => {
          const s = snapRef.current as CaptureSnapshot;
          return (s.rect ? copyRect(s.rect) : null) as unknown as SelectionRect;
        },
        onHistoryChange: onAnnotationHistory,
      });
    } catch {
      editorRef.current = null;
      return undefined;
    }
    editorRef.current = editor;
    try {
      debugWindow().__captureEditor = editor;
    } catch {
      /* diagnostics only */
    }
    const options = (snapRef.current as CaptureSnapshot).options;
    for (const key of Object.keys(options) as Array<keyof AnnotationOptions>) {
      editor.setOption(key, options[key]);
    }
    syncCanvasVisibility();
    return () => {
      editorRef.current = null;
      try {
        /* The engine registers a document-level keydown listener without a
         * destroy method; leave it inert once this component unmounts. */
        editor.setTool(null);
        const clearSelection = (editor as unknown as { clearSelection?: () => void }).clearSelection;
        if (typeof clearSelection === "function") clearSelection.call(editor);
        editor.reset();
      } catch {
        /* ignore */
      }
      try {
        delete debugWindow().__captureEditor;
      } catch {
        /* ignore */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Event subscriptions + document/window listeners: pinned to this overlay. */
  useEffect(() => {
    let disposed = false;
    const addDisposer = (dispose: unknown) => {
      if (typeof dispose === "function") return dispose as () => void;
      return undefined;
    };
    const disposers: Array<(() => void) | undefined> = [];
    const safeSubscribe = (subscribe: () => (() => void) | undefined) => {
      try {
        disposers.push(addDisposer(subscribe()));
      } catch {
        /* one missing event bridge must not break the others */
      }
    };
    const currentApi = apiRef.current;
    safeSubscribe(() =>
      currentApi.onArmed(() => {
        if (!disposed) handlersRef.current?.onArmed();
      })
    );
    safeSubscribe(() =>
      currentApi.onSelectionState((payload) => {
        if (!disposed) handlersRef.current?.onSelectionState(payload);
      })
    );
    safeSubscribe(() =>
      currentApi.onCopyColor(() => {
        if (!disposed) handlersRef.current?.onCopyColor();
      })
    );
    safeSubscribe(() =>
      currentApi.onLongshotStarted(() => {
        if (!disposed) handlersRef.current?.onLongshotStarted();
      })
    );
    safeSubscribe(() =>
      currentApi.onLongshotCancelled(() => {
        if (!disposed) handlersRef.current?.onLongshotCancelled();
      })
    );
    safeSubscribe(() =>
      currentApi.onLongshotProgress?.((payload) => {
        if (!disposed) handlersRef.current?.onLegacyProgress(payload);
      })
    );
    safeSubscribe(() =>
      currentApi.onLongshotDone?.((payload) => {
        if (!disposed) handlersRef.current?.onLegacyDone(payload);
      })
    );

    const onMouseDown = (event: MouseEvent) => handlersRef.current?.onMouseDown(event);
    const onMouseMove = (event: MouseEvent) => handlersRef.current?.onMouseMove(event);
    const onMouseUp = (event: MouseEvent) => handlersRef.current?.onMouseUp(event);
    const onKeyDown = (event: KeyboardEvent) => handlersRef.current?.onKeyDown(event);
    const onBlur = () => handlersRef.current?.onBlur();
    const onMouseOut = (event: MouseEvent) => handlersRef.current?.onMouseOut(event);
    const onResize = () => handlersRef.current?.onResize();
    const onContextMenu = (event: MouseEvent) => handlersRef.current?.onContextMenu(event);
    const onPointerCancel = () => handlersRef.current?.onBlur();
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onBlur);
    window.addEventListener("mouseout", onMouseOut);
    window.addEventListener("resize", onResize);
    window.addEventListener("pointercancel", onPointerCancel);

    handlersRef.current?.beginCapture(initialRef.current?.monitor ?? 0);

    return () => {
      disposed = true;
      for (const dispose of disposers) {
        try {
          if (dispose) dispose();
        } catch {
          /* already gone */
        }
      }
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("mouseout", onMouseOut);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointercancel", onPointerCancel);
      for (const ref of [
        pollTimerRef,
        readyTimerRef,
        hoverTimerRef,
        broadcastTimerRef,
        loupeTimerRef,
        loupeCopyTimerRef,
        hintTimerRef,
        hintFadeTimerRef,
        toastTimerRef,
        paintTimerRef,
      ]) {
        clearTimer(ref);
      }
      document.body.classList.remove(
        "is-selecting",
        "is-editing",
        "is-dragging",
        "is-over-selection",
        "annotating",
        "picking-color",
        "is-longshot-active",
        "is-longshot-live",
        "is-closed"
      );
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  /* Eyedropper: capture every left pointerdown while picking. */
  useEffect(() => {
    if (!snapshot.pickingColor) return undefined;
    const handler = (event: PointerEvent) => handlersRef.current?.onColorPickPointerDown(event);
    document.addEventListener("pointerdown", handler, true);
    return () => document.removeEventListener("pointerdown", handler, true);
  }, [snapshot.pickingColor]);

  /* Colour popovers: clicking outside closes the topmost open panel. */
  useEffect(() => {
    if (snapshot.colorPanel === "none" || snapshot.pickingColor) return undefined;
    const handler = (event: PointerEvent) => handlersRef.current?.onDocumentPointerDownCapture(event);
    document.addEventListener("pointerdown", handler, true);
    return () => document.removeEventListener("pointerdown", handler, true);
  }, [snapshot.colorPanel, snapshot.pickingColor]);

  /* Late <img> load fallback (cached data URLs may be complete before onLoad). */
  useEffect(() => {
    const image = imageRef.current;
    const s = snapRef.current as CaptureSnapshot;
    if (!s.dataUrl || s.shotReady || !image) return;
    if (image.getAttribute("src") === s.dataUrl && image.complete && image.naturalWidth > 0) {
      handleImageLoaded();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.dataUrl]);

  /* Keep <canvas hidden> in sync with tool/annotations/session. */
  useEffect(() => {
    syncCanvasVisibility();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.shotReady, snapshot.tool, history.hasAnnotations, snapshot.closed]);

  /* Body classes drive cursors and the long-screenshot live mode (old CSS contract). */
  useEffect(() => {
    const body = document.body;
    body.classList.toggle("is-selecting", snapshot.phase === "selecting" && snapshot.shotReady && !snapshot.closed);
    body.classList.toggle("is-editing", snapshot.phase === "editing" && !snapshot.closed);
    body.classList.toggle("is-dragging", !!snapshot.drag);
    body.classList.toggle(
      "is-over-selection",
      (snapshot.overSelection || (snapshot.drag !== null && snapshot.drag.mode === "move")) &&
        !snapshot.tool &&
        !snapshot.longshotActive
    );
    body.classList.toggle("annotating", snapshot.tool !== null && !snapshot.closed);
    body.classList.toggle("picking-color", snapshot.pickingColor && !snapshot.closed);
    body.classList.toggle("is-longshot-active", snapshot.longshotActive && !snapshot.closed);
    body.classList.toggle("is-longshot-live", snapshot.longshotActive && !snapshot.longshotLegacy && !snapshot.closed);
    body.classList.toggle("is-closed", snapshot.closed);
  }, [
    snapshot.phase,
    snapshot.shotReady,
    snapshot.closed,
    snapshot.drag,
    snapshot.overSelection,
    snapshot.tool,
    snapshot.pickingColor,
    snapshot.longshotActive,
    snapshot.longshotLegacy,
  ]);

  function onDocumentPointerDownCapture(event: PointerEvent): void {
    const s = snapRef.current as CaptureSnapshot;
    if (s.pickingColor) return;
    if (s.colorPanel === "none") return;
    const target = event.target as Element | null;
    if (target && typeof target.closest === "function") {
      if (
        target.closest(
          "#palette-color-popover, #palette-custom-color, #palette-color-button, #palette-color-group"
        )
      ) {
        return;
      }
    }
    commit({ colorPanel: "none" });
  }

  /* Refresh the handlers object every render so long-lived listeners never see stale closures. */
  handlersRef.current = {
    beginCapture,
    onArmed,
    onSelectionState,
    onCopyColor,
    onLongshotStarted,
    onLongshotCancelled,
    onLegacyProgress,
    onLegacyDone,
    onMouseDown,
    onMouseMove,
    onMouseUp: (event: MouseEvent) => onMouseUp(event),
    onKeyDown,
    onBlur,
    onMouseOut,
    onResize,
    onContextMenu,
    onColorPickPointerDown,
    onDocumentPointerDownCapture,
    handleImageLoaded,
    handleImageError,
  };

  const actions: CaptureActions = {
    beginCapture,
    handleImageLoaded,
    handleImageError,
    retryLoad,
    closeError,
    selectTool,
    setEditorOption,
    setShapeMode,
    setColorPanel,
    startColorPicking,
    handleBarAction,
    handlePreset,
    beginResize,
  };

    return {
    snapshot,
    history,
    imageRef,
    canvasRef,
    barRef,
    paletteRef,
    sizeRef,
    actions,
  };
}
