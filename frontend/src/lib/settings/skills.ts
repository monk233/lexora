/* Built-in skill metadata, prompt slots, ordering and custom-skill helpers.
 *
 * Ported from `web/shared/constants.js`, `web/settings.js` and Rust
 * `settings.rs` (schema 11). Labels and descriptions are resolved at render
 * time through the message packs (`skill.<id>` / `capture.<id>`), never stored
 * here.
 */
import { CUSTOM_SKILL_ICON_SVGS } from "./skill-icons";
import type { CustomSkill, CustomSkillKind, SettingsPatch } from "./types";

export type PromptSlot = "translate" | "wordLookup" | "summarize" | "explain" | "polish";

export interface SkillMeta {
  id: string;
  kind: CustomSkillKind;
  /** lucide icon name in kebab-case (matches the legacy SKILL_MAP). */
  icon: string;
  /** Message key for the row label. */
  labelKey: string;
  /** Which prompt map the editable slots write to. */
  promptTarget?: "prompts" | "capturePrompts";
  /** Only skills with an editable prompt declare slots. */
  promptSlots?: PromptSlot[];
}

/** Text-tab skills, including the screenshot entry (legacy `SKILL_IDS`). */
export const TEXT_SKILLS: SkillMeta[] = [
  {
    id: "translate",
    kind: "text",
    icon: "languages",
    labelKey: "skill.translate",
    promptTarget: "prompts",
    promptSlots: ["translate", "wordLookup"],
  },
  {
    id: "summarize",
    kind: "text",
    icon: "list",
    labelKey: "skill.summarize",
    promptTarget: "prompts",
    promptSlots: ["summarize"],
  },
  {
    id: "explain",
    kind: "text",
    icon: "lightbulb",
    labelKey: "skill.explain",
    promptTarget: "prompts",
    promptSlots: ["explain"],
  },
  {
    id: "polish",
    kind: "text",
    icon: "wand-sparkles",
    labelKey: "skill.polish",
    promptTarget: "prompts",
    promptSlots: ["polish"],
  },
  { id: "read", kind: "text", icon: "volume-2", labelKey: "skill.read" },
  { id: "copy", kind: "text", icon: "copy", labelKey: "skill.copy" },
  { id: "screenshot", kind: "text", icon: "scan-eye", labelKey: "skill.screenshot" },
  { id: "search", kind: "text", icon: "search", labelKey: "skill.search" },
];

/** Built-in screenshot-toolbar entries (legacy `CAPTURE_ACTION_ORDER`). */
export const IMAGE_SKILLS: SkillMeta[] = [
  { id: "pin", kind: "image", icon: "pin", labelKey: "capture.pin" },
  { id: "shape", kind: "image", icon: "square", labelKey: "capture.shape" },
  { id: "arrow", kind: "image", icon: "arrow-up-right", labelKey: "capture.arrow" },
  { id: "pen", kind: "image", icon: "pen", labelKey: "capture.pen" },
  { id: "text", kind: "image", icon: "type", labelKey: "capture.text" },
  { id: "number", kind: "image", icon: "hash", labelKey: "capture.number" },
  { id: "mosaic", kind: "image", icon: "layout-grid", labelKey: "capture.mosaic" },
  { id: "ocr", kind: "image", icon: "scan-text", labelKey: "capture.ocr" },
  {
    id: "translate",
    kind: "image",
    icon: "languages",
    labelKey: "capture.translate",
    promptTarget: "capturePrompts",
    promptSlots: ["translate", "wordLookup"],
  },
  {
    id: "explain",
    kind: "image",
    icon: "lightbulb",
    labelKey: "capture.explain",
    promptTarget: "capturePrompts",
    promptSlots: ["explain"],
  },
  { id: "longshot", kind: "image", icon: "scroll", labelKey: "capture.longshot" },
];

/** Legacy `SKILL_IDS`: all built-in text-tab ids (canonical order, includes
 * screenshot but not capture-only tools). */
export const BUILTIN_SKILL_IDS: string[] = TEXT_SKILLS.map((skill) => skill.id);

/** Rust `default_skills()`: every built-in text skill except polish/screenshot. */
export const DEFAULT_TEXT_SKILLS: string[] = TEXT_SKILLS.filter(
  (skill) => skill.id !== "polish" && skill.id !== "screenshot"
).map((skill) => skill.id);

