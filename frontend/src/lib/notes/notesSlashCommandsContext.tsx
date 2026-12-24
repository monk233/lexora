import { createContext, useContext } from "react";

import {
  DEFAULT_NOTES_SLASH_COMMANDS,
  normalizeNotesSlashCommands,
  type NotesSlashCommandId,
} from "@/lib/notes/slashCommands";

const NotesSlashCommandsContext = createContext<NotesSlashCommandId[]>(
  DEFAULT_NOTES_SLASH_COMMANDS
);

export const NotesSlashCommandsProvider = NotesSlashCommandsContext.Provider;

export function useNotesSlashCommands(): NotesSlashCommandId[] {
  return useContext(NotesSlashCommandsContext);
}

export { normalizeNotesSlashCommands };
