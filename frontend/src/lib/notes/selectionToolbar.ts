/**
 * Configurable tools shown in the quick-notes floating selection toolbar.
 * Stored as an ordered list of enabled ids: the order is the display order.
 */
export const NOTES_SELECTION_TOOLBAR_IDS = [
  "askAi",
  "turnInto",
  "fontSize",
  "textColor",
  "backgroundColor",
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "code",
  "inlineEquation",
  "link",
  "bulletedList",
  "numberedList",
  "todoList",
  "emoji",
  "image",
  "video",
  "audio",
  "file",
  "comment",
  "suggestion",
  "more",
] as const;

export type NotesSelectionToolbarId = (typeof NOTES_SELECTION_TOOLBAR_IDS)[number];

export const DEFAULT_NOTES_SELECTION_TOOLBAR: NotesSelectionToolbarId[] = [
  ...NOTES_SELECTION_TOOLBAR_IDS,
];

export const NOTES_SELECTION_TOOLBAR_LABEL_KEYS: Record<NotesSelectionToolbarId, string> = {
  askAi: "notes.editor.label.askAi",
  turnInto: "notes.editor.label.turnInto",
  fontSize: "notes.editor.toolbar.fontSize",
  textColor: "notes.editor.toolbar.textColor",
  backgroundColor: "notes.editor.toolbar.backgroundColor",
  bold: "notes.editor.label.bold",
  italic: "notes.editor.label.italic",
  underline: "notes.editor.label.underline",
  strikethrough: "notes.editor.label.strikethrough",
  code: "notes.editor.label.code",
  inlineEquation: "notes.editor.label.inlineEquation",
  link: "notes.editor.label.link",
  bulletedList: "notes.editor.label.bulletedList",
  numberedList: "notes.editor.label.numberedList",
  todoList: "notes.editor.label.todoList",
  emoji: "notes.editor.toolbar.emoji",
  image: "notes.editor.toolbar.image",
  video: "notes.editor.toolbar.video",
  audio: "notes.editor.toolbar.audio",
  file: "notes.editor.toolbar.file",
  comment: "notes.editor.label.comment",
  suggestion: "notes.editor.label.suggestionEdits",
  more: "notes.editor.label.more",
};

export function normalizeNotesSelectionToolbar(raw: unknown): NotesSelectionToolbarId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_NOTES_SELECTION_TOOLBAR];
  const out: NotesSelectionToolbarId[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    if (!(NOTES_SELECTION_TOOLBAR_IDS as readonly string[]).includes(item)) continue;
    const id = item as NotesSelectionToolbarId;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}
