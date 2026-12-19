/* Online provider helpers (ported from web/settings.js:659-837, 4433-4515).
 *
 * Pure functions for the fetched-model cache key, option list building and
 * sentinel mapping. The UI never writes `__none__` / `__custom__` to the
 * backend: `__custom__` switches the panel to its custom-name input and
 * `__none__` maps to the empty model name.
 */
import type { SettingsPatch } from "./types";

export const MODEL_NONE = "__none__";
export const MODEL_CUSTOM = "__custom__";

/** Draft id of the custom-model input; also used to cancel that draft. */
export const CUSTOM_MODEL_FIELD = "online-model-custom";

export interface ModelOption {
  value: string;
  label: string;
}

/** Fetched models are trimmed, de-duplicated and empty entries dropped. */
export function cleanModels(models: unknown): string[] {
  if (!Array.isArray(models)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const entry of models) {
    const text = typeof entry === "string" ? entry.trim() : "";
    if (text && !seen.has(text)) {
      seen.add(text);
      cleaned.push(text);
    }
  }
  return cleaned;
}

/** Cache key: a fetched list belongs to one base URL + API key pair. */
export function modelCacheKey(baseUrl: string, apiKey: string): string {
  return `${String(baseUrl ?? "")}\u0000${String(apiKey ?? "")}`;
}

/**
 * Options for the model select (legacy `onlineModelOptions`):
 * `__none__` only when no model is saved and custom mode is off, the fetched
 * list verbatim, the saved value when missing from that list, `__custom__` last.
 */
export function buildModelOptions(input: {
  models: string[];
  savedModel: string;
  customMode: boolean;
  labels: { none: string; current: (model: string) => string; custom: string };
}): ModelOption[] {
  const { models, savedModel, customMode, labels } = input;
  const seen = new Set<string>();
  const options: ModelOption[] = [];
  if (!savedModel && !customMode) {
    options.push({ value: MODEL_NONE, label: labels.none });
  }
  for (const model of models) {
    if (seen.has(model)) continue;
    seen.add(model);
    options.push({ value: model, label: model });
  }
  if (!customMode && savedModel && !seen.has(savedModel)) {
    options.push({ value: savedModel, label: labels.current(savedModel) });
  }
  options.push({ value: MODEL_CUSTOM, label: labels.custom });
  return options;
}

/** Select value → settings patch. `__none__` clears the stored model name. */
export function modelPatch(value: string): SettingsPatch {
  return { provider: { online: { model: value === MODEL_NONE ? "" : value } } };
}

/** Models returned by `test_online` may arrive as `result.models`. */
export function readModels(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}
