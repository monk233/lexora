/* Settings window state and API types.
 *
 * Field names mirror the camelCase serialization of `src-tauri/src/settings.rs`
 * (schema 11) and the `StatePayload` / command / event contract
 * (docs/contracts.md §5.1-§5.4). These types are the shared vocabulary for the
 * IPC wrapper (`api.ts`), the draft store (`hooks/useSettingsForm.tsx`) and
 * every settings panel.
 */

import type { NoteStyle } from "@/lib/notes/api";

export type Locale = "zh" | "en";

export type SaveStatusKind = "idle" | "saving" | "saved" | "error";

export interface SaveStatus {
  kind: SaveStatusKind;
  /** Non-empty means "show this server text instead of the localized label". */
  message: string;
}

/** Settings fragment sent to `update_settings` (`{ patch }`). */
export type SettingsPatch = Record<string, unknown>;

/** Deferred inline copy: resolved with `t()` only when rendered, so a language
 * switch never replays a stale translation (legacy `inlineMessage`). `text`
 * keeps raw backend wording verbatim. */
export interface InlineMessage {
  key?: string;
  params?: Record<string, string | number>;
  text?: string;
  hint?: string;
}

export type ToastTone = "success" | "error" | "info";

export type CustomSkillKind = "text" | "image";

export interface CustomSkill {
  id: string;
  label: string;
  icon: string;
  kind: CustomSkillKind;
  prompt: string;
}

export interface PromptSettings {
  wordLookup: string;
  translate: string;
  summarize: string;
  explain: string;
  polish: string;
}

export interface CapturePrompts {
  translate: string;
  wordLookup: string;
  explain: string;
}

export interface PickerSettings {
  enabled: boolean;
  skills: string[];
  compact: boolean;
  defaultTargetLang: string;
  blacklist: string[];
  maxChars: number;
  searchEngine: string;
  panelPinned: boolean;
  panelMode: "auto" | "scroll";
  clipboardFallback: boolean;
  hotkey: string;
  hotkeyEnabled: boolean;
  uiaOnlyApps: string[];
  captureSkills: string[];
  capturePrompts: CapturePrompts;
  prompts: PromptSettings;
  customSkills: CustomSkill[];
}

export interface OnlineSettings {
  preset: string;
  baseUrl: string;
  modelsBaseUrl: string;
  /** Write-only input; public settings never contain the saved key. */
  apiKey?: string;
  apiKeySet?: boolean;
  model: string;
  models: string[];
  modelLimits?: Record<string, ModelLimits>;
  timeoutMs: number;
  temperature: number;
  maxTokens: number;
}

