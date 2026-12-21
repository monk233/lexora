/* Shared Vitest fakes for the recording bridges (not imported by shipped code). */
import { vi } from "vitest";

import type { RecordApi, RecordStartApi } from "@/lib/record/api";
import type {
  RecordRuntimeState,
  RecordSession,
  RecordSourcesResult,
  RegionSelectionInfo,
} from "@/lib/record/types";
import {
  createFakeSettingsApi,
  type FakeSettingsApi,
} from "@/lib/settings/fake-api";
import type { RecordSettings } from "@/lib/settings/types";

export const TEST_SESSION: RecordSession = {
  id: "session-1",
  path: "C:\\Users\\test\\Videos\\Lexora\\recording-1.mp4",
  name: "recording-1.mp4",
  createdAt: 1_700_000_000_000,
  durationMs: 10_000,
  width: 1920,
  height: 1080,
  fps: 30,
  sizeBytes: 12 * 1024 * 1024,
  sourceKind: "monitor",
  sourceLabel: "显示器 1",
  audioMode: "system",
  autoFocused: false,
};

export const TEST_SOURCES: RecordSourcesResult = {
  ok: true,
  monitors: [
    {
      id: "monitor-0",
      name: "显示器 1",
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      scaleFactor: 1,
      primary: true,
    },
    {
      id: "monitor-1",
      name: "DELL U2720Q",
      x: 1920,
      y: 0,
      width: 2560,
      height: 1440,
      scaleFactor: 1.25,
      primary: false,
    },
  ],
  windows: [
    {
      id: "101",
      title: "项目文档 - Visual Studio Code",
      app: "Visual Studio Code",
      kind: "window",
      width: 1600,
      height: 1000,
    },
    {
      id: "202",
      title: "设计评审 - Google Chrome",
      app: "Google Chrome",
      kind: "browser",
      width: 1440,
      height: 900,
    },
  ],
  microphones: [
    { id: "mic-default", name: "麦克风阵列 (Realtek)", isDefault: true },
    { id: "mic-usb", name: "USB Condenser Mic", isDefault: false },
  ],
  outputs: [{ id: "speaker-default", name: "扬声器 (Realtek)", isDefault: true }],
  defaultOutput: { id: "speaker-default", name: "扬声器 (Realtek)", isDefault: true },
};

export const IDLE_STATE: RecordRuntimeState = {
  status: "idle",
  elapsedMs: 0,
  sourceLabel: "",
};

export interface FakeRecordHarness {
  api: RecordApi;
  emitState(state: RecordRuntimeState): void;
  emitSession(session: RecordSession): void;
  emitRegion(info: RegionSelectionInfo): void;
}

