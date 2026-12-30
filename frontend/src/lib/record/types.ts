/* Screen-recording vocabulary shared by the settings panel and the three
 * recording windows (`record-bar`, `record-preview`, `record-select`).
 *
 * Field names mirror the Rust contract (camelCase): `record_status`,
 * `record_sources`, `record_state` / the `record-state` event, `record_start`,
 * `record_stop`, `record_choose_dir`, `record_region_*`,
 * `record_last_session` and `RecordSession`.
 *
 * The normalizers below are deliberately tolerant of missing/aliased fields:
 * the backend is implemented in parallel and an older/newer bridge should
 * never crash a window. Unknown values fall back to safe defaults.
 */
import { RECORD_FALLBACK } from "@/lib/settings/hotkeys";
import type { RecordSettings, Unsubscribe } from "@/lib/settings/types";

import { fileBasename } from "./format";

export type { RecordSettings, Unsubscribe };

export type RecordSourceKind = "monitor" | "window" | "region";
export type RecordStatus =
  | "idle"
  | "countdown"
  | "recording"
  | "processing"
  | "finished"
  | "error";
export type RecordFps = 24 | 30 | 60;
export type RecordResolution = "source" | "1080p" | "720p" | "480p";
export type RecordQuality = "high" | "balanced" | "compact";
export type RecordAudioMode = "system" | "microphone" | "mute";
export type RecordFocusStrength = "subtle" | "standard" | "strong";

export const RECORD_SOURCE_KINDS: readonly RecordSourceKind[] = ["monitor", "window", "region"];
export const RECORD_FPS_VALUES: readonly RecordFps[] = [24, 30, 60];
export const RECORD_RESOLUTIONS: readonly RecordResolution[] = ["source", "1080p", "720p", "480p"];
export const RECORD_QUALITIES: readonly RecordQuality[] = ["high", "balanced", "compact"];
export const RECORD_AUDIO_MODES: readonly RecordAudioMode[] = ["system", "microphone", "mute"];
export const RECORD_FOCUS_STRENGTHS: readonly RecordFocusStrength[] = ["subtle", "standard", "strong"];
export const RECORD_COUNTDOWNS: readonly number[] = [0, 3, 5];
export const RECORD_STATUSES: readonly RecordStatus[] = [
  "idle",
  "countdown",
  "recording",
  "processing",
  "finished",
  "error",
];

export interface RecordMonitor {
  id: string;
  name: string;
  x?: number;
  y?: number;
  width: number;
  height: number;
  scaleFactor?: number;
  primary: boolean;
}

