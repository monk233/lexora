import { createContext, useContext } from "react";

import {
  DEFAULT_NOTES_SELECTION_TOOLBAR,
  normalizeNotesSelectionToolbar,
  type NotesSelectionToolbarId,
} from "@/lib/notes/selectionToolbar";

const NotesSelectionToolbarContext = createContext<NotesSelectionToolbarId[]>(
  DEFAULT_NOTES_SELECTION_TOOLBAR
);

export const NotesSelectionToolbarProvider = NotesSelectionToolbarContext.Provider;

export function useNotesSelectionToolbar(): NotesSelectionToolbarId[] {
  return useContext(NotesSelectionToolbarContext);
}

export { normalizeNotesSelectionToolbar };