/** Rust `default_capture_skills()`: every action except number/longshot. */
export const DEFAULT_CAPTURE_SKILLS: string[] = IMAGE_SKILLS.filter(
  (skill) => skill.id !== "number" && skill.id !== "longshot"
).map((skill) => skill.id);

/** Built-in screenshot entries that expose editable prompts. */
export const CAPTURE_PROMPT_ACTIONS: string[] = ["translate", "explain"];

/** Built-in text skills with editable prompts. */
export const PROMPT_SKILL_IDS: string[] = ["translate", "summarize", "explain", "polish"];

const TEXT_META: Record<string, SkillMeta> = Object.fromEntries(
  TEXT_SKILLS.map((skill) => [skill.id, skill])
);
const IMAGE_META: Record<string, SkillMeta> = Object.fromEntries(
  IMAGE_SKILLS.map((skill) => [skill.id, skill])
);

/** Legacy `PROMPT_SKILLS` membership on a text-tab id. */
export function isPromptSkill(id: string): boolean {
  return PROMPT_SKILL_IDS.indexOf(id) >= 0;
}

/** Legacy `CAPTURE_PROMPT_ACTIONS` membership on a built-in capture id. */
export function isCapturePromptAction(id: string): boolean {
  return CAPTURE_PROMPT_ACTIONS.indexOf(id) >= 0;
}

/** Per-tab built-in metadata. */
export function builtinMetaFor(kind: CustomSkillKind, id: string): SkillMeta | undefined {
  return (kind === "image" ? IMAGE_META : TEXT_META)[id];
}

/** Rust `isQwen35`: the only catalog ids selectable for the local runtime. */
export function isQwen35(catalogId: string | null | undefined): boolean {
  return /^qwen3\.5-(?:0\.8b|2b|4b)-q[34]-k-m$/.test(String(catalogId ?? ""));
}

/** Text-tab badge: every text row the list renders, enabled or not. Custom
 * image skills belong to the screenshot toolbar and never count here. */
export function countTextSkills(customSkills: CustomSkill[]): number {
  const customText = customSkills.filter((skill) => skill.kind !== "image").length;
  return TEXT_SKILLS.length + customText;
}

/** Clean custom skills read from state (dedupe ids, normalize kind/icon/label). */
export function normalizeCustomSkills(input: unknown): CustomSkill[] {
  const stored = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const result: CustomSkill[] = [];
  for (const raw of stored) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const id = typeof entry.id === "string" ? entry.id : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      label: String(entry.label ?? "").trim(),
      icon: normalizeIconKey(String(entry.icon ?? "")),
      prompt: String(entry.prompt ?? ""),
      kind: entry.kind === "image" ? "image" : "text",
    });
  }
  return result;
}

/** Kind of a custom skill (unknown values behave as text). */
export function customSkillKind(skill: { kind?: unknown } | null | undefined): CustomSkillKind {
  return skill && skill.kind === "image" ? "image" : "text";
}

/* ---- Icons --------------------------------------------------------------- */

/** Old settings may reference the 12 hand-drawn v0.1.x icons. */
export const LEGACY_SKILL_ICON_ALIASES: Readonly<Record<string, string>> = {
  sparkles: "sparkles",
  wand: "wand-sparkles",
  pen: "pen-line",
  book: "book-open",
  globe: "earth",
  code: "code",
  list: "list",
  chat: "message-circle",
  lightbulb: "lightbulb",
  quote: "quote",
  briefcase: "briefcase",
  star: "star",
};

const ICON_KEYS = new Set(Object.keys(CUSTOM_SKILL_ICON_SVGS));
export const CUSTOM_SKILL_ICON_KEYS: string[] = Object.keys(CUSTOM_SKILL_ICON_SVGS).sort();
export const CUSTOM_SKILL_DEFAULT_ICON = "sparkles";

/**
 * Resolve a stored icon key through the legacy aliases; unknown keys fall back
 * to sparkles. A key that exists in the gallery wins over its legacy alias so
 * `pen`, `globe` and `book` remain pickable as themselves (the alias-first
 * legacy resolution silently saved a different icon than the one selected).
 */