export interface RecordWindowSource {
  id: string;
  title: string;
  app: string;
  kind: "window" | "browser";
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface RecordMicrophone {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface RecordOutput {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface RecordSourcesResult {
  ok: boolean;
  monitors: RecordMonitor[];
  windows: RecordWindowSource[];
  microphones: RecordMicrophone[];
  outputs: RecordOutput[];
  defaultOutput?: RecordOutput;
  outputDir?: string;
  error?: string;
  hint?: string;
}

export interface RecordRuntimeState {
  status: RecordStatus;
  sessionId?: string;
  elapsedMs: number;
  progress?: number;
  remainingMs?: number;
  sourceLabel?: string;
  sourceKind?: string;
  sourceId?: string;
  error?: string;
  hint?: string;
  outputPath?: string;
}

export const IDLE_RECORD_RUNTIME: RecordRuntimeState = {
  status: "idle",
  elapsedMs: 0,
  sourceLabel: "",
};

export interface RecordStateResult {
  ok: boolean;
  state?: RecordRuntimeState | null;
  error?: string;
  hint?: string;
}

export interface RecordStatusResult {
  ok: boolean;
  ffmpegAvailable: boolean;
  ffmpegPath: string;
  ffmpegVersion?: string;
  outputDir?: string;
  state?: RecordRuntimeState | null;
  error?: string;
  hint?: string;
}

export interface RecordFfmpegInstallResult extends RecordActionResult {
  path?: string;
  version?: string;
}

export interface RecordSession {
  id: string;
  path: string;
  rawPath?: string;
  name: string;
  createdAt?: number;
  durationMs: number;
  width?: number;
  height?: number;
  fps?: number;
  sizeBytes?: number;
  sourceKind?: string;
  sourceLabel?: string;
  audioMode?: string;
  autoFocused?: boolean;
  editedFrom?: string;
  error?: string;
}

export interface RecordActionResult {
  ok: boolean;
  error?: string;
  hint?: string;
  [key: string]: unknown;
}

export interface RecordStartResult extends RecordActionResult {
  sessionId?: string;
}

export interface RecordStopResult extends RecordActionResult {
  session?: RecordSession | null;
}

export interface RecordChooseDirResult extends RecordActionResult {
  path?: string;
  dir?: string;
  outputDir?: string;
  canceled?: boolean;
}

export interface RecordLastSessionResult extends RecordActionResult {
  session?: RecordSession | null;
}

export interface RecordStartInput {
  sourceKind: RecordSourceKind;
  sourceId: string;
  sourceLabel: string;
}

export interface RecordRegionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RecordRegionContextResult extends RecordActionResult {
  originX?: number;
  originY?: number;
  width?: number;
  height?: number;
  scaleFactor?: number;
}

export interface RecordRegionHoverResult extends RecordActionResult {
  rect?: RecordRegionRect | null;
}

export interface RecordRegionSelectedPayload {
  sourceId?: string;
  sourceLabel?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface RegionSelectionInfo {
  sourceId: string;
  sourceLabel: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/* ---- Defaults ----------------------------------------------------------- */

/** Mirrors the Rust `Settings.record` defaults. */
export const DEFAULT_RECORD_SETTINGS: RecordSettings = {
  hotkey: RECORD_FALLBACK,
  hotkeyEnabled: true,
  sourceKind: "monitor",
  sourceId: "",
  sourceLabel: "",
  fps: 30,
  resolution: "source",
  quality: "balanced",
  audioMode: "system",
  microphoneEnabled: true,
  systemAudioEnabled: true,
  microphoneId: "",
  showCursor: true,
  showRecordingFrame: true,
  showStatusCapsule: true,
  clickEffects: true,
  autoFocus: true,
  focusStrength: "standard",
  countdownSecs: 3,
  outputDir: "",
  ffmpegPath: "",
};

type RecordField = keyof RecordSettings;

/** Merge a partial/unknown server value over the schema defaults. */
export function resolveRecordSettings(value: unknown): RecordSettings {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const merged: RecordSettings = { ...DEFAULT_RECORD_SETTINGS };
  const str = (key: RecordField, fallback: string): string => {
    const raw = source[key];
    return typeof raw === "string" ? raw : fallback;
  };
  const bool = (key: RecordField, fallback: boolean): boolean => {
    const raw = source[key];
    return typeof raw === "boolean" ? raw : fallback;
  };
  merged.hotkey = str("hotkey", DEFAULT_RECORD_SETTINGS.hotkey).trim() || RECORD_FALLBACK;
  merged.hotkeyEnabled = bool("hotkeyEnabled", DEFAULT_RECORD_SETTINGS.hotkeyEnabled);
  merged.sourceKind = asSourceKind(source.sourceKind, DEFAULT_RECORD_SETTINGS.sourceKind);
  merged.sourceId = str("sourceId", DEFAULT_RECORD_SETTINGS.sourceId);
  merged.sourceLabel = str("sourceLabel", DEFAULT_RECORD_SETTINGS.sourceLabel);
  merged.fps = asFps(source.fps, DEFAULT_RECORD_SETTINGS.fps);
  merged.resolution = asResolution(source.resolution, DEFAULT_RECORD_SETTINGS.resolution);
  merged.quality = asQuality(source.quality, DEFAULT_RECORD_SETTINGS.quality);
  merged.audioMode = asAudioMode(source.audioMode, DEFAULT_RECORD_SETTINGS.audioMode);
  merged.microphoneEnabled = bool("microphoneEnabled", DEFAULT_RECORD_SETTINGS.microphoneEnabled);
  merged.systemAudioEnabled = bool(
    "systemAudioEnabled",
    DEFAULT_RECORD_SETTINGS.systemAudioEnabled
  );
  merged.microphoneId = str("microphoneId", DEFAULT_RECORD_SETTINGS.microphoneId);
  merged.showCursor = bool("showCursor", DEFAULT_RECORD_SETTINGS.showCursor);
  merged.showRecordingFrame = bool(
    "showRecordingFrame",
    DEFAULT_RECORD_SETTINGS.showRecordingFrame
  );
  merged.showStatusCapsule = bool(
    "showStatusCapsule",
    DEFAULT_RECORD_SETTINGS.showStatusCapsule
  );
  merged.clickEffects = bool("clickEffects", DEFAULT_RECORD_SETTINGS.clickEffects);
  merged.autoFocus = bool("autoFocus", DEFAULT_RECORD_SETTINGS.autoFocus);
  merged.focusStrength = asFocusStrength(
    source.focusStrength,
    DEFAULT_RECORD_SETTINGS.focusStrength
  );
  const rawCountdown = Number(source.countdownSecs);
  merged.countdownSecs = Number.isFinite(rawCountdown)
    ? Math.max(0, Math.min(5, Math.round(rawCountdown)))
    : DEFAULT_RECORD_SETTINGS.countdownSecs;
  merged.outputDir = str("outputDir", DEFAULT_RECORD_SETTINGS.outputDir);
  merged.ffmpegPath = str("ffmpegPath", DEFAULT_RECORD_SETTINGS.ffmpegPath);
  return merged;
}

export function asSourceKind(value: unknown, fallback: RecordSourceKind): RecordSourceKind {
  return typeof value === "string" && (RECORD_SOURCE_KINDS as readonly string[]).includes(value)
    ? (value as RecordSourceKind)
    : fallback;
}

export function asFps(value: unknown, fallback: RecordFps): RecordFps {
  const numeric = Number(value);
  return (RECORD_FPS_VALUES as readonly number[]).includes(numeric) ? (numeric as RecordFps) : fallback;
}

export function asResolution(value: unknown, fallback: RecordResolution): RecordResolution {
  return typeof value === "string" && (RECORD_RESOLUTIONS as readonly string[]).includes(value)
    ? (value as RecordResolution)
    : fallback;
}

export function asQuality(value: unknown, fallback: RecordQuality): RecordQuality {
  return typeof value === "string" && (RECORD_QUALITIES as readonly string[]).includes(value)
    ? (value as RecordQuality)
    : fallback;
}

export function asAudioMode(value: unknown, fallback: RecordAudioMode): RecordAudioMode {
  return typeof value === "string" && (RECORD_AUDIO_MODES as readonly string[]).includes(value)
    ? (value as RecordAudioMode)
    : fallback;
}

export function asFocusStrength(value: unknown, fallback: RecordFocusStrength): RecordFocusStrength {
  return typeof value === "string" && (RECORD_FOCUS_STRENGTHS as readonly string[]).includes(value)
    ? (value as RecordFocusStrength)
    : fallback;
}

/* ---- Normalizers -------------------------------------------------------- */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function finite(value: unknown): number | undefined {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function statusOf(value: unknown): RecordStatus | null {
  return typeof value === "string" && (RECORD_STATUSES as readonly string[]).includes(value)
    ? (value as RecordStatus)
    : null;
}

/** Parse either a `record_state` envelope, a `record-state` event payload or
 * the bare runtime state. Returns null when the value is not a state at all. */
export function parseRuntimeState(raw: unknown): RecordRuntimeState | null {
  const outer = asRecord(raw);
  if (!outer) return null;
  const inner = asRecord(outer.state);
  const source = inner && statusOf(outer.status) === null && !("elapsedMs" in outer) ? inner : outer;
  const status = statusOf(source.status) ?? statusOf(source.phase);
  if (!status) return null;
  const state: RecordRuntimeState = {
    status,
    elapsedMs: Math.max(0, finite(source.elapsedMs) ?? 0),
  };
  const sessionId = text(source.sessionId);
  if (sessionId) state.sessionId = sessionId;
  const remaining = finite(
    source.remainingMs ??
      source.countdownRemainingMs ??
      (source.countdownSecs !== undefined ? Number(source.countdownSecs) * 1000 : undefined)
  );
  if (remaining !== undefined) state.remainingMs = Math.max(0, remaining);
  const progress = finite(source.progress);
  if (progress !== undefined) state.progress = Math.max(0, Math.min(100, Math.round(progress)));
  const sourceLabel = text(source.sourceLabel);
  if (sourceLabel) state.sourceLabel = sourceLabel;
  const sourceKind = text(source.sourceKind);
  if (sourceKind) state.sourceKind = sourceKind;
  const sourceId = text(source.sourceId);
  if (sourceId) state.sourceId = sourceId;
  const error = text(source.error);
  if (error) state.error = error;
  const hint = text(source.hint);
  if (hint) state.hint = hint;
  const outputPath = text(source.outputPath);
  if (outputPath) state.outputPath = outputPath;
  return state;
}

export function normalizeRecordStatus(raw: unknown): RecordStatusResult {
  const source = asRecord(raw) ?? {};
  const ffmpeg = asRecord(source.ffmpeg);
  const available =
    typeof source.ffmpegAvailable === "boolean"
      ? source.ffmpegAvailable
      : typeof source.available === "boolean"
        ? source.available
        : typeof ffmpeg?.available === "boolean"
          ? (ffmpeg.available as boolean)
          : false;
  const path = text(source.ffmpegPath) || text(source.path) || text(ffmpeg?.path);
  const version = text(source.ffmpegVersion) || text(source.version) || text(ffmpeg?.version);
  const result: RecordStatusResult = {
    ok: source.ok !== false,
    ffmpegAvailable: available,
    ffmpegPath: path,
  };
  if (version) result.ffmpegVersion = version;
  const outputDir = text(source.outputDir);
  if (outputDir) result.outputDir = outputDir;
  const state = parseRuntimeState(source.state);
  if (state) result.state = state;
  const error = text(source.error);
  if (error) result.error = error;
  const hint = text(source.hint);
  if (hint) result.hint = hint;
  return result;
}

export function normalizeRecordSources(raw: unknown): RecordSourcesResult {
  const source = asRecord(raw) ?? {};
  const list = (value: unknown): Record<string, unknown>[] =>
    Array.isArray(value)
      ? value.map(asRecord).filter((item): item is Record<string, unknown> => item !== null)
      : [];

  const monitors: RecordMonitor[] = list(source.monitors)
    .map((item, index) => {
      const id = text(item.id) || `monitor-${index}`;
      const monitor: RecordMonitor = {
        id,
        name: text(item.name) || id,
        width: finite(item.width) ?? 0,
        height: finite(item.height) ?? 0,
        primary: item.primary === true || item.isPrimary === true,
      };
      const x = finite(item.x);
      if (x !== undefined) monitor.x = x;
      const y = finite(item.y);
      if (y !== undefined) monitor.y = y;
      const scaleFactor = finite(item.scaleFactor);
      if (scaleFactor !== undefined) monitor.scaleFactor = scaleFactor;
      return monitor;
    })
    .filter((monitor, index, all) => all.findIndex((item) => item.id === monitor.id) === index);

  const windows: RecordWindowSource[] = list(source.windows)
    .map((item, index) => {
      const id = text(item.id) || `window-${index}`;
      const app = text(item.app) || text(item.appName) || "";
      const title = text(item.title) || app || id;
      const window: RecordWindowSource = {
        id,
        title,
        app: app || title,
        kind: item.kind === "browser" ? "browser" : "window",
      };
      const x = finite(item.x);
      if (x !== undefined) window.x = x;
      const y = finite(item.y);
      if (y !== undefined) window.y = y;
      const width = finite(item.width);
      if (width !== undefined) window.width = width;
      const height = finite(item.height);
      if (height !== undefined) window.height = height;
      return window;
    })
    .filter((window, index, all) => all.findIndex((item) => item.id === window.id) === index);

  const microphones: RecordMicrophone[] = list(source.microphones).map((item, index) => {
    const id = text(item.id) || `microphone-${index}`;
    return {
      id,
      name: text(item.name) || id,
      isDefault: item.isDefault === true || item.default === true,
    };
  });

  const outputs: RecordOutput[] = list(source.outputs).map((item, index) => {
    const id = text(item.id) || `output-${index}`;
    return {
      id,
      name: text(item.name) || id,
      isDefault: item.isDefault === true || item.default === true,
    };
  });

  const result: RecordSourcesResult = {
    ok: source.ok !== false,
    monitors,
    windows,
    microphones,
    outputs,
  };
  const defaultOutput = asRecord(source.defaultOutput);
  if (defaultOutput) {
    const id = text(defaultOutput.id) || text(defaultOutput.name);
    if (id) {
      result.defaultOutput = {
        id,
        name: text(defaultOutput.name) || id,
        isDefault: true,
      };
    }
  }
  const outputDir = text(source.outputDir);
  if (outputDir) result.outputDir = outputDir;
  const error = text(source.error);
  if (error) result.error = error;
  const hint = text(source.hint);
  if (hint) result.hint = hint;
  return result;
}

export function normalizeRecordSession(raw: unknown): RecordSession | null {
  const outer = asRecord(raw);
  if (!outer) return null;
  const inner = asRecord(outer.session);
  const source = inner ?? outer;
  const path = text(source.path);
  const id = text(source.id) || path;
  if (!path && !id) return null;
  const name = text(source.name) || fileBasename(path) || id;
  const session: RecordSession = {
    id,
    path,
    name,
    durationMs: Math.max(0, finite(source.durationMs) ?? 0),
  };
  const rawPath = text(source.rawPath);
  if (rawPath) session.rawPath = rawPath;
  const createdAt = finite(source.createdAt);
  if (createdAt !== undefined) session.createdAt = createdAt;
  const width = finite(source.width);
  if (width !== undefined) session.width = width;
  const height = finite(source.height);
  if (height !== undefined) session.height = height;
  const fps = finite(source.fps);
  if (fps !== undefined) session.fps = fps;
  const sizeBytes = finite(source.sizeBytes);
  if (sizeBytes !== undefined) session.sizeBytes = sizeBytes;
  const sourceKind = text(source.sourceKind);
  if (sourceKind) session.sourceKind = sourceKind;
  const sourceLabel = text(source.sourceLabel);
  if (sourceLabel) session.sourceLabel = sourceLabel;
  const audioMode = text(source.audioMode);
  if (audioMode) session.audioMode = audioMode;
  if (typeof source.autoFocused === "boolean") session.autoFocused = source.autoFocused;
  const editedFrom = text(source.editedFrom);
  if (editedFrom) session.editedFrom = editedFrom;
  const error = text(source.error);
  if (error) session.error = error;
  return session;
}

export function normalizeRegionSelected(raw: unknown): RegionSelectionInfo | null {
  const source = asRecord(raw);
  if (!source) return null;
  const inner = asRecord(source.selection);
  const data = inner ?? source;
  const info: RegionSelectionInfo = {
    sourceId: text(data.sourceId),
    sourceLabel: text(data.sourceLabel),
  };
  const x = finite(data.x);
  if (x !== undefined) info.x = x;
  const y = finite(data.y);
  if (y !== undefined) info.y = y;
  const width = finite(data.width);
  if (width !== undefined) info.width = width;
  const height = finite(data.height);
  if (height !== undefined) info.height = height;
  if (!info.sourceId && !info.sourceLabel && info.width === undefined) return null;
  return info;
}
