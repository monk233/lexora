/*
 * Pure model for the capture overlay (R2 P5).
 *
 * The old `web/capture.js` keeps everything in one mutable closure. These
 * helpers are the coordinate / toolbar / configuration math extracted from it
 * verbatim so the React window can keep the exact same contracts (global
 * physical rects, per-monitor CSS intersections, 8 px minimum, toolbar
 * configuration) while remaining unit-testable.
 */

export interface Point {
  x: number;
  y: number;
}

export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface MonitorInfo extends CaptureRect {
  index: number;
}

export type HandleDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const HANDLE_DIRS: readonly HandleDir[] = [
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
];

export type CaptureTone = "info" | "success" | "error";
export type CaptureColorPanel = "none" | "preset" | "custom";

/* -------------------------------------------------------------------------- */
/* Constants (mirroring web/capture.js)                                       */
/* -------------------------------------------------------------------------- */

export const ANNOTATION_TOOLS = ["shape", "arrow", "pen", "text", "number", "mosaic"] as const;
export type CaptureDrawTool = (typeof ANNOTATION_TOOLS)[number];

/** Every configurable screenshot-toolbar entry (contract §4 / §11.2). */
export const CONFIG_ENTRIES = [
  "pin",
  "shape",
  "arrow",
  "pen",
  "text",
  "number",
  "mosaic",
  "ocr",
  "translate",
  "explain",
  "longshot",
] as const;
export type ConfigEntry = (typeof CONFIG_ENTRIES)[number];
export const DEFAULT_CAPTURE_SKILLS: string[] = [...CONFIG_ENTRIES];
export const STATIC_ACTIONS = ["ocr", "translate", "explain"] as const;
export const CUSTOM_SKILL_PREFIX = "custom-";

export const MIN_SELECTION_PHYSICAL = 8;
export const CLICK_SLOP = 4;
export const MONITOR_POLL_INTERVAL = 120;
export const MONITOR_POLL_ATTEMPTS = 75;
export const READY_RETRIES = 3;
export const READY_RETRY_DELAY = 150;
export const SELECT_BROADCAST_MS = 28;
export const LOUPE_SPAN = 15;
export const LOUPE_THROTTLE_MS = 40;
export const HOVER_THROTTLE_MS = 40;
export const EDGE_PAD = 10;
export const BAR_GAP = 8;
export const PALETTE_GAP = 8;
export const FLOATING_PANEL_GAP = 6;
export const HINT_VISIBLE_MS = 3200;
export const HINT_FADE_MS = 420;
export const TOAST_MS = 4200;

/** Backend wording of the generic screenshot load failure. */
export const GENERIC_LOAD_ERROR = "截图加载失败";

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

export function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function round(value: unknown): number {
  return Math.round(Number(value) || 0);
}

export function positiveNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function cloneRect<T extends CaptureRect | null | undefined>(rect: T): T extends null | undefined ? null : CaptureRect {
  return (rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null) as T extends null | undefined
    ? null
    : CaptureRect;
}

