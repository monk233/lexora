import { createContext, useContext } from "react";

import {
  defaultNotesAiSkills,
  normalizeNotesAiSkills,
  type NotesAiSkill,
} from "@/lib/notes/aiSkills";

const fallback = defaultNotesAiSkills();

const NotesAiSkillsContext = createContext<NotesAiSkill[]>(fallback);

export const NotesAiSkillsProvider = NotesAiSkillsContext.Provider;

export function useNotesAiSkills(skills?: NotesAiSkill[] | null): NotesAiSkill[] {
  const fromContext = useContext(NotesAiSkillsContext);
  if (skills && skills.length) return normalizeNotesAiSkills(skills);
  return fromContext.length ? fromContext : fallback;
}
