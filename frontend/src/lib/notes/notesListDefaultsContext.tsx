import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import {
  DEFAULT_NOTES_LIST_DEFAULTS,
  normalizeNotesListDefaults,
  type NotesListDefaults,
} from "./listDefaults";

let activeDefaults: NotesListDefaults = DEFAULT_NOTES_LIST_DEFAULTS;

/** Plain-function access for transforms called outside React event handlers. */
export function getActiveNotesListDefaults(): NotesListDefaults {
  return activeDefaults;
}

const NotesListDefaultsContext = createContext<NotesListDefaults>(DEFAULT_NOTES_LIST_DEFAULTS);

export function NotesListDefaultsProvider({
  value,
  children,
}: {
  value?: Partial<NotesListDefaults> | null;
  children: ReactNode;
}) {
  const normalized = useMemo(() => normalizeNotesListDefaults(value), [value?.ordered, value?.unordered]);
  useEffect(() => {
    activeDefaults = normalized;
  }, [normalized]);
  return (
    <NotesListDefaultsContext.Provider value={normalized}>
      {children}
    </NotesListDefaultsContext.Provider>
  );
}

export function useNotesListDefaults(): NotesListDefaults {
  return useContext(NotesListDefaultsContext);
}