export function sameGlobalRect(a: CaptureRect | null | undefined, b: CaptureRect | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export function sameLocalRect(a: CaptureRect | null | undefined, b: CaptureRect | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return (
    Math.abs(a.x - b.x) < 0.6 &&
    Math.abs(a.y - b.y) < 0.6 &&
    Math.abs(a.width - b.width) < 0.6 &&
    Math.abs(a.height - b.height) < 0.6
  );
}

export function pointInRect(point: Point | null | undefined, rect: CaptureRect | null | undefined): boolean {
  if (!point || !rect) return false;
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

export function rectArea(rect: CaptureRect | null | undefined): number {
  return rect ? Math.max(0, rect.width) * Math.max(0, rect.height) : 0;
}

export function errorMessage(error: unknown, fallback: string): string {
  if (!error) return fallback;
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const candidate = error as { message?: unknown };
    if (typeof candidate.message === "string" && candidate.message) return candidate.message;
  }
  try {
    return String(error);
  } catch {
    return fallback;
  }
}

/* -------------------------------------------------------------------------- */
/* URL / environment                                                          */
/* -------------------------------------------------------------------------- */

export function readMonitorIndex(search: string = typeof window !== "undefined" ? window.location.search : ""): number {
  const match = /[?&]monitor=(\d+)/.exec(search || "");
  return match ? Math.max(0, parseInt(match[1], 10) || 0) : 0;
}

/** Language before the backend responds: URL `?lang=` wins over the document guess. */
export function captureInitialLocale(
  search: string = typeof window !== "undefined" ? window.location.search : "",
  documentLang: string = typeof document !== "undefined" ? document.documentElement.lang : "",
  navigatorLang: string = typeof navigator !== "undefined" ? navigator.language : ""
): string {
  try {
    const lang = new URLSearchParams(search).get("lang") || "";
    if (lang) return lang;
  } catch {
    /* ignore malformed search */
  }
  return documentLang || navigatorLang || "zh";
}

export function captureWindowLabel(monitor: number): string {
  return `capture-${Math.max(0, Math.floor(Number(monitor) || 0))}`;
}

export function makeCaptureRequestId(): string {
  return `capture-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function dprFrom(value: unknown): number {
  const dpr = Number(value);
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

export function currentDpr(): number {
  if (typeof window === "undefined") return 1;
  return dprFrom(window.devicePixelRatio);
}

export function viewportSize(): Size {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return { width: 1, height: 1 };
  }
  return {
    width: Math.max(1, document.documentElement.clientWidth || window.innerWidth || 1),
    height: Math.max(1, document.documentElement.clientHeight || window.innerHeight || 1),
  };
}

/* -------------------------------------------------------------------------- */
/* Toolbar configuration                                                      */
/* -------------------------------------------------------------------------- */

export type ToolbarGroup = "pin" | "tools" | "actions" | "longshot";

export function isConfigEntry(id: string): id is ConfigEntry {
  return (CONFIG_ENTRIES as readonly string[]).includes(id);
}

export function isAnnotationTool(id: string | null | undefined): id is CaptureDrawTool {
  return !!id && (ANNOTATION_TOOLS as readonly string[]).includes(id);
}

export function isCustomSkillId(id: string): boolean {
  return id.startsWith(CUSTOM_SKILL_PREFIX);
}

export function defaultCustomSkillLabel(fallback: string): string {
  return fallback;
}

/** Only enabled custom `kind: "image"` skills may appear in the capture toolbar. */
export function collectCustomImageSkills(
  rawList: unknown,
  fallbackLabel: string
): Record<string, CustomImageSkill> {
  const result: Record<string, CustomImageSkill> = {};
  if (!Array.isArray(rawList)) return result;
  for (const entry of rawList) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const id = String(item.id == null ? "" : item.id).trim().toLowerCase();
    if (!id || !isCustomSkillId(id)) continue;
    if (String(item.kind == null ? "" : item.kind).trim().toLowerCase() !== "image") continue;
    const label = String(item.label == null ? "" : item.label).trim();
    result[id] = {
      id,
      label: label.slice(0, 20) || fallbackLabel,
      icon: String(item.icon == null ? "" : item.icon).trim(),
    };
  }
  return result;
}

/**
 * Validate the configured toolbar list: built-ins always pass, custom ids only
 * when the skill definition exists. Unknown values (including the retired
 * "copy") are dropped, repeats ignored, order preserved. A missing/invalid value
 * falls back to every default entry; an explicit empty list means "only the
 * fixed undo/redo/cancel/confirm buttons".
 */
export function normalizeCaptureSkills(
  raw: unknown,
  customSkills?: Record<string, CustomImageSkill> | null
): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_CAPTURE_SKILLS];
  const result: string[] = [];
  for (const item of raw) {
    const value = String(item == null ? "" : item).trim().toLowerCase();
    if (!value || result.includes(value)) continue;
    if (isConfigEntry(value) || (customSkills && customSkills[value])) result.push(value);
  }
  return result;
}

/** Ordered entries to render inside `#capture-bar-items` (preset handled separately). */
export function toolbarEntries(
  captureSkills: readonly string[],
  presetSkillId: string,
  customSkills?: Record<string, CustomImageSkill> | null
): string[] {
  const preset = String(presetSkillId || "").trim().toLowerCase();
  const result: string[] = [];
  for (const raw of captureSkills || []) {
    const value = String(raw == null ? "" : raw).trim().toLowerCase();
    if (!value || value === preset) continue;
    if (isConfigEntry(value) || (customSkills && customSkills[value])) result.push(value);
  }
  return result;
}

/** Groups only decide where separators appear between adjacent entries. */
export function configGroup(id: string): ToolbarGroup {
  if (id === "pin") return "pin";
  if (id === "longshot") return "longshot";
  if ((ANNOTATION_TOOLS as readonly string[]).includes(id)) return "tools";
  return "actions";
}

export interface CustomImageSkill {
  id: string;
  label: string;
  icon: string;
}

export function isConfigEnabled(captureSkills: readonly string[] | null | undefined, id: string): boolean {
  if (!Array.isArray(captureSkills)) return false;
  return captureSkills.includes(String(id || "").trim().toLowerCase());
}

/** Labels/description keys for built-in toolbar entries. */
export function entryLabelKey(id: string): string {
  if (isConfigEntry(id)) return `capture.${id}`;
  return "capture.imageSkill";
}

/** Cross-monitor selections disable annotations and long screenshots. */
export interface ToolbarDisabledState {
  actions: boolean;
  tools: boolean;
  longshot: boolean;
  preset: boolean;
  undo: boolean;
  redo: boolean;
}

export function toolbarDisabledState(input: {
  busy: boolean;
  longshotActive: boolean;
  crossScreen: boolean;
  canUndo: boolean;
  canRedo: boolean;
}): ToolbarDisabledState {
  const canAct = !input.busy && !input.longshotActive;
  const tools = input.busy || input.longshotActive || input.crossScreen;
  return {
    actions: input.busy,
    tools,
    longshot: tools,
    preset: input.busy || input.longshotActive,
    undo: !canAct || !input.canUndo,
    redo: !canAct || !input.canRedo,
  };
}

/* -------------------------------------------------------------------------- */
/* Global physical selection math (cross-monitor, mirrors capture.js)         */
/* -------------------------------------------------------------------------- */

export function normalizeGlobalRect(start: Point, end: Point): CaptureRect {
  const left = Math.round(Math.min(start.x, end.x));
  const top = Math.round(Math.min(start.y, end.y));
  const right = Math.round(Math.max(start.x, end.x));
  const bottom = Math.round(Math.max(start.y, end.y));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function monitorRectOf(monitor: CaptureRect): CaptureRect {
  return { x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height };
}

export function globalIntersect(a: CaptureRect | null | undefined, b: CaptureRect | null | undefined): CaptureRect | null {
  if (!a || !b) return null;
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right - left <= 0 || bottom - top <= 0) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function layoutBoundsFor(monitors: readonly MonitorInfo[]): CaptureRect | null {
  if (!monitors.length) return null;
  let left = monitors[0].x;
  let top = monitors[0].y;
  let right = monitors[0].x + monitors[0].width;
  let bottom = monitors[0].y + monitors[0].height;
  for (let index = 1; index < monitors.length; index += 1) {
    left = Math.min(left, monitors[index].x);
    top = Math.min(top, monitors[index].y);
    right = Math.max(right, monitors[index].x + monitors[index].width);
    bottom = Math.max(bottom, monitors[index].y + monitors[index].height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Monitors of the session, or just this overlay's fallback monitor. */
export function resolveMonitors(
  monitors: readonly MonitorInfo[],
  fallback: MonitorInfo | null | undefined
): MonitorInfo[] {
  if (monitors && monitors.length) return [...monitors];
  return fallback ? [fallback] : [];
}

/** The monitor containing the selection's bottom-right corner (fallback: largest intersection). */
export function ownerForRect(rect: CaptureRect | null, monitors: readonly MonitorInfo[]): number {
  if (!rect) return -1;
  const list = monitors.length ? monitors : [];
  const right = rect.x + rect.width - 1;
  const bottom = rect.y + rect.height - 1;
  for (const monitor of list) {
    if (
      right >= monitor.x &&
      right < monitor.x + monitor.width &&
      bottom >= monitor.y &&
      bottom < monitor.y + monitor.height
    ) {
      return monitor.index;
    }
  }
  let best = -1;
  let bestArea = 0;
  for (const monitor of list) {
    const area = rectArea(globalIntersect(rect, monitorRectOf(monitor)));
    if (area > bestArea) {
      bestArea = area;
      best = monitor.index;
    }
  }
  return best;
}

export function selectionBoundsFor(
  layoutBounds: CaptureRect | null,
  fallbackMonitor: MonitorInfo | null
): CaptureRect {
  return (
    layoutBounds ||
    layoutBoundsFor(fallbackMonitor ? [fallbackMonitor] : []) || { x: 0, y: 0, width: 1, height: 1 }
  );
}

export function clampMovingSelection(rect: CaptureRect, bounds: CaptureRect): CaptureRect {
  const x = clamp(rect.x, bounds.x, Math.max(bounds.x, bounds.x + bounds.width - rect.width));
  const y = clamp(rect.y, bounds.y, Math.max(bounds.y, bounds.y + bounds.height - rect.height));
  return { x: Math.round(x), y: Math.round(y), width: rect.width, height: rect.height };
}

export interface ResizeDragInput {
  origin: CaptureRect;
  start: Point;
  dir: HandleDir;
}

/** Resize a global physical selection from one of the 8 handles; min 8 px, clamped to bounds. */
export function resizeGlobalSelection(
  drag: ResizeDragInput,
  point: Point,
  bounds: CaptureRect,
  min: number = MIN_SELECTION_PHYSICAL
): CaptureRect {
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

export function isCrossScreenSelection(
  selection: CaptureRect | null | undefined,
  monitors: readonly MonitorInfo[]
): boolean {
  if (!selection) return false;
  let count = 0;
  for (const monitor of monitors) {
    if (globalIntersect(selection, monitorRectOf(monitor))) {
      count += 1;
      if (count > 1) return true;
    }
  }
  return false;
}

/** Global physical rect -> local CSS rect clipped to this monitor (`null` when no overlap). */
export function globalToLocalRect(
  rect: CaptureRect | null | undefined,
  origin: Point,
  dpr: number,
  view: Size
): CaptureRect | null {
  if (!rect) return null;
  const ratio = dprFrom(dpr);
  const left = Math.max(0, (rect.x - origin.x) / ratio);
  const top = Math.max(0, (rect.y - origin.y) / ratio);
  const right = Math.min(view.width, (rect.x + rect.width - origin.x) / ratio);
  const bottom = Math.min(view.height, (rect.y + rect.height - origin.y) / ratio);
  if (right - left < 1 || bottom - top < 1) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Local CSS point -> global physical point of this monitor. */
export function localToPhysicalPoint(point: Point, origin: Point, dpr: number): Point {
  const ratio = dprFrom(dpr);
  return {
    x: Math.round(origin.x + point.x * ratio),
    y: Math.round(origin.y + point.y * ratio),
  };
}

/**
 * Local CSS rect -> this monitor's physical pixel rect (passed next to the
 * global selection as the legacy `index + rect` pair). Mapping uses the
 * original screenshot size from the session, not the decoded JPEG size.
 */
export function physicalRect(
  rect: CaptureRect | null | undefined,
  imageSize: Size,
  view: Size
): CaptureRect {
  const imageWidth = imageSize.width || view.width;
  const imageHeight = imageSize.height || view.height;
  const scaleX = imageWidth / view.width;
  const scaleY = imageHeight / view.height;
  const source = rect || { x: 0, y: 0, width: view.width, height: view.height };
  const x = clamp(Math.round(source.x * scaleX), 0, Math.max(0, imageWidth - 1));
  const y = clamp(Math.round(source.y * scaleY), 0, Math.max(0, imageHeight - 1));
  const width = clamp(Math.round(source.width * scaleX), 1, Math.max(1, imageWidth - x));
  const height = clamp(Math.round(source.height * scaleY), 1, Math.max(1, imageHeight - y));
  return { x, y, width, height };
}

/** Raw pointer client coordinates (not clamped; matches `rawPointFromEvent`). */
export function rawPointFromEvent(event: { clientX?: number; clientY?: number }): Point {
  return { x: Number(event.clientX) || 0, y: Number(event.clientY) || 0 };
}

/** Clamped pointer coordinates for click commits. */
export function pointFromEvent(event: { clientX?: number; clientY?: number }, view: Size): Point {
  return {
    x: clamp(Number(event.clientX) || 0, 0, view.width),
    y: clamp(Number(event.clientY) || 0, 0, view.height),
  };
}

/** True when the confirmed selection fills this overlay, so dragging inside redraws instead of panning. */
export function selectionCoversViewport(rect: CaptureRect | null | undefined, view: Size): boolean {
  if (!rect) return false;
  return rect.width >= view.width - 1 && rect.height >= view.height - 1;
}

/* -------------------------------------------------------------------------- */
/* Gesture state (shared by the hook and the pure tests)                      */
/* -------------------------------------------------------------------------- */

export type CaptureDrag =
  | {
      mode: "select";
      start: Point;
      snapGlobal: CaptureRect | null;
      snapLocal: CaptureRect | null;
      moved: boolean;
    }
  | { mode: "move"; start: Point; origin: CaptureRect }
  | { mode: "resize"; dir: HandleDir; start: Point; origin: CaptureRect };

/** Hover preview rectangle in local CSS px, or null. */
export function hoverPreviewRect(input: {
  phase: "selecting" | "editing";
  drag: CaptureDrag | null;
  hoverLocal: CaptureRect | null;
}): CaptureRect | null {
  if (input.phase !== "selecting") return null;
  if (input.drag) {
    return input.drag.mode === "select" && !input.drag.moved ? input.drag.snapLocal : null;
  }
  return input.hoverLocal;
}

/** Cutout rect of the four dimming mask pieces. */
export function maskCutoutRect(input: {
  selection: CaptureRect | null;
  rect: CaptureRect | null;
  hoverPreview: CaptureRect | null;
}): CaptureRect | null {
  if (input.selection) return input.rect;
  const preview = input.hoverPreview;
  return preview && preview.width > 0 && preview.height > 0 ? preview : null;
}

export interface MaskPieces {
  top: CaptureRect;
  left: CaptureRect;
  right: CaptureRect;
  bottom: CaptureRect;
}

/** Splits the viewport into four dimmed pieces around `rect` (null dims everything). */
export function maskPiecesFor(rect: CaptureRect | null, view: Size): MaskPieces {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return {
      top: { x: 0, y: 0, width: view.width, height: view.height },
      left: { x: 0, y: 0, width: 0, height: 0 },
      right: { x: 0, y: 0, width: 0, height: 0 },
      bottom: { x: 0, y: 0, width: 0, height: 0 },
    };
  }
  return {
    top: { x: 0, y: 0, width: view.width, height: rect.y },
    left: { x: 0, y: rect.y, width: rect.x, height: rect.height },
    right: {
      x: rect.x + rect.width,
      y: rect.y,
      width: view.width - (rect.x + rect.width),
      height: rect.height,
    },
    bottom: {
      x: 0,
      y: rect.y + rect.height,
      width: view.width,
      height: view.height - (rect.y + rect.height),
    },
  };
}

/** Bar anchor: right-aligned below the selection, flipping above or inside when out of space. */
export function layoutBarPosition(input: {
  rect: CaptureRect;
  view: Size;
  barWidth: number;
  barHeight: number;
  edgePad?: number;
  gap?: number;
}): Point {
  const edge = input.edgePad ?? EDGE_PAD;
  const gap = input.gap ?? BAR_GAP;
  const { rect, view, barWidth, barHeight } = input;
  const maxLeft = Math.max(edge, view.width - barWidth - edge);
  const left = clamp(rect.x + rect.width - barWidth, edge, maxLeft);
  const below = rect.y + rect.height + gap;
  const above = rect.y - barHeight - gap;
  let top: number;
  if (below + barHeight <= view.height - edge) top = below;
  else if (above >= edge) top = above;
  else {
    top = clamp(
      rect.y + rect.height - barHeight - gap,
      edge,
      Math.max(edge, view.height - barHeight - edge)
    );
  }
  return { x: Math.round(left), y: Math.round(top) };
}

/** Palette anchor: below the toolbar by default, flipping above when it does not fit. */
export function layoutPalettePosition(input: {
  barRect: { left: number; top: number; bottom: number };
  view: Size;
  paletteWidth: number;
  paletteHeight: number;
  edgePad?: number;
  gap?: number;
}): Point {
  const edge = input.edgePad ?? EDGE_PAD;
  const gap = input.gap ?? PALETTE_GAP;
  const { barRect, view, paletteWidth, paletteHeight } = input;
  const left = clamp(barRect.left, edge, Math.max(edge, view.width - paletteWidth - edge));
  const belowTop = barRect.bottom + gap;
  const aboveTop = barRect.top - paletteHeight - gap;
  let top: number;
  if (view.height - belowTop >= paletteHeight + edge) top = belowTop;
  else if (aboveTop >= edge) top = aboveTop;
  else {
    top = clamp(belowTop, edge, Math.max(edge, view.height - paletteHeight - edge));
  }
  return { x: Math.round(left), y: Math.round(top) };
}

/** Floating colour panel anchor: below the trigger when it fits, otherwise above (clamped). */
export function layoutFloatingPanelPosition(input: {
  anchor: { left: number; top: number; bottom: number };
  view: Size;
  panelWidth: number;
  panelHeight: number;
  edgePad?: number;
  gap?: number;
}): Point {
  const edge = input.edgePad ?? EDGE_PAD;
  const gap = input.gap ?? FLOATING_PANEL_GAP;
  const { anchor, view, panelWidth, panelHeight } = input;
  const left = clamp(anchor.left, edge, Math.max(edge, view.width - panelWidth - edge));
  const belowTop = anchor.bottom + gap;
  const aboveTop = anchor.top - panelHeight - gap;
  let top: number;
  if (view.height - belowTop >= panelHeight + edge) top = belowTop;
  else if (aboveTop >= edge) top = aboveTop;
  else {
    top = clamp(belowTop, edge, Math.max(edge, view.height - panelHeight - edge));
  }
  return { x: Math.round(left), y: Math.round(top) };
}

/** Size label: top-left of the selection, flipping inside when the top edge is too close. */
export function layoutSizeLabelPosition(input: {
  rect: CaptureRect;
  view: Size;
  labelWidth: number;
  labelHeight: number;
}): Point {
  const { rect, view, labelWidth, labelHeight } = input;
  const left = clamp(rect.x, 4, Math.max(4, view.width - labelWidth - 4));
  let top = rect.y - labelHeight - 8;
  if (top < 4) top = rect.y + 8;
  if (top + labelHeight > view.height - 4) {
    top = clamp(rect.y - labelHeight - 8, 4, Math.max(4, view.height - labelHeight - 4));
  }
  return { x: Math.round(left), y: Math.round(top) };
}

/** Loupe position: offset bottom-right of the pointer, flipping near the viewport edges. */
export function layoutLoupePosition(input: {
  point: Point;
  view: Size;
  width: number;
  height: number;
}): Point {
  const { point, view, width, height } = input;
  let left = point.x + 18;
  let top = point.y + 18;
  if (left + width > view.width - 4) left = point.x - width - 18;
  if (top + height > view.height - 4) top = point.y - height - 18;
  left = clamp(left, 4, Math.max(4, view.width - width - 4));
  top = clamp(top, 4, Math.max(4, view.height - height - 4));
  return { x: Math.round(left), y: Math.round(top) };
}

/* -------------------------------------------------------------------------- */
/* Selection outline rendering helper                                         */
/* -------------------------------------------------------------------------- */

export interface SelectionEdgeVisibility {
  top: boolean;
  bottom: boolean;
  left: boolean;
  right: boolean;
}

export interface SelectionOutline {
  edges: SelectionEdgeVisibility;
  handles: Record<HandleDir, Point>;
  edgeVisible: boolean;
}

/** Computes the CSS positions of the four real borders and the eight handles. */
export function selectionOutlineFor(input: {
  selection: CaptureRect;
  rect: CaptureRect | null;
  monitor: CaptureRect;
  dpr: number;
  view: Size;
}): SelectionOutline {
  const { selection, rect, monitor, view } = input;
  const ratio = dprFrom(input.dpr);
  const topY = (selection.y - monitor.y) / ratio;
  const bottomY = (selection.y + selection.height - monitor.y) / ratio;
  const leftX = (selection.x - monitor.x) / ratio;
  const rightX = (selection.x + selection.width - monitor.x) / ratio;
  const edges: SelectionEdgeVisibility = {
    top: !!rect && topY >= -0.5 && topY <= view.height + 0.5,
    bottom: !!rect && bottomY >= -0.5 && bottomY <= view.height + 0.5,
    left: !!rect && leftX >= -0.5 && leftX <= view.width + 0.5,
    right: !!rect && rightX >= -0.5 && rightX <= view.width + 0.5,
  };
  const centerX = selection.x + selection.width / 2;
  const centerY = selection.y + selection.height / 2;
  const physical: Record<HandleDir, [number, number]> = {
    nw: [selection.x, selection.y],
    n: [centerX, selection.y],
    ne: [selection.x + selection.width, selection.y],
    e: [selection.x + selection.width, centerY],
    se: [selection.x + selection.width, selection.y + selection.height],
    s: [centerX, selection.y + selection.height],
    sw: [selection.x, selection.y + selection.height],
    w: [selection.x, centerY],
  };
  const handles = {} as Record<HandleDir, Point>;
  for (const dir of HANDLE_DIRS) {
    handles[dir] = {
      x: (physical[dir][0] - monitor.x) / ratio,
      y: (physical[dir][1] - monitor.y) / ratio,
    };
  }
  return { edges, handles, edgeVisible: !!rect };
}

/** Handles are shown in the editing phase only and only where they fall near this overlay. */
export function handleVisible(point: Point, view: Size, editing: boolean): boolean {
  return (
    editing &&
    point.x >= -8 &&
    point.y >= -8 &&
    point.x <= view.width + 8 &&
    point.y <= view.height + 8
  );
}
