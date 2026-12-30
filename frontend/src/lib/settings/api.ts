/* Typed settings IPC bridge.
 *
 * The only settings module that touches the Tauri global (through the shared
 * `@/lib/tauri` safe wrappers). Command names, argument shapes and event names
 * are copied from `web/shared/tauri-api.js` `settingsAPI` and docs/contracts.md
 * §5.1 / §5.3; changing any of them is a protocol change.
 *
 * Every command resolves to an envelope object (`{ok, ...}`) and never rejects,
 * mirroring the legacy safeInvoke contract. Events are subscribed only for the
 * `settings` window label (§4.3: never the default Any target).
 */
import { invokeSafe, subscribeWindowEvent } from "@/lib/tauri";

import type {
  ApiResult,
  DirKind,
  DownloadProgress,
  GetStateResult,
  HotkeyResult,
  ModelLimits,
  OnlineModelList,
  SaveResult,
  SettingsPatch,
  StatePayload,
  ToastPayload,
  Unsubscribe,
  UpdateCheckResult,
  UpdateProgress,
} from "./types";

export type {
  ApiResult,
  DirKind,
  DownloadProgress,
  GetStateResult,
  HotkeyResult,
  OnlineModelList,
  SaveResult,
  SettingsPatch,
  StatePayload,
  ToastPayload,
  Unsubscribe,
  UpdateCheckResult,
  UpdateProgress,
};

/** Event target used by every subscription in this window. */
export const SETTINGS_WINDOW_LABEL = "settings";

export interface SettingsApi {
  /** True with a real Tauri bridge; false in a plain browser preview. */
  readonly live: boolean;
  getState(): Promise<GetStateResult>;
  updateSettings(patch: SettingsPatch): Promise<SaveResult>;
  resetSettings(): Promise<GetStateResult>;
  testOnline(input: {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutMs?: number;
  }): Promise<ApiResult>;
  listOnlineModels(input: { baseUrl: string; apiKey: string }): Promise<OnlineModelList>;
  downloadEngine(): Promise<ApiResult>;
  downloadModel(id: string): Promise<ApiResult>;
  cancelDownload(id?: string): Promise<ApiResult>;
  importModel(): Promise<ApiResult>;
  removeModel(file: string): Promise<ApiResult>;
  startLocal(): Promise<ApiResult>;
  restartLocal(): Promise<ApiResult>;
  stopLocal(): Promise<ApiResult>;
  openDir(which: DirKind): Promise<ApiResult>;
  openExternal(url: string): Promise<ApiResult>;
  setStartAtLogin(enabled: boolean): Promise<ApiResult>;
  setPickerHotkey(shortcut: string): Promise<HotkeyResult>;
  setCaptureHotkey(shortcut: string): Promise<HotkeyResult>;
  setQuickHotkey(shortcut: string): Promise<HotkeyResult>;
  setChatHotkey(shortcut: string): Promise<HotkeyResult>;
  setNotesHotkey(shortcut: string): Promise<HotkeyResult>;
  setRecordHotkey(shortcut: string): Promise<HotkeyResult>;
  clearQuickHistory(): Promise<ApiResult>;
  checkUpdate(): Promise<UpdateCheckResult>;
  installUpdate(): Promise<ApiResult>;
  notifyUpdateAvailable(version: string): Promise<ApiResult>;
  quit(): Promise<ApiResult>;
  onState(cb: (state: StatePayload) => void): Unsubscribe;
  onDownloadProgress(cb: (progress: DownloadProgress) => void): Unsubscribe;
  onUpdateProgress(cb: (progress: UpdateProgress) => void): Unsubscribe;
  onUpdateAvailable(cb: (info: UpdateCheckResult) => void): Unsubscribe;
  onToast(cb: (payload: ToastPayload) => void): Unsubscribe;
}

/** `update_settings` / `get_state` / `reset_settings` may answer with either
 * `{state}` or the state payload itself (legacy `stateResult`). */
export function normalizeStateResult<T extends { ok?: boolean; error?: string }>(
  result: T
): { ok: boolean; state?: StatePayload; error?: string } {
  if (!result || result.ok === false) {
    return { ok: false, error: (result && result.error) || "操作失败" };
  }
  const candidate = result as unknown as { state?: StatePayload; settings?: unknown; app?: unknown };
  let payload: StatePayload | undefined;
  if (candidate.state && candidate.state.settings) payload = candidate.state;
  else if (candidate.settings && candidate.app) payload = candidate as unknown as StatePayload;
  if (!payload) return { ok: false, error: "应用状态格式无效" };
  return { ok: true, state: payload };
}

function liveBridge(): boolean {
  return typeof window !== "undefined" && !!window.__TAURI__?.core;
}

async function stateCall(command: string, args: Record<string, unknown> = {}) {
  const raw = await invokeSafe<Record<string, unknown>>(command, args);
  return normalizeStateResult(raw as unknown as { ok?: boolean; error?: string });
}

/** Test-visible default bridge. `live` is evaluated per access in the UI via
 * the getter below so a bridge installed after module load (tests, preview) is
 * still observed. */
