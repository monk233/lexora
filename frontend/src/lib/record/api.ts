/* Typed recording IPC bridge shared by the settings panel and the three
 * recording windows.
 *
 * Every command goes through `invokeSafe` (resolves to `{ok:false,error}` when
 * the Tauri bridge is missing or the call rejects). Events are scoped to the
 * current webview label via `subscribeWindowEvent`; a window only ever hears
 * events addressed to itself, never the global Any target.
 */
import { invokeSafe, subscribeWindowEvent } from "@/lib/tauri";
import { normalizeStateResult } from "@/lib/settings/api";
import type {
  GetStateResult,
  SaveResult,
  SettingsPatch,
  Unsubscribe,
} from "@/lib/settings/types";

import {
  normalizeRegionSelected,
  normalizeRecordSession,
  normalizeRecordSources,
  normalizeRecordStatus,
  parseRuntimeState,
  type RecordActionResult,
  type RecordFfmpegInstallResult,
  type RecordChooseDirResult,
  type RecordLastSessionResult,
  type RecordRegionContextResult,
  type RecordRegionHoverResult,
  type RecordRegionRect,
  type RecordRuntimeState,
  type RecordSession,
  type RecordSourcesResult,
  type RecordStartInput,
  type RecordStartResult,
  type RecordStateResult,
  type RecordStatusResult,
  type RecordStopResult,
  type RegionSelectionInfo,
} from "./types";

export type RecordEventTarget = "settings" | "record-bar" | "record-preview" | "record-select";

export interface RecordApi {
  /** Webview label this bridge is bound to (used for event subscriptions). */
  readonly label: RecordEventTarget;
  status(): Promise<RecordStatusResult>;
  installFfmpeg(): Promise<RecordFfmpegInstallResult>;
  sources(): Promise<RecordSourcesResult>;
  state(): Promise<RecordStateResult>;
  start(input: RecordStartInput): Promise<RecordStartResult>;
  stop(): Promise<RecordStopResult>;
  beginRegionSelect(): Promise<RecordActionResult>;
  chooseDir(current?: string): Promise<RecordChooseDirResult>;
  openFolder(path: string): Promise<RecordActionResult>;
  lastSession(): Promise<RecordLastSessionResult>;
  deleteSession(): Promise<RecordActionResult>;
  previewClose(): Promise<RecordActionResult>;
  openStart(): Promise<RecordActionResult>;
  regionContext(): Promise<RecordRegionContextResult>;
  regionHover(x: number, y: number): Promise<RecordRegionHoverResult>;
  regionResult(rect: RecordRegionRect): Promise<RecordActionResult>;
  regionCancel(): Promise<RecordActionResult>;
  onState(callback: (state: RecordRuntimeState) => void): Unsubscribe;
  onSessionReady(callback: (session: RecordSession) => void): Unsubscribe;
  onRegionSelected(callback: (info: RegionSelectionInfo) => void): Unsubscribe;
}

/** Bridge for the pre-recording start panel (`record-start` window). It owns
 * the settings read/write pair as well as the recording commands and the
 * `record-start-open` / `record-region-selected` events addressed to its label. */
export interface RecordStartApi {
  readonly label: "record-start";
  getState(): Promise<GetStateResult>;
  updateSettings(patch: SettingsPatch): Promise<SaveResult>;
  sources(): Promise<RecordSourcesResult>;
  status(): Promise<RecordStatusResult>;
  start(input: RecordStartInput): Promise<RecordStartResult>;
  close(): Promise<RecordActionResult>;
  /** Animate the floating start window to its content-fitted size (center/bottom anchored). */
  setHeight(height: number, width?: number, animate?: boolean): Promise<RecordActionResult>;
  setHitRegions(regions: Array<{ x: number; y: number; width: number; height: number }>): Promise<RecordActionResult>;
  beginRegionSelect(): Promise<RecordActionResult>;
  onOpen(callback: () => void): Unsubscribe;
  onRegionSelected(callback: (info: RegionSelectionInfo) => void): Unsubscribe;
}

type Raw = Record<string, unknown>;