export function normalizeIconKey(icon: string): string {
  const name = String(icon ?? "");
  if (ICON_KEYS.has(name)) return name;
  const resolved = LEGACY_SKILL_ICON_ALIASES[name] ?? name;
  return ICON_KEYS.has(resolved) ? resolved : CUSTOM_SKILL_DEFAULT_ICON;
}

/** SVG markup for a built-in or custom skill id, used by rows. */
export function skillIconName(id: string, customSkills: CustomSkill[]): string {
  const builtin = TEXT_META[id] ?? IMAGE_META[id];
  if (builtin) return builtin.icon;
  const custom = customSkills.find((skill) => skill.id === id);
  if (custom) return normalizeIconKey(custom.icon);
  return CUSTOM_SKILL_DEFAULT_ICON;
}

export function skillSvg(iconKey: string): string {
  return CUSTOM_SKILL_ICON_SVGS[normalizeIconKey(iconKey)] ?? "";
}

/** Rust normalizes ids to lowercase; custom ids keep their canonical prefix. */
export function customSkillIdForExisting(id: string): string {
  return String(id ?? "").trim();
}

/* ---- Prompt defaults ------------------------------------------------------ */

/** Default prompt key inside `state.promptDefaults` for a skill prompt slot. */
export function promptDefaultKey(
  target: "prompts" | "capturePrompts",
  slot: PromptSlot
): string {
  if (target === "capturePrompts") {
    if (slot === "translate") return "captureTranslate";
    if (slot === "wordLookup") return "captureWordLookup";
    if (slot === "explain") return "captureExplain";
    return slot;
  }
  return slot;
}

/**
 * Save-value normalization for prompt overrides: trimmed, and an empty or
 * default-equal value becomes the empty override sentinel (backend falls back
 * to the bundled prompt).
 */
export function normalizePrompt(value: string, defaultPrompt: string): string {
  const trimmed = String(value ?? "").trim();
  if (!trimmed || trimmed === String(defaultPrompt ?? "").trim()) return "";
  return trimmed;
}

/* ---- Custom skills editing / validation ---------------------------------- */

export type SkillFieldError =
  | "settings.error.skillNameRequired"
  | "settings.error.skillNameTooLong"
  | "settings.error.promptRequiredText"
  | "settings.error.promptRequiredImage"
  | "settings.error.promptTooLong";

export interface CustomSkillErrors {
  label?: SkillFieldError;
  prompt?: SkillFieldError;
}

/** Mirror the legacy save gate (`web/settings.js:3599-3647`). */
export function validateCustomSkill(draft: CustomSkill): CustomSkillErrors {
  const errors: CustomSkillErrors = {};
  const label = String(draft.label ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const prompt = String(draft.prompt ?? "").trim();
  if (!label) errors.label = "settings.error.skillNameRequired";
  else if (label.length > 20) errors.label = "settings.error.skillNameTooLong";
  if (!prompt) {
    errors.prompt =
      draft.kind === "image"
        ? "settings.error.promptRequiredImage"
        : "settings.error.promptRequiredText";
  } else if (prompt.length > 4000) {
    errors.prompt = "settings.error.promptTooLong";
  }
  return errors;
}

/** Normalize a custom draft before saving (collapse label whitespace, trim prompt). */
export function normalizeCustomSkillDraft(draft: CustomSkill): CustomSkill {
  return {
    id: draft.id,
    label: String(draft.label ?? "")
      .replace(/\s+/g, " ")
      .trim(),
    icon: normalizeIconKey(draft.icon),
    kind: draft.kind === "image" ? "image" : "text",
    prompt: String(draft.prompt ?? "").trim(),
  };
}

const CUSTOM_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** `custom-<base36 timestamp><4 random base36 chars>`, retried until unique. */
export function generateCustomSkillId(
  existing: Iterable<string>,
  now: number = Date.now(),
  random: () => number = Math.random
): string {
  const taken = new Set(existing);
  const stamp = Math.max(0, Math.floor(now)).toString(36);
  const pick = (): string => {
    let suffix = "";
    for (let index = 0; index < 4; index += 1) {
      const position = Math.min(
        CUSTOM_ID_ALPHABET.length - 1,
        Math.max(0, Math.floor(random() * CUSTOM_ID_ALPHABET.length))
      );
      suffix += CUSTOM_ID_ALPHABET.charAt(position);
    }
    return suffix;
  };
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const id = `custom-${stamp}${pick()}`;
    if (!taken.has(id)) return id;
  }
  /* Deterministic fallback for a degenerate RNG: keep the `custom-` prefix and
   * a base36 suffix that is guaranteed not to collide. */
  let counter = 1;
  while (taken.has(`custom-${stamp}${counter.toString(36)}`)) counter += 1;
  return `custom-${stamp}${counter.toString(36)}`;
}