const api: SettingsApi = {
  get live() {
    return liveBridge();
  },

  getState: () => stateCall("get_state"),

  updateSettings: (patch) => stateCall("update_settings", { patch: patch || {} }),

  resetSettings: () => stateCall("reset_settings", {}),

  async testOnline(input) {
    const result = (await invokeSafe("test_online", {
      baseUrl: String(input?.baseUrl ?? ""),
      apiKey: String(input?.apiKey ?? ""),
      model: String(input?.model ?? ""),
      timeoutMs: Number(input?.timeoutMs) || 60000,
    })) as Record<string, unknown>;
    if (result.ok === false && !result.error) result.error = "测试连接失败";
    return result as ApiResult;
  },

  async listOnlineModels(input) {
    const result = (await invokeSafe("list_online_models", {
      baseUrl: String(input?.baseUrl ?? ""),
      apiKey: String(input?.apiKey ?? ""),
    })) as Record<string, unknown>;
    return {
      ok: result.ok !== false,
      models: Array.isArray(result.models) ? (result.models as string[]) : [],
      limits:
        result.limits && typeof result.limits === "object"
          ? (result.limits as Record<string, ModelLimits>)
          : {},
      error: typeof result.error === "string" ? result.error : "",
      hint: typeof result.hint === "string" ? result.hint : "",
    };
  },

  downloadEngine: () => invokeSafe("download_engine", {}) as Promise<ApiResult>,

  downloadModel: (id) =>
    invokeSafe("download_model", { id: String(id ?? "") }) as Promise<ApiResult>,

  cancelDownload: (id) =>
    invokeSafe("cancel_download", { id: String(id ?? "") }) as Promise<ApiResult>,

  importModel: () => invokeSafe("import_model", {}) as Promise<ApiResult>,

  removeModel: (file) =>
    invokeSafe("remove_model", { file: String(file ?? "") }) as Promise<ApiResult>,

  startLocal: () => invokeSafe("start_local", {}) as Promise<ApiResult>,
  restartLocal: () => invokeSafe("restart_local", {}) as Promise<ApiResult>,
  stopLocal: () => invokeSafe("stop_local", {}) as Promise<ApiResult>,

  openDir: (which) =>
    invokeSafe("open_dir", { which: String(which ?? "data") }) as Promise<ApiResult>,

  openExternal: (url) =>
    invokeSafe("open_external", { url: String(url ?? "") }) as Promise<ApiResult>,

  setStartAtLogin: (enabled) =>
    invokeSafe("set_start_at_login", { enabled: !!enabled }) as Promise<ApiResult>,

  setPickerHotkey: (shortcut) =>
    invokeSafe("picker_set_hotkey", {
      shortcut: String(shortcut ?? ""),
    }) as Promise<HotkeyResult>,

  setCaptureHotkey: (shortcut) =>
    invokeSafe("capture_set_hotkey", {
      shortcut: String(shortcut ?? ""),
    }) as Promise<HotkeyResult>,

  setQuickHotkey: (shortcut) =>
    invokeSafe("quick_set_hotkey", {
      shortcut: String(shortcut ?? ""),
    }) as Promise<HotkeyResult>,

  setChatHotkey: (shortcut) =>
    invokeSafe("chat_set_hotkey", {
      shortcut: String(shortcut ?? ""),
    }) as Promise<HotkeyResult>,

  setNotesHotkey: (shortcut) =>
    invokeSafe("notes_set_hotkey", {
      shortcut: String(shortcut ?? ""),
    }) as Promise<HotkeyResult>,

  setRecordHotkey: (shortcut) =>
    invokeSafe("record_set_hotkey", {
      shortcut: String(shortcut ?? ""),
    }) as Promise<HotkeyResult>,

  clearQuickHistory: () =>
    invokeSafe("quick_history_clear", {}) as Promise<ApiResult>,

  checkUpdate: () => invokeSafe("check_update", {}) as Promise<UpdateCheckResult>,

  installUpdate: () => invokeSafe("install_update", {}) as Promise<ApiResult>,

  notifyUpdateAvailable: (version) =>
    invokeSafe("notify_update_available", {
      version: String(version ?? ""),
    }) as Promise<ApiResult>,

  quit: () => invokeSafe("quit_app", {}) as Promise<ApiResult>,

  onState: (cb) =>
    subscribeWindowEvent<StatePayload>("state-changed", SETTINGS_WINDOW_LABEL, (payload) => {
      if (payload && typeof payload === "object") cb(payload);
    }),

  onDownloadProgress: (cb) =>
    subscribeWindowEvent<DownloadProgress>(
      "download-progress",
      SETTINGS_WINDOW_LABEL,
      (payload) => {
        if (payload && typeof payload === "object") cb(payload);
      }
    ),

  onUpdateProgress: (cb) =>
    subscribeWindowEvent<UpdateProgress>(
      "update-progress",
      SETTINGS_WINDOW_LABEL,
      (payload) => {
        if (payload && typeof payload === "object") cb(payload);
      }
    ),

  onUpdateAvailable: (cb) =>
    subscribeWindowEvent<UpdateCheckResult>(
      "update-available",
      SETTINGS_WINDOW_LABEL,
      (payload) => {
        if (payload && typeof payload === "object") cb(payload);
      }
    ),

  onToast: (cb) =>
    subscribeWindowEvent<ToastPayload>("toast", SETTINGS_WINDOW_LABEL, (payload) => {
      if (payload && typeof payload === "object" && payload.message) cb(payload);
    }),
};

export const settingsApi: SettingsApi = api;
export default settingsApi;