function raw(value: unknown): Raw {
  return value && typeof value === "object" ? (value as Raw) : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalNumber(value: unknown): number | undefined {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

/** Shared `{ok,error,hint}` projection for plain command envelopes. */
function actionResult(value: unknown): RecordActionResult {
  const source = raw(value);
  const result: RecordActionResult = { ok: source.ok !== false };
  const error = text(source.error);
  if (error) result.error = error;
  const hint = text(source.hint);
  if (hint) result.hint = hint;
  return result;
}

export function createRecordApi(label: RecordEventTarget): RecordApi {
  return {
    label,

    async status(): Promise<RecordStatusResult> {
      return normalizeRecordStatus(await invokeSafe("record_status", {}));
    },

    async installFfmpeg(): Promise<RecordFfmpegInstallResult> {
      const source = raw(await invokeSafe("record_install_ffmpeg", {}));
      const result: RecordFfmpegInstallResult = actionResult(source);
      const installedPath = text(source.path);
      if (installedPath) result.path = installedPath;
      const version = text(source.version);
      if (version) result.version = version;
      return result;
    },

    async sources(): Promise<RecordSourcesResult> {
      return normalizeRecordSources(await invokeSafe("record_sources", {}));
    },

    async state(): Promise<RecordStateResult> {
      const source = raw(await invokeSafe("record_state", {}));
      const result: RecordStateResult = { ok: source.ok !== false };
      const state = parseRuntimeState(source);
      if (state) result.state = state;
      else if (result.ok) result.state = null;
      const error = text(source.error);
      if (error) result.error = error;
      const hint = text(source.hint);
      if (hint) result.hint = hint;
      return result;
    },

    async start(input: RecordStartInput): Promise<RecordStartResult> {
      const source = raw(
        await invokeSafe("record_start", {
          sourceKind: input.sourceKind,
          sourceId: String(input.sourceId ?? ""),
          sourceLabel: String(input.sourceLabel ?? ""),
        })
      );
      const result: RecordStartResult = actionResult(source);
      const sessionId = text(source.sessionId);
      if (sessionId) result.sessionId = sessionId;
      return result;
    },

    async stop(): Promise<RecordStopResult> {
      const source = raw(await invokeSafe("record_stop", {}));
      return {
        ...actionResult(source),
        session: normalizeRecordSession(source.session ?? null),
      };
    },

    async beginRegionSelect(): Promise<RecordActionResult> {
      return actionResult(await invokeSafe("record_begin_region_select", {}));
    },

    async chooseDir(current = ""): Promise<RecordChooseDirResult> {
      const source = raw(
        await invokeSafe("record_choose_dir", { current: String(current ?? "") })
      );
      const result: RecordChooseDirResult = actionResult(source);
      const path = text(source.path) || text(source.dir) || text(source.outputDir);
      if (path) result.path = path;
      if (source.canceled === true) result.canceled = true;
      return result;
    },

    async openFolder(path: string): Promise<RecordActionResult> {
      return actionResult(
        await invokeSafe("record_open_folder", { path: String(path ?? "") })
      );
    },

    async lastSession(): Promise<RecordLastSessionResult> {
      const source = raw(await invokeSafe("record_last_session", {}));
      return {
        ...actionResult(source),
        session: normalizeRecordSession(source.session ?? source),
      };
    },

    async previewClose(): Promise<RecordActionResult> {
      return actionResult(await invokeSafe("record_preview_close", {}));
    },

    async deleteSession(): Promise<RecordActionResult> {
      return actionResult(await invokeSafe("record_delete_session", {}));
    },

    async openStart(): Promise<RecordActionResult> {
      return actionResult(await invokeSafe("record_open_start", {}));
    },

    async regionContext(): Promise<RecordRegionContextResult> {
      const source = raw(await invokeSafe("record_region_context", {}));
      const result: RecordRegionContextResult = actionResult(source);
      result.originX = optionalNumber(source.originX) ?? 0;
      result.originY = optionalNumber(source.originY) ?? 0;
      result.width = optionalNumber(source.width) ?? 0;
      result.height = optionalNumber(source.height) ?? 0;
      const scaleFactor = optionalNumber(source.scaleFactor);
      if (scaleFactor !== undefined && scaleFactor > 0) result.scaleFactor = scaleFactor;
      return result;
    },

    async regionResult(rect: RecordRegionRect): Promise<RecordActionResult> {
      return actionResult(
        await invokeSafe("record_region_result", {
          x: Math.round(Number(rect.x) || 0),
          y: Math.round(Number(rect.y) || 0),
          width: Math.round(Number(rect.width) || 0),
          height: Math.round(Number(rect.height) || 0),
        })
      );
    },

    async regionHover(x: number, y: number): Promise<RecordRegionHoverResult> {
      const source = raw(
        await invokeSafe("record_region_hover_at", {
          x: Math.round(Number(x) || 0),
          y: Math.round(Number(y) || 0),
        })
      );
      const result: RecordRegionHoverResult = actionResult(source);
      const rawRect =
        source.rect && typeof source.rect === "object" ? raw(source.rect) : null;
      const rx = rawRect ? optionalNumber(rawRect.x) : undefined;
      const ry = rawRect ? optionalNumber(rawRect.y) : undefined;
      const rw = rawRect ? optionalNumber(rawRect.width) : undefined;
      const rh = rawRect ? optionalNumber(rawRect.height) : undefined;
      result.rect =
        rx !== undefined && ry !== undefined && rw !== undefined && rh !== undefined
          ? { x: rx, y: ry, width: rw, height: rh }
          : null;
      return result;
    },

    async regionCancel(): Promise<RecordActionResult> {
      return actionResult(await invokeSafe("record_region_cancel", {}));
    },

    onState(callback) {
      return subscribeWindowEvent<unknown>("record-state", label, (payload) => {
        const state = parseRuntimeState(payload);
        if (state) callback(state);
      });
    },

    onSessionReady(callback) {
      return subscribeWindowEvent<unknown>("record-session-ready", label, (payload) => {
        const session = normalizeRecordSession(payload);
        if (session) callback(session);
      });
    },

    onRegionSelected(callback) {
      return subscribeWindowEvent<unknown>("record-region-selected", label, (payload) => {
        const info = normalizeRegionSelected(payload);
        if (info) callback(info);
      });
    },
  };
}

export function createRecordStartApi(): RecordStartApi {
  return {
    label: "record-start",

    async getState(): Promise<GetStateResult> {
      const result = normalizeStateResult(
        (await invokeSafe("get_state", {})) as unknown as { ok?: boolean; error?: string }
      );
      return { ok: result.ok, state: result.state, error: result.error };
    },

    async updateSettings(patch: SettingsPatch): Promise<SaveResult> {
      const result = normalizeStateResult(
        (await invokeSafe("update_settings", { patch: patch || {} })) as unknown as {
          ok?: boolean;
          error?: string;
        }
      );
      return { ok: result.ok, state: result.state, error: result.error };
    },

    async sources(): Promise<RecordSourcesResult> {
      return normalizeRecordSources(await invokeSafe("record_sources", {}));
    },

    async status(): Promise<RecordStatusResult> {
      return normalizeRecordStatus(await invokeSafe("record_status", {}));
    },

    async start(input: RecordStartInput): Promise<RecordStartResult> {
      const source = raw(
        await invokeSafe("record_start", {
          sourceKind: input.sourceKind,
          sourceId: String(input.sourceId ?? ""),
          sourceLabel: String(input.sourceLabel ?? ""),
        })
      );
      const result: RecordStartResult = actionResult(source);
      const sessionId = text(source.sessionId);
      if (sessionId) result.sessionId = sessionId;
      return result;
    },

    async close(): Promise<RecordActionResult> {
      return actionResult(await invokeSafe("record_start_close", {}));
    },

    async setHeight(height: number, width?: number, animate?: boolean): Promise<RecordActionResult> {
      const args: Record<string, unknown> = {
        height: Math.round(Number(height) || 0),
      };
      const numericWidth = Number(width);
      if (Number.isFinite(numericWidth) && numericWidth > 0) {
        args.width = Math.round(numericWidth);
      }
      if (typeof animate === "boolean") args.animate = animate;
      return actionResult(await invokeSafe("record_start_set_height", args));
    },

    async setHitRegions(
      regions: Array<{ x: number; y: number; width: number; height: number }>
    ): Promise<RecordActionResult> {
      return actionResult(await invokeSafe("record_start_set_hit_regions", { regions }));
    },

    async beginRegionSelect(): Promise<RecordActionResult> {
      return actionResult(await invokeSafe("record_begin_region_select", {}));
    },

    onOpen(callback) {
      return subscribeWindowEvent<unknown>("record-start-open", "record-start", () => {
        callback();
      });
    },

    onRegionSelected(callback) {
      return subscribeWindowEvent<unknown>(
        "record-region-selected",
        "record-start",
        (payload) => {
          const info = normalizeRegionSelected(payload);
          if (info) callback(info);
        }
      );
    },
  };
}
