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
  | "gemini"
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
}

export const PRESETS: ProviderPreset[] = [
  // DeepSeek's current OpenAI-compatible base_url is the root domain; the
  // transport still normalizes a bare host to `/v1` for compatibility.
  { id: "deepseek", baseUrl: "https://api.deepseek.com", modelsBaseUrl: "", needsKey: true },
  { id: "openai", baseUrl: "https://api.openai.com/v1", modelsBaseUrl: "", needsKey: true },
  { id: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", modelsBaseUrl: "", needsKey: true },
  { id: "moonshot", baseUrl: "https://api.moonshot.cn/v1", modelsBaseUrl: "", needsKey: true },
  { id: "zhipu", baseUrl: "https://open.bigmodel.cn/api/paas/v4", modelsBaseUrl: "", needsKey: true },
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
 * and clears the key / model / fetched list. A model name is never pre-filled.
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
        apiKey: "",
        model: "",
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
