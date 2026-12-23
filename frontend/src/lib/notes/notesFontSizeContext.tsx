import { createContext, useContext, type ReactNode } from "react";

/** Base body font sizes for the four appearance presets. */
export const NOTES_FONT_SIZE_PX = {
  sm: 13,
  md: 16,
  lg: 18,
  xl: 20,
} as const;

const NotesBaseFontSizeContext = createContext<number>(16);

export function NotesBaseFontSizeProvider({
  value,
  children,
}: {
  value: number;
  children: ReactNode;
}) {
  return (
    <NotesBaseFontSizeContext.Provider value={value}>
      {children}
    </NotesBaseFontSizeContext.Provider>
  );
}

/** Effective body font size (px) of the note's appearance setting. */
export function useNotesBaseFontSize(): number {
  return useContext(NotesBaseFontSizeContext);
}