export interface ModelLimits {
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface LocalSettings {
  selectedModel: string;
  device: "cpu" | "gpu";
  lowResource: boolean;
  idleTimeoutMinutes: number;
  contextSize: number;
  threads: number;
  gpuLayers: number;
  autoStart: boolean;
  keepRunning: boolean;
}

export type AppLanguageSetting = "system" | "zh" | "en";
export type ThemeSetting = "system" | "light" | "dark";
export type UpdateChannelSetting = "stable" | "preview";

export interface AppSettings {
  closeToTray: boolean;
  startAtLogin: boolean;
  animations: boolean;
  theme: string;
  language: AppLanguageSetting;
  updateChannel: UpdateChannelSetting;
}

export interface QuickSettings {
  enabled: boolean;
  hotkey: string;
  hotkeyEnabled: boolean;
  targetLang: string;
  sourceLang: string;
  prompt: string;
  wordLookupPrompt: string;
  pinned: boolean;
}

export interface ChatSettings {
  enabled: boolean;
  hotkey: string;
  hotkeyEnabled: boolean;
  systemPrompt: string;
  pinned: boolean;
  instructions: ChatInstruction[];
}

export interface NotesSettings {
  hotkey: string;
  hotkeyEnabled: boolean;
  aiSkills: NotesAiSkill[];
  defaultStyle?: NoteStyle;
  selectionToolbar?: string[];
  slashCommands?: string[];
  orderedListStyle?: string;
  unorderedListStyle?: string;
}

export interface NotesAiSkill {
  id: string;
  name: string;
  prompt: string;
  builtin: boolean;
  enabled: boolean;
  mode: "selection" | "cursor";
}

export interface ChatInstruction {
  id: string;
  /** Custom command name; built-in presets keep this empty and use i18n. */
  name: string;
  /** Optional prompt override; empty uses the built-in localized prompt. */
  prompt: string;
  builtin: boolean;
  enabled: boolean;
}

/** Screen-recording preferences (schema 24 `record`). Every field is
 * camelCase and mirrors the Rust `Settings.record` struct. */
export interface RecordSettings {
  hotkey: string;
  hotkeyEnabled: boolean;
  sourceKind: "monitor" | "window" | "region";
  sourceId: string;
  sourceLabel: string;
  fps: 24 | 30 | 60;
  resolution: "source" | "1080p" | "720p" | "480p";
  quality: "high" | "balanced" | "compact";
  audioMode: "system" | "microphone" | "mute";
  /** Capture the default/selected microphone (schema 25; independent of system audio). */
  microphoneEnabled: boolean;
  /** Capture system playback loopback (schema 25; independent of the microphone). */
  systemAudioEnabled: boolean;
  microphoneId: string;
  showCursor: boolean;
  showRecordingFrame: boolean;
  showStatusCapsule: boolean;
  clickEffects: boolean;
  autoFocus: boolean;
  focusStrength: "subtle" | "standard" | "strong";
  countdownSecs: number;
  outputDir: string;
  ffmpegPath: string;
}

export interface Settings {
  version: number;
  picker: PickerSettings;
  provider: {
    mode: "online" | "local";
    online: OnlineSettings;
    onlineProfiles?: Record<string, OnlineSettings>;
    local: LocalSettings;
  };
  app: AppSettings;
  capture: { regionShortcut: string; hotkeyEnabled: boolean };
  quick: QuickSettings;
  chat: ChatSettings;
  tools?: ToolsSettings;
  record?: RecordSettings;
  notes?: NotesSettings;
}

export interface ToolsSettings {
  webProvider?: string;
  ttsProvider?: string;
  deepseek: {
    apiKey?: string;
    apiKeySet?: boolean;
    web: { enabled: boolean; count: number; fetchPages: boolean };
    tts: { enabled: boolean; voiceId: "stella" | "tide" | string };
  };
  tavily?: { apiKey?: string; apiKeySet?: boolean };
  searxng?: { instanceUrl?: string };
  google?: { tts?: { enabled?: boolean; voiceId?: string } };
  voicerss?: {
    apiKey?: string;
    apiKeySet?: boolean;
    tts?: { enabled?: boolean; voiceId?: string };
  };
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  packaged: boolean;
  portable: boolean;
  dataDir: string;
  modelsDir: string;
  logsDir: string;
  repoUrl: string;
  license: string;
  locale: Locale;
  languageSetting: string;
}

export type LocalEngineState = "stopped" | "starting" | "ready" | "error" | "running" | string;

export interface EngineStatus {
  mode: string;
  ready: boolean;
  hint: string;
  providerLabel: string;
  onlineConfigured: boolean;
  localState: LocalEngineState;
  localModelFile: string;
  localModelName: string;
  localError: string;
  engineAvailable: boolean;
  engineOutdated: boolean;
}

export interface ModelInfo {
  file: string;
  name: string;
  path: string;
  sizeBytes: number;
  modifiedAt: number;
  catalogId?: string;
}

export interface CatalogEntry {
  id: string;
  name: string;
  description: string;
  filename: string;
  sizeBytes: number;
  license: string;
  languages: string;
  recommended: boolean;
  installed: boolean;
  vision: boolean;
}

export interface DownloadProgress {
  kind: "engine" | "model";
  id: string;
  filename: string;
  received: number;
  total: number;
  percent: number;
  status: "downloading" | "verifying" | "failed" | "cancelled";
  error: string;
}

export interface UpdateProgress {
  status: "downloading" | "ready";
  received: number;
  total: number;
  percent: number;
}

export interface HardwareRecommendation {
  totalMemoryBytes: number;
  cpuThreads: number;
  gpuVramBytes: number;
  gpuName: string;
  recommendedModelId: string;
  recommendedQuant: string;
  reason: string;
}

export interface LoginItemState {
  supported: boolean;
  enabled: boolean;
}

export interface StatePayload {
  app: AppInfo;
  settings: Settings;
  promptDefaults: Record<string, string>;
  engine: EngineStatus;
  models: ModelInfo[];
  catalog: CatalogEntry[];
  hardwareRecommendation: HardwareRecommendation;
  downloads: DownloadProgress[];
  picker: { visible: boolean; pinned: boolean };
  loginItem: LoginItemState;
}

/* ---- API envelope types (`api.ts`, `save-queue.ts`) ---------------------- */

export interface ApiResult {
  ok: boolean;
  error?: string;
  hint?: string;
  [key: string]: unknown;
}

export interface GetStateResult {
  ok: boolean;
  state?: StatePayload;
  error?: string;
}

export interface SaveResult {
  ok: boolean;
  state?: StatePayload;
  error?: string;
}

export interface HotkeyResult {
  ok: boolean;
  shortcut?: string;
  error?: string;
  hint?: string;
}

export type DirKind = "data" | "models" | "logs" | "engine";

export interface UpdateCheckResult {
  ok: boolean;
  channel?: "stable" | "preview";
  currentVersion?: string;
  latestVersion?: string;
  hasUpdate?: boolean;
  assetName?: string;
  assetUrl?: string;
  notes?: string;
  publishedAt?: string;
  sizeBytes?: number;
  error?: string;
  hint?: string;
}

export interface OnlineModelList {
  ok: boolean;
  models: string[];
  limits?: Record<string, ModelLimits>;
  error?: string;
  hint?: string;
}

export interface ToastPayload {
  type: ToastTone;
  message: string;
}

export type Unsubscribe = () => void;
