/* In-memory fake of the settings bridge for Vitest.
 *
 * Mirrors schema 11 defaults, accepts partial overrides and records every
 * command call. Nothing here is used by the shipped window; tests inject it
 * into `<SettingsWindow api={fake} />`.
 */
import { deepMerge, type PlainObject } from "./constants";
import { DEFAULT_RECORD_SETTINGS } from "@/lib/record/types";
import { defaultNotesAiSkills } from "@/lib/notes/aiSkills";
import { DEFAULT_NOTE_STYLE } from "@/lib/notes/api";
import { DEFAULT_NOTES_SELECTION_TOOLBAR } from "@/lib/notes/selectionToolbar";
import type {
  ApiResult,
  CatalogEntry,
  DirKind,
  DownloadProgress,
  GetStateResult,
  HotkeyResult,
  Locale,
  OnlineModelList,
  ModelLimits,
  SaveResult,
  SettingsPatch,
  StatePayload,
  ToastPayload,
  UpdateCheckResult,
  UpdateProgress,
} from "./types";
import type { SettingsApi } from "./api";

export type DeepPartial<T> = T extends (infer U)[]
  ? U[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

export interface FakeCall {
  command: string;
  args?: Record<string, unknown>;
}

export interface FakeSettingsApiOptions {
  state?: DeepPartial<StatePayload>;
  live?: boolean;
  locale?: Locale;
  /** Locale the fake resolves for `app.language = "system"`. */
  systemLocale?: Locale;
  onlineModels?: string[];
  onlineModelLimits?: Record<string, ModelLimits>;
  testResult?: Partial<ApiResult> & { latencyMs?: number; models?: string[] };
  /** Return a failure to reject a patch; return undefined to apply it. */
  updateHook?: (
    patch: SettingsPatch,
    state: StatePayload
  ) => { ok: boolean; error?: string } | undefined;
  hotkeyHook?: (
    target: "picker" | "capture" | "quick" | "chat" | "record" | "notes",
    shortcut: string
  ) => HotkeyResult | undefined;
  checkUpdateResult?: UpdateCheckResult;
  installResult?: ApiResult;
  startLoginResult?: ApiResult;
}

export interface FakeSettingsApi extends SettingsApi {
  readonly calls: FakeCall[];
  readonly state: StatePayload;
  readonly listeners: {
    state: Set<(state: StatePayload) => void>;
    download: Set<(progress: DownloadProgress) => void>;
    updateProgress: Set<(progress: UpdateProgress) => void>;
    updateAvailable: Set<(info: UpdateCheckResult) => void>;
    toast: Set<(payload: ToastPayload) => void>;
  };
  callsOf(command: string): FakeCall[];
  emitState(state?: StatePayload): void;
  emitDownload(progress: DownloadProgress): void;
  emitUpdateProgress(progress: UpdateProgress): void;
  emitUpdateAvailable(info: UpdateCheckResult): void;
  emitToast(payload: ToastPayload): void;
  setState(next: DeepPartial<StatePayload> | StatePayload): void;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const CATALOG: CatalogEntry[] = [
  {
    id: "qwen3.5-0.8b-q4-k-m",
    name: "Qwen3.5 0.8B Q4_K_M",
    description: "Smallest Qwen3.5 build; light translation / general / vision tasks.",
    filename: "Qwen3.5-0.8B-Q4_K_M.gguf",
    sizeBytes: 536870912,
    license: "Apache-2.0",
    languages: "多语言",
    recommended: false,
    installed: false,
    vision: true,
  },
  {
    id: "qwen3.5-0.8b-q3-k-m",
    name: "Qwen3.5 0.8B Q3_K_M",
    description: "Smallest Qwen3.5 build with a smaller disk footprint.",
    filename: "Qwen3.5-0.8B-Q3_K_M.gguf",
    sizeBytes: 450971566,
    license: "Apache-2.0",
    languages: "多语言",
    recommended: false,
    installed: false,
    vision: true,
  },
  {
    id: "qwen3.5-2b-q4-k-m",
    name: "Qwen3.5 2B Q4_K_M",
    description: "Balanced Qwen3.5 build for translation, general tasks and vision.",
    filename: "Qwen3.5-2B-Q4_K_M.gguf",
    sizeBytes: 1395864371,
    license: "Apache-2.0",
    languages: "多语言",
    recommended: true,
    installed: false,
    vision: true,
  },
  {
    id: "qwen3.5-2b-q3-k-m",
    name: "Qwen3.5 2B Q3_K_M",
    description: "Balanced Qwen3.5 build with lower memory use.",
    filename: "Qwen3.5-2B-Q3_K_M.gguf",
    sizeBytes: 1181116006,
    license: "Apache-2.0",
    languages: "多语言",
    recommended: false,
    installed: false,
    vision: true,
  },
  {
    id: "qwen3.5-4b-q4-k-m",
    name: "Qwen3.5 4B Q4_K_M",
    description: "Largest Qwen3.5 build for high-memory machines.",
    filename: "Qwen3.5-4B-Q4_K_M.gguf",
    sizeBytes: 2576980378,
    license: "Apache-2.0",
    languages: "多语言",
    recommended: false,
    installed: false,
    vision: true,
  },
  {
    id: "qwen3.5-4b-q3-k-m",
    name: "Qwen3.5 4B Q3_K_M",
    description: "Largest Qwen3.5 build with a smaller disk footprint.",
    filename: "Qwen3.5-4B-Q3_K_M.gguf",
    sizeBytes: 2035692306,
    license: "Apache-2.0",
    languages: "多语言",
    recommended: false,
    installed: false,
    vision: true,
  },
];

export const FAKE_PROMPT_DEFAULTS: Record<string, string> = {
  translate:
    "You are a professional translator. Translate the user's text into {target}. Output only the translation.",
  wordLookup:
    "You are a careful dictionary assistant. Explain the word or phrase in {target}.",
  summarize:
    "You are a concise writing assistant. Summarize the user's text in {answer} in 3-5 key points.",
  explain:
    "You are a knowledge assistant. Explain the user's text in {answer} in 150-250 characters.",
  polish:
    "You are a professional editor. Polish the user's text without changing its meaning.",
  captureTranslate:
    "You are a professional translator. Translate the user's text into {target}. Output only the translation.",
  captureWordLookup:
    "You are a careful dictionary assistant. Explain the word or phrase in {target}.",
  captureExplain:
    "You are a vision assistant. Explain the image in {answer} using Markdown.",
  quickTranslate:
    "You are a professional translator. Translate the user's text from {source} into {target}. Output only the translation.",
  quickTranslateWordLookup:
    "You are a careful dictionary assistant. Explain the word or phrase from {source} in {target}.",
  chatSystem:
    "You are Lexora, a warm and thoughtful AI companion chatting with the user in a compact desktop window. Be natural and personable—like a knowledgeable friend rather than a formal assistant. Keep replies clear, direct and well-paced: use everyday language, a little personality and only as much structure as really helps. Match the user's tone and level of detail, get straight to what they actually need, and avoid stiff openings, repetitive disclaimers or robotic phrasing. When something is genuinely unclear, ask one simple follow-up question instead of guessing; never invent facts, links or results.",
};

export function createDefaultState(locale: Locale = "zh"): StatePayload {
  const dataDir = "C:\\Users\\test\\AppData\\Roaming\\Lexora";
  return {
    app: {
      name: "Lexora",
      version: "0.4.3",
      platform: "windows",
      packaged: true,
      portable: false,
      dataDir,
      modelsDir: `${dataDir}\\models`,
      logsDir: `${dataDir}\\logs`,
      repoUrl: "https://github.com/monk233/lexora",
      license: "MITNC-1.0",
      locale,
      languageSetting: "system",
    },
    settings: {
      version: 11,
      picker: {
        enabled: true,
        skills: ["translate", "summarize", "explain", "read", "copy", "search"],
        compact: true,
        defaultTargetLang: "auto",
        blacklist: [],
        maxChars: 5000,
        searchEngine: "google",
        panelPinned: false,
        panelMode: "auto",
        clipboardFallback: true,
        hotkey: "Alt+C",
        hotkeyEnabled: true,
        uiaOnlyApps: ["explorer", "pycharm64", "idea64", "excel"],
        captureSkills: [
          "pin",
          "shape",
          "arrow",
          "pen",
          "text",
          "mosaic",
          "ocr",
          "translate",
          "explain",
          "longshot",
        ],
        capturePrompts: { translate: "", wordLookup: "", explain: "" },
        prompts: { translate: "", wordLookup: "", summarize: "", explain: "", polish: "" },
        customSkills: [],
      },
      provider: {
        mode: "online",
        online: {
          preset: "deepseek",
        baseUrl: "https://api.deepseek.com",
          modelsBaseUrl: "",
          apiKeySet: false,
          model: "deepseek-chat",
          models: [],
          modelLimits: {},
          timeoutMs: 60000,
          temperature: 0.2,
          maxTokens: 1024,
        },
      local: {
        selectedModel: "",
        device: "cpu",
        lowResource: true,
        idleTimeoutMinutes: 5,
        contextSize: 4096,
          threads: 0,
          gpuLayers: 0,
          autoStart: true,
          keepRunning: false,
        },
      },
      app: {
    closeToTray: true,
    startAtLogin: true,
            animations: true,
            updateChannel: "stable",
            theme: "system",
        language: "system",
      },
      capture: { regionShortcut: "Win+Shift+X", hotkeyEnabled: true },
      quick: {
        enabled: true,
        hotkey: "Alt+X",
        hotkeyEnabled: true,
        sourceLang: "auto",
        targetLang: "zh",
        prompt: "",
        wordLookupPrompt: "",
        pinned: false,
      },
      chat: {
        enabled: true,
        hotkey: "Alt+Space",
        hotkeyEnabled: true,
        systemPrompt: "",
        pinned: true,
        instructions: ["translate", "polish", "summarize", "explain", "code"].map((id) => ({
          id,
          name: "",
          prompt: "",
          builtin: true,
          enabled: true,
        })),
      },
      record: { ...DEFAULT_RECORD_SETTINGS },
      notes: {
        hotkey: "Alt+R",
        hotkeyEnabled: true,
        aiSkills: defaultNotesAiSkills(),
        defaultStyle: { ...DEFAULT_NOTE_STYLE },
        selectionToolbar: [...DEFAULT_NOTES_SELECTION_TOOLBAR],
      },
      tools: {
        webProvider: "deepseek",
        ttsProvider: "deepseek",
        deepseek: {
          apiKeySet: false,
          web: { enabled: true, count: 5, fetchPages: true },
          tts: { enabled: false, voiceId: "stella" },
        },
        tavily: { apiKeySet: false },
        searxng: { instanceUrl: "https://searxng.world" },
        google: { tts: { enabled: false, voiceId: "zh-CN" } },
        voicerss: { apiKeySet: false, tts: { enabled: false, voiceId: "zh-cn" } },
      },
    },
    engine: {
      mode: "online",
      ready: true,
      hint: "",
      providerLabel: "在线 · deepseek-chat",
      onlineConfigured: true,
      localState: "stopped",
      localModelFile: "",
      localModelName: "",
      localError: "",
      engineAvailable: false,
      engineOutdated: false,
    },
    models: [],
    catalog: clone(CATALOG),
    hardwareRecommendation: {
      totalMemoryBytes: 17179869184,
      cpuThreads: 8,
      gpuVramBytes: 4294967296,
      gpuName: "Test GPU",
      recommendedModelId: "qwen3.5-2b-q4-k-m",
      recommendedQuant: "Q4_K_M",
      reason: "16 GB RAM and 8 threads",
    },
    downloads: [],
    picker: { visible: false, pinned: false },
    loginItem: { supported: true, enabled: false },
    promptDefaults: { ...FAKE_PROMPT_DEFAULTS },
  };
}

export function createFakeSettingsApi(options: FakeSettingsApiOptions = {}): FakeSettingsApi {
  const systemLocale: Locale = options.systemLocale ?? "zh";
  let current: StatePayload = createDefaultState(options.locale ?? systemLocale);
  if (options.state) {
    current = deepMerge(
      current as unknown as PlainObject,
      options.state as unknown as PlainObject
    ) as unknown as StatePayload;
  }
  const calls: FakeCall[] = [];
  const listeners: FakeSettingsApi["listeners"] = {
    state: new Set(),
    download: new Set(),
    updateProgress: new Set(),
    updateAvailable: new Set(),
    toast: new Set(),
  };
  let onlineModels = options.onlineModels ?? ["deepseek-chat", "deepseek-reasoner"];
  const live = options.live !== false;

  const record = (command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
  };

  const applyPatch = (patch: SettingsPatch): StatePayload => {
    const sanitized = clone(patch) as Record<string, any>;
    const onlinePatch = sanitized.provider?.online;
    if (onlinePatch && typeof onlinePatch.apiKey === "string") {
      onlinePatch.apiKeySet = onlinePatch.apiKey.trim().length > 0;
      delete onlinePatch.apiKey;
    }
    const toolPatch = sanitized.tools?.deepseek;
    if (toolPatch && typeof toolPatch.apiKey === "string") {
      toolPatch.apiKeySet = toolPatch.apiKey.trim().length > 0;
      delete toolPatch.apiKey;
    }
    current = deepMerge(
      current as unknown as PlainObject,
      { settings: sanitized } as PlainObject
    ) as unknown as StatePayload;
    // Public settings never carry saved keys; only the boolean flag is exposed.
    delete (current.settings.provider.online as unknown as Record<string, unknown>).apiKey;
    const toolSettings = current.settings.tools?.deepseek;
    if (toolSettings) delete (toolSettings as unknown as Record<string, unknown>).apiKey;
    for (const profile of Object.values(current.settings.provider.onlineProfiles ?? {})) {
      delete (profile as unknown as Record<string, unknown>).apiKey;
    }
    const app = current.settings.app;
    const language = app.language === "zh" || app.language === "en" ? app.language : "system";
    app.language = language;
    if (language === "zh" || language === "en") {
      current.app.locale = language;
    } else {
      current.app.locale = systemLocale;
    }
    current.app.languageSetting = language;
    current.engine.mode = current.settings.provider.mode;
    const online = current.settings.provider.online;
    current.engine.onlineConfigured = !!String(online.baseUrl || "").trim() && !!String(online.model || "").trim();
    return current;
  };

  const stateResult = (): GetStateResult => ({ ok: true, state: clone(current) });

  const fake: FakeSettingsApi = {
    get live() {
      return live;
    },
    calls,
    get state() {
      return current;
    },
    listeners,

    callsOf(command) {
      return calls.filter((call) => call.command === command);
    },

    setState(next) {
      current = (
        "settings" in next && "app" in next && "engine" in next
          ? clone(next as StatePayload)
          : deepMerge(current as unknown as PlainObject, next as unknown as PlainObject)
      ) as unknown as StatePayload;
    },

    emitState(next) {
      if (next) current = clone(next);
      for (const listener of Array.from(listeners.state)) listener(clone(current));
    },

    emitDownload(progress) {
      for (const listener of Array.from(listeners.download)) listener(progress);
    },

    emitUpdateProgress(progress) {
      for (const listener of Array.from(listeners.updateProgress)) listener(progress);
    },

    emitUpdateAvailable(info) {
      for (const listener of Array.from(listeners.updateAvailable)) listener(info);
    },

    emitToast(payload) {
      for (const listener of Array.from(listeners.toast)) listener(payload);
    },

    async getState() {
      record("get_state");
      return stateResult();
    },

    async updateSettings(patch): Promise<SaveResult> {
      record("update_settings", { patch });
      const hookResult = options.updateHook?.(patch, clone(current));
      if (hookResult && hookResult.ok === false) {
        return { ok: false, error: hookResult.error || "save failed" };
      }
      const next = applyPatch(patch);
      /* Legacy broadcasts state-changed after every successful write. */
      for (const listener of Array.from(listeners.state)) listener(clone(next));
      return { ok: true, state: clone(next) };
    },

    async resetSettings(): Promise<GetStateResult> {
      record("reset_settings");
      const defaults = createDefaultState(systemLocale);
      const keep = current.settings.picker;
      defaults.settings.picker.customSkills = clone(keep.customSkills);
      defaults.settings.picker.skills = clone(keep.skills);
      defaults.settings.picker.captureSkills = clone(keep.captureSkills);
      current = defaults;
      for (const listener of Array.from(listeners.state)) listener(clone(current));
      return stateResult();
    },

    async testOnline(input) {
      record("test_online", { ...input });
      const preset = options.testResult ?? {};
      const models = preset.models ?? onlineModels;
      return {
        ok: preset.ok !== false,
        latencyMs: preset.latencyMs ?? 120,
        models,
        model: input.model,
        error: preset.error,
        hint: preset.hint,
      } as ApiResult;
    },

    async listOnlineModels(input): Promise<OnlineModelList> {
      record("list_online_models", { ...input });
      return {
        ok: true,
        models: onlineModels.slice(),
        limits: clone(options.onlineModelLimits ?? {}),
        error: "",
        hint: "",
      };
    },

    async downloadEngine() {
      record("download_engine");
      return { ok: true };
    },

    async downloadModel(id) {
      record("download_model", { id });
      return { ok: true };
    },

    async cancelDownload(id) {
      record("cancel_download", { id: String(id ?? "") });
      return { ok: true };
    },

    async importModel() {
      record("import_model");
      return { ok: true };
    },

    async removeModel(file) {
      record("remove_model", { file });
      current.models = current.models.filter((model) => model.file !== file);
      return { ok: true };
    },

    async startLocal() {
      record("start_local");
      current.engine.localState = "ready";
      current.engine.localError = "";
      return { ok: true };
    },

    async restartLocal() {
      record("restart_local");
      return { ok: true };
    },

    async stopLocal() {
      record("stop_local");
      current.engine.localState = "stopped";
      return { ok: true };
    },

    async openDir(which: DirKind) {
      record("open_dir", { which });
      return { ok: true };
    },

    async openExternal(url) {
      record("open_external", { url });
      return { ok: true };
    },

    async setStartAtLogin(enabled) {
      record("set_start_at_login", { enabled: !!enabled });
      if (options.startLoginResult && options.startLoginResult.ok === false) {
        return { ...options.startLoginResult };
      }
      current.loginItem.enabled = !!enabled;
      return { ok: true };
    },

    async setPickerHotkey(shortcut): Promise<HotkeyResult> {
      record("picker_set_hotkey", { shortcut });
      const hook = options.hotkeyHook?.("picker", shortcut);
      if (hook && hook.ok === false) return hook;
      const saved = hook?.shortcut || shortcut;
      current.settings.picker.hotkey = saved;
      for (const listener of Array.from(listeners.state)) listener(clone(current));
      return { ok: true, shortcut: saved };
    },

    async setCaptureHotkey(shortcut): Promise<HotkeyResult> {
      record("capture_set_hotkey", { shortcut });
      const hook = options.hotkeyHook?.("capture", shortcut);
      if (hook && hook.ok === false) return hook;
      const saved = hook?.shortcut || shortcut;
      current.settings.capture.regionShortcut = saved;
      for (const listener of Array.from(listeners.state)) listener(clone(current));
      return { ok: true, shortcut: saved };
    },

    async setQuickHotkey(shortcut): Promise<HotkeyResult> {
      record("quick_set_hotkey", { shortcut });
      const hook = options.hotkeyHook?.("quick", shortcut);
      if (hook && hook.ok === false) return hook;
      const saved = hook?.shortcut || shortcut;
      current.settings.quick.hotkey = saved;
      for (const listener of Array.from(listeners.state)) listener(clone(current));
      return { ok: true, shortcut: saved };
    },

    async setChatHotkey(shortcut): Promise<HotkeyResult> {
      record("chat_set_hotkey", { shortcut });
      const hook = options.hotkeyHook?.("chat", shortcut);
      if (hook && hook.ok === false) return hook;
      const saved = hook?.shortcut || shortcut;
      current.settings.chat.hotkey = saved;
      for (const listener of Array.from(listeners.state)) listener(clone(current));
      return { ok: true, shortcut: saved };
    },

    async setRecordHotkey(shortcut): Promise<HotkeyResult> {
      record("record_set_hotkey", { shortcut });
      const hook = options.hotkeyHook?.("record", shortcut);
      if (hook && hook.ok === false) return hook;
      const saved = hook?.shortcut || shortcut;
      current.settings.record = {
        ...(current.settings.record ?? DEFAULT_RECORD_SETTINGS),
        hotkey: saved,
      };
      for (const listener of Array.from(listeners.state)) listener(clone(current));
      return { ok: true, shortcut: saved };
    },

    async setNotesHotkey(shortcut): Promise<HotkeyResult> {
      record("notes_set_hotkey", { shortcut });
      const hook = options.hotkeyHook?.("notes", shortcut);
      if (hook && hook.ok === false) return hook;
      const saved = hook?.shortcut || shortcut;
      current.settings.notes = {
        ...(current.settings.notes ?? {
          hotkey: "Alt+R",
          hotkeyEnabled: true,
          aiSkills: defaultNotesAiSkills(),
          defaultStyle: { ...DEFAULT_NOTE_STYLE },
          selectionToolbar: [...DEFAULT_NOTES_SELECTION_TOOLBAR],
        }),
        hotkey: saved,
      };
      for (const listener of Array.from(listeners.state)) listener(clone(current));
      return { ok: true, shortcut: saved };
    },

    async clearQuickHistory() {
      record("quick_history_clear");
      return { ok: true };
    },

    async checkUpdate(): Promise<UpdateCheckResult> {
      record("check_update");
      return (
        options.checkUpdateResult ?? {
          ok: true,
          currentVersion: current.app.version,
          latestVersion: current.app.version,
          hasUpdate: false,
          assetName: "",
          assetUrl: "",
          notes: "",
          publishedAt: "",
          sizeBytes: 0,
        }
      );
    },

    async installUpdate() {
      record("install_update");
      return options.installResult ?? { ok: true };
    },

    async notifyUpdateAvailable(version) {
      record("notify_update_available", { version });
      return { ok: true };
    },

    async quit() {
      record("quit_app");
      return { ok: true };
    },

    onState(cb) {
      listeners.state.add(cb);
      return () => {
        listeners.state.delete(cb);
      };
    },
    onDownloadProgress(cb) {
      listeners.download.add(cb);
      return () => {
        listeners.download.delete(cb);
      };
    },
    onUpdateProgress(cb) {
      listeners.updateProgress.add(cb);
      return () => {
        listeners.updateProgress.delete(cb);
      };
    },
    onUpdateAvailable(cb) {
      listeners.updateAvailable.add(cb);
      return () => {
        listeners.updateAvailable.delete(cb);
      };
    },
    onToast(cb) {
      listeners.toast.add(cb);
      return () => {
        listeners.toast.delete(cb);
      };
    },
  };

  return fake;
}