/* ---- Ordering ------------------------------------------------------------- */

export interface CustomSkillMap {
  [id: string]: CustomSkill;
}

export function customSkillMap(customSkills: CustomSkill[]): CustomSkillMap {
  const map: CustomSkillMap = {};
  for (const skill of customSkills) map[skill.id] = skill;
  return map;
}

/** Legacy `skillCategory`: "text" | "image" | "" (unknown id). */
export function skillCategory(
  id: string,
  customMap: CustomSkillMap
): CustomSkillKind | "" {
  const custom = customMap[id];
  if (custom) return custom.kind === "image" ? "image" : "text";
  return builtinMetaFor("text", id) ? "text" : "";
}

/**
 * Reorder one category without moving the other: walk the saved global order
 * and replace that category's slots with the new category order; every other
 * id keeps its slot and relative position (legacy `mergeCategoryOrder`).
 */
export function mergeCategoryOrder(
  globalOrder: string[],
  category: CustomSkillKind,
  categoryNext: string[],
  customMap: CustomSkillMap
): string[] {
  const queue = categoryNext.slice();
  const merged: string[] = [];
  for (const id of globalOrder) {
    if (skillCategory(id, customMap) !== category) {
      merged.push(id);
      continue;
    }
    if (queue.length) merged.push(queue.shift() as string);
  }
  while (queue.length) merged.push(queue.shift() as string);
  return merged;
}

/** Enabled text skills in saved order, filtered to known ids (legacy `enabledSkills`). */
export function enabledSkills(
  stored: unknown,
  customSkills: CustomSkill[]
): string[] {
  const list = Array.isArray(stored) ? stored : DEFAULT_TEXT_SKILLS;
  const known = new Set([
    ...BUILTIN_SKILL_IDS,
    ...customSkills.map((skill) => skill.id),
  ]);
  const result: string[] = [];
  for (const value of list) {
    const id = String(value ?? "");
    if (id && known.has(id) && result.indexOf(id) < 0) result.push(id);
  }
  return result;
}

/** Enabled screenshot-toolbar ids in saved order (known actions + custom image skills). */
export function enabledCaptureSkills(
  stored: unknown,
  customSkills: CustomSkill[]
): string[] {
  const list = Array.isArray(stored) ? stored : [];
  const customImage = new Set(
    customSkills.filter((skill) => skill.kind === "image").map((skill) => skill.id)
  );
  const result: string[] = [];
  for (const value of list) {
    const id = String(value ?? "").toLowerCase();
    if (!id || result.indexOf(id) >= 0) continue;
    if (IMAGE_META[id] || customImage.has(id)) result.push(id);
  }
  return result;
}

/**
 * Patch that keeps `picker.skills` and `picker.captureSkills` in sync when a
 * custom skill is saved: an id already in its container keeps its position,
 * and switching kinds moves it to the other container. New ids append.
 */
export function customSkillSyncPatch(input: {
  customSkills: CustomSkill[];
  skills: string[];
  captureSkills: string[];
  draft: CustomSkill;
}): SettingsPatch {
  const { customSkills, captureSkills: currentCapture, draft } = input;
  let skills = input.skills.slice();
  let captureSkills = currentCapture.slice();
  if (draft.kind === "image") {
    skills = skills.filter((id) => id !== draft.id);
    if (captureSkills.indexOf(draft.id) < 0) captureSkills.push(draft.id);
  } else {
    captureSkills = captureSkills.filter((id) => id !== draft.id);
    if (skills.indexOf(draft.id) < 0) skills.push(draft.id);
  }
  return {
    picker: { customSkills, skills, captureSkills },
  };
}
