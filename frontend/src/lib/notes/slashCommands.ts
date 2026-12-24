export const NOTES_SLASH_COMMAND_IDS = [
  "ai",
  "text",
  "heading1",
  "heading2",
  "heading3",
  "bulletedList",
  "numberedList",
  "todoList",
  "toggle",
  "codeBlock",
  "table",
  "blockquote",
  "callout",
  "emoji",
  "image",
  "video",
  "audio",
  "file",
  "tableOfContents",
  "columns3",
  "equation",
  "excalidraw",
  "codeDrawing",
  "date",
  "inlineEquation",
] as const;

export type NotesSlashCommandId = (typeof NOTES_SLASH_COMMAND_IDS)[number];

export const DEFAULT_NOTES_SLASH_COMMANDS: NotesSlashCommandId[] = [
  ...NOTES_SLASH_COMMAND_IDS,
];

export const NOTES_SLASH_COMMAND_LABEL_KEYS: Record<
  NotesSlashCommandId,
  string
> = {
  ai: "notes.editor.slash.group.ai",
  text: "notes.editor.label.text",
  heading1: "notes.editor.label.heading1",
  heading2: "notes.editor.label.heading2",
  heading3: "notes.editor.label.heading3",
  bulletedList: "notes.editor.label.bulletedList",
  numberedList: "notes.editor.label.numberedList",
  todoList: "notes.editor.label.todoList",
  toggle: "notes.editor.label.toggle",
  codeBlock: "notes.editor.label.codeBlock",
  table: "notes.editor.label.table",
  blockquote: "notes.editor.label.blockquote",
  callout: "notes.editor.label.callout",
  emoji: "notes.editor.toolbar.emoji",
  image: "notes.editor.toolbar.image",
  video: "notes.editor.toolbar.video",
  audio: "notes.editor.toolbar.audio",
  file: "notes.editor.toolbar.file",
  tableOfContents: "notes.editor.label.tableOfContents",
  columns3: "notes.editor.label.columns3",
  equation: "notes.editor.label.equation",
  excalidraw: "notes.editor.label.excalidraw",
  codeDrawing: "notes.editor.label.codeDrawing",
  date: "notes.editor.label.date",
  inlineEquation: "notes.editor.label.inlineEquation",
};

const SLASH_COMMAND_ID_SET = new Set<string>(NOTES_SLASH_COMMAND_IDS);

export function normalizeNotesSlashCommands(
  raw: unknown
): NotesSlashCommandId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_NOTES_SLASH_COMMANDS];
  const out: NotesSlashCommandId[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (SLASH_COMMAND_ID_SET.has(id) && !out.includes(id as NotesSlashCommandId)) {
      out.push(id as NotesSlashCommandId);
    }
  }
  return out;
}

export function slashCommandIdForValue(
  value: string | undefined
): NotesSlashCommandId | undefined {
  if (!value) return undefined;
  const map: Record<string, NotesSlashCommandId> = {
    AI: "ai",
    [KEYS.p]: "text",
    [KEYS.h1]: "heading1",
    [KEYS.h2]: "heading2",
    [KEYS.h3]: "heading3",
    [KEYS.ul]: "bulletedList",
    [KEYS.ol]: "numberedList",
    [KEYS.listTodo]: "todoList",
    [KEYS.toggle]: "toggle",
    [KEYS.codeBlock]: "codeBlock",
    [KEYS.table]: "table",
    [KEYS.blockquote]: "blockquote",
    [KEYS.callout]: "callout",
    action_tool_emoji: "emoji",
    action_tool_image: "image",
    action_tool_video: "video",
    action_tool_audio: "audio",
    action_tool_file: "file",
    [KEYS.toc]: "tableOfContents",
    action_three_columns: "columns3",
    [KEYS.equation]: "equation",
    [KEYS.excalidraw]: "excalidraw",
    [KEYS.codeDrawing]: "codeDrawing",
    [KEYS.date]: "date",
    [KEYS.inlineEquation]: "inlineEquation",
  };
  return map[value];
}
import { KEYS } from "platejs";
