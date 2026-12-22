import type { TranslateFunction } from "@/lib/i18n";

export type NotesAiSkillMode = "selection" | "cursor";

export interface NotesAiSkill {
  id: string;
  name: string;
  prompt: string;
  builtin: boolean;
  enabled: boolean;
  mode: NotesAiSkillMode;
}

export const NOTES_AI_SKILL_PRESETS: ReadonlyArray<{
  id: string;
  mode: NotesAiSkillMode;
}> = [
  { id: "improveWriting", mode: "selection" },
  { id: "emojify", mode: "selection" },
  { id: "makeLonger", mode: "selection" },
  { id: "makeShorter", mode: "selection" },
  { id: "fixSpelling", mode: "selection" },
  { id: "simplifyLanguage", mode: "selection" },
  { id: "generateMdxSample", mode: "cursor" },
  { id: "generateMarkdownSample", mode: "cursor" },
  { id: "continueWrite", mode: "cursor" },
  { id: "summarize", mode: "cursor" },
  { id: "explain", mode: "cursor" },
];

export const NOTES_AI_SKILL_MAX_COUNT = 30;
export const NOTES_AI_SKILL_MAX_NAME = 20;
export const NOTES_AI_SKILL_MAX_PROMPT = 4000;

export function defaultNotesAiSkills(): NotesAiSkill[] {
  return NOTES_AI_SKILL_PRESETS.map((preset) => ({
    id: preset.id,
    name: "",
    prompt: "",
    builtin: true,
    enabled: true,
    mode: preset.mode,
  }));
}

function normalizeMode(value: unknown): NotesAiSkillMode {
  return value === "selection" ? "selection" : "cursor";
}

/** Canonicalize stored skills: built-ins are always restored in preset order;
 * malformed/duplicate custom skills are dropped, matching Rust normalization. */
export function normalizeNotesAiSkills(input: unknown): NotesAiSkill[] {
  const raw = Array.isArray(input) ? input : [];
  const out: NotesAiSkill[] = NOTES_AI_SKILL_PRESETS.map((preset) => {
    const existing = raw.find(
      (item) => item && typeof item === "object" && (item as NotesAiSkill).id === preset.id
    ) as Partial<NotesAiSkill> | undefined;
    return {
      id: preset.id,
      name: "",
      prompt: typeof existing?.prompt === "string" ? existing.prompt.slice(0, NOTES_AI_SKILL_MAX_PROMPT) : "",
      builtin: true,
      enabled: existing?.enabled !== false,
      mode: preset.mode,
    };
  });
  const seen = new Set(out.map((item) => item.id));
  for (const rawItem of raw) {
    if (out.length >= NOTES_AI_SKILL_MAX_COUNT) break;
    if (!rawItem || typeof rawItem !== "object") continue;
    const item = rawItem as Partial<NotesAiSkill>;
    if (item.builtin) continue;
    const id = String(item.id ?? "").trim().toLowerCase().slice(0, 56);
    if (!/^notes-custom-[a-z0-9_-]{1,40}$/.test(id) || seen.has(id)) continue;
    const name = String(item.name ?? "").trim().slice(0, NOTES_AI_SKILL_MAX_NAME);
    const prompt = String(item.prompt ?? "").trim().slice(0, NOTES_AI_SKILL_MAX_PROMPT);
    if (!name || !prompt) continue;
    seen.add(id);
    out.push({
      id,
      name,
      prompt,
      builtin: false,
      enabled: item.enabled !== false,
      mode: normalizeMode(item.mode),
    });
  }
  return out;
}

export function newNotesCustomSkillId(): string {
  return `notes-custom-${Date.now().toString(36)}${Math.floor(Math.random() * 1296)
    .toString(36)
    .padStart(2, "0")}`;
}

export function getNotesAiSkillName(t: TranslateFunction, skill: NotesAiSkill): string {
  if (skill.builtin) {
    const key = `notes.skill.${skill.id}.name`;
    const translated = t(key);
    return translated === key ? skill.id : translated;
  }
  return skill.name || t("notes.skill.unnamed");
}

export function getNotesAiSkillPrompt(t: TranslateFunction, skill: NotesAiSkill): string {
  if (skill.builtin) {
    if (skill.prompt.trim()) return skill.prompt;
    const key = `notes.skill.${skill.id}.prompt`;
    const translated = t(key);
    return translated === key ? skill.prompt : translated;
  }
  return skill.prompt;
}

/** Localized default prompt for built-in skills, used by the settings editor. */
export function getNotesAiSkillDefaultPrompt(t: TranslateFunction, id: string): string {
  const key = `notes.skill.${id}.prompt`;
  const translated = t(key);
  return translated === key ? "" : translated;
}
