/* Provider presets and base-URL pre-flight validation.
 *
 * Base URLs were audited against each provider's official docs (2026-12).
 * Switching a preset always fills the preset URLs and clears API key, model
 * name and the fetched model list; a model is never pre-filled.
 */
import type { SettingsPatch } from "./types";

export type PresetId =
  | "deepseek"
  | "openai"
  | "moonshot"
  | "zhipu"
  | "opencode-go"
  | "ollama"
  | "lmstudio"
  | "custom";

export interface ProviderPreset {
  id: PresetId;
  baseUrl: string;
  modelsBaseUrl: string;
  needsKey: boolean;
  /** Official console page where the user creates an API key. */
  keyUrl?: string;
}

export const PRESETS: ProviderPreset[] = [
  // DeepSeek's current OpenAI-compatible base_url is the root domain; the
  // transport still normalizes a bare host to `/v1` for compatibility.
  {
    id: "deepseek",
    baseUrl: "https://api.deepseek.com",
    modelsBaseUrl: "",
    needsKey: true,
    keyUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "openai",
    baseUrl: "https://api.openai.com/v1",
    modelsBaseUrl: "",
    needsKey: true,
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "moonshot",
    baseUrl: "https://api.moonshot.cn/v1",
    modelsBaseUrl: "",
    needsKey: true,
    keyUrl: "https://platform.kimi.com/console/api-keys",
  },
  {
    id: "zhipu",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    modelsBaseUrl: "",
    needsKey: true,
    keyUrl: "https://bigmodel.cn/usercenter/proj-mgmt/apikeys",
  },
  {
    // OpenCode Go is the subscription/API-key gateway intended for external
    // clients. OpenCode Free (`-free` chat models) is intentionally not a
    // preset: it is gated to the OpenCode client itself and other clients are
    // rejected even with a key, so a generic OpenAI-compatible preset cannot
    // use it reliably or legitimately.
    id: "opencode-go",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    modelsBaseUrl: "https://opencode.ai/inference/go/v1",
    needsKey: true,
    keyUrl: "https://opencode.ai/console",
  },
  { id: "ollama", baseUrl: "http://127.0.0.1:11434/v1", modelsBaseUrl: "", needsKey: false },
  { id: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", modelsBaseUrl: "", needsKey: false },
  { id: "custom", baseUrl: "", modelsBaseUrl: "", needsKey: true },
];

const PRESET_MAP: Record<string, ProviderPreset> = Object.fromEntries(
  PRESETS.map((preset) => [preset.id, preset])
);

/** Unknown ids resolve to `undefined` so render sites fall back to `custom`. */
export function presetFor(id: string): ProviderPreset | undefined {
  return PRESET_MAP[String(id ?? "")];
}

/** Official "get API key" page for a provider, when it has one. */
export function apiKeyUrlFor(id: string | null | undefined): string | undefined {
  return presetFor(String(id ?? ""))?.keyUrl;
}

/** Legacy `LP.presetFor`: unknown values have no preset (treated as custom). */
export function resolvePresetValue(id: string | null | undefined): PresetId {
  const preset = presetFor(String(id ?? ""));
  return preset ? preset.id : "custom";
}

export function presetLabelKey(id: PresetId): string {
  return `settings.preset.${id}.label`;
}

export function presetHintKey(id: PresetId): string {
  return `settings.preset.${id}.hint`;
}

/**
 * Patch applied when the preset select changes: fills the preset's base URLs
 * and clears the model / fetched list / model metadata. Saved keys live in the
 * encrypted store per preset and are restored when switching back.
 */
export function presetPatch(id: string): SettingsPatch {
  const preset = presetFor(id);
  const known = preset && preset.id !== "custom" ? preset : undefined;
  return {
    provider: {
      online: {
        preset: known ? known.id : "custom",
        baseUrl: known ? known.baseUrl : "",
        modelsBaseUrl: known ? known.modelsBaseUrl : "",
        model: "",
        models: [],
        modelLimits: {},
      },
    },
  };
}

export type BaseUrlValidation =
  | { ok: true; url: string }
  | { ok: false; key: "settings.error.baseUrlRequired" | "settings.error.baseUrlScheme" };

/** Front-end pre-flight shared by "fetch models" and "test connection". */
export function validateBaseUrl(raw: string): BaseUrlValidation {
  const url = String(raw ?? "").trim();
  if (!url) return { ok: false, key: "settings.error.baseUrlRequired" };
  if (!/^https?:\/\//i.test(url)) return { ok: false, key: "settings.error.baseUrlScheme" };
  return { ok: true, url };
}

/** Console page for creating a tool-service key (DeepSeek, Tavily, VoiceRSS). */
export function toolApiKeyUrlFor(provider: string): string | undefined {
  switch (provider) {
    case "deepseek":
      return apiKeyUrlFor("deepseek");
    case "tavily":
      return "https://app.tavily.com/home";
    case "voicerss":
      return "https://www.voicerss.org/personel/";
    default:
      return undefined;
  }
}
