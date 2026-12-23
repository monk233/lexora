export const NOTES_ORDERED_LIST_STYLES = [
  "decimal",
  "lower-alpha",
  "upper-alpha",
  "lower-roman",
  "upper-roman",
] as const;

export const NOTES_UNORDERED_LIST_STYLES = ["disc", "circle", "square"] as const;

export type NotesOrderedListStyle = (typeof NOTES_ORDERED_LIST_STYLES)[number];
export type NotesUnorderedListStyle = (typeof NOTES_UNORDERED_LIST_STYLES)[number];

export interface NotesListDefaults {
  ordered: NotesOrderedListStyle;
  unordered: NotesUnorderedListStyle;
}

export const DEFAULT_NOTES_LIST_DEFAULTS: NotesListDefaults = {
  ordered: "decimal",
  unordered: "disc",
};

export const NOTES_LIST_STYLE_LABEL_KEYS: Record<string, string> = {
  decimal: "notes.editor.listStyle.decimal",
  "lower-alpha": "notes.editor.listStyle.lowerAlpha",
  "upper-alpha": "notes.editor.listStyle.upperAlpha",
  "lower-roman": "notes.editor.listStyle.lowerRoman",
  "upper-roman": "notes.editor.listStyle.upperRoman",
  disc: "notes.editor.listStyle.disc",
  circle: "notes.editor.listStyle.circle",
  square: "notes.editor.listStyle.square",
};

export function normalizeNotesListDefaults(input?: {
  ordered?: unknown;
  unordered?: unknown;
} | null): NotesListDefaults {
  const ordered = NOTES_ORDERED_LIST_STYLES.includes(
    input?.ordered as NotesOrderedListStyle
  )
    ? (input?.ordered as NotesOrderedListStyle)
    : DEFAULT_NOTES_LIST_DEFAULTS.ordered;
  const unordered = NOTES_UNORDERED_LIST_STYLES.includes(
    input?.unordered as NotesUnorderedListStyle
  )
    ? (input?.unordered as NotesUnorderedListStyle)
    : DEFAULT_NOTES_LIST_DEFAULTS.unordered;
  return { ordered, unordered };
}