export function createFakeRecordApi(overrides: Partial<RecordApi> = {}): FakeRecordHarness {
  const stateListeners = new Set<(state: RecordRuntimeState) => void>();
  const sessionListeners = new Set<(session: RecordSession) => void>();
  const regionListeners = new Set<(info: RegionSelectionInfo) => void>();

  const api: RecordApi = {
    label: "record-bar",
    status: vi.fn(async () => ({
      ok: true,
      ffmpegAvailable: true,
      ffmpegPath: "C:\\tools\\ffmpeg\\bin\\ffmpeg.exe",
      ffmpegVersion: "6.1.1",
      outputDir: "C:\\Users\\test\\Videos\\Lexora",
      state: null,
    })),
    installFfmpeg: vi.fn(async () => ({
      ok: true,
      path: "C:\\Users\\test\\AppData\\Roaming\\Lexora\\tools\\ffmpeg\\bin\\ffmpeg.exe",
      version: "9.0.1",
    })),
    sources: vi.fn(async () => ({ ...TEST_SOURCES })),
    state: vi.fn(async () => ({ ok: true, state: { ...IDLE_STATE } })),
    start: vi.fn(async () => ({ ok: true, sessionId: "session-new" })),
    stop: vi.fn(async () => ({ ok: true, session: null })),
    beginRegionSelect: vi.fn(async () => ({ ok: true })),
    chooseDir: vi.fn(async () => ({ ok: true, path: "D:\\Recordings" })),
    openFolder: vi.fn(async () => ({ ok: true })),
    lastSession: vi.fn(async () => ({ ok: true, session: { ...TEST_SESSION } })),
    previewClose: vi.fn(async () => ({ ok: true })),
    deleteSession: vi.fn(async () => ({ ok: true })),
    openStart: vi.fn(async () => ({ ok: true })),
    regionContext: vi.fn(async () => ({
      ok: true,
      originX: 1920,
      originY: 0,
      width: 2560,
      height: 1440,
      scaleFactor: 2,
    })),
    regionResult: vi.fn(async () => ({ ok: true })),
    regionHover: vi.fn(async () => ({ ok: true, rect: null })),
    regionCancel: vi.fn(async () => ({ ok: true })),
    onState: (callback) => {
      stateListeners.add(callback);
      return () => {
        stateListeners.delete(callback);
      };
    },
    onSessionReady: (callback) => {
      sessionListeners.add(callback);
      return () => {
        sessionListeners.delete(callback);
      };
    },
    onRegionSelected: (callback) => {
      regionListeners.add(callback);
      return () => {
        regionListeners.delete(callback);
      };
    },
    ...overrides,
  };

  return {
    api,
    emitState(state) {
      for (const listener of Array.from(stateListeners)) listener(state);
    },
    emitSession(session) {
      for (const listener of Array.from(sessionListeners)) listener(session);
    },
    emitRegion(info) {
      for (const listener of Array.from(regionListeners)) listener(info);
    },
  };
}

export interface FakeRecordStartHarness {
  api: RecordStartApi;
  /** Backing fake settings store — inspect `callsOf("get_state" | "update_settings")`. */
  settings: FakeSettingsApi;
  record: FakeRecordHarness;
  emitOpen(): void;
  emitRegion(info: RegionSelectionInfo): void;
}

/** Fake for the `record-start` start panel. Settings reads/writes go through
 * the standard fake settings API so `callsOf("update_settings")` exposes the
 * exact patch; `record_start` / `record_sources` / `record_status` come from the
 * shared recording fake. */
export function createFakeRecordStartApi(
  options: {
    record?: Partial<RecordSettings>;
    sources?: Partial<RecordSourcesResult>;
  } = {}
): FakeRecordStartHarness {
  const record = createFakeRecordApi();
  const settings = createFakeSettingsApi(
    options.record ? { state: { settings: { record: options.record } } } : {}
  );
  if (options.sources) {
    const merged = { ...TEST_SOURCES, ...options.sources };
    vi.mocked(record.api.sources).mockResolvedValue(merged);
  }

  const openListeners = new Set<() => void>();
  const regionListeners = new Set<(info: RegionSelectionInfo) => void>();

  const api: RecordStartApi = {
    label: "record-start",
    getState: () => settings.getState(),
    updateSettings: (patch) => settings.updateSettings(patch),
    status: record.api.status,
    sources: record.api.sources,
    start: record.api.start,
    close: vi.fn(async () => ({ ok: true })),
    setHeight: vi.fn(async () => ({ ok: true })),
    setHitRegions: vi.fn(async () => ({ ok: true })),
    beginRegionSelect: record.api.beginRegionSelect,
    onOpen: (callback) => {
      openListeners.add(callback);
      return () => {
        openListeners.delete(callback);
      };
    },
    onRegionSelected: (callback) => {
      regionListeners.add(callback);
      return () => {
        regionListeners.delete(callback);
      };
    },
  };

  return {
    api,
    settings,
    record,
    emitOpen() {
      for (const listener of Array.from(openListeners)) listener();
    },
    emitRegion(info) {
      for (const listener of Array.from(regionListeners)) listener(info);
    },
  };
}

/** Let pending microtasks (fake Tauri/fake API promises) settle. */
export async function flushMicrotasks(times = 8): Promise<void> {
  for (let index = 0; index < times; index += 1) await Promise.resolve();
}
