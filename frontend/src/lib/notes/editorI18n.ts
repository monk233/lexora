import type { TranslateFunction } from "@/lib/i18n";

const LABEL_KEYS: Record<string, string> = {
  "Ask AI": "askAi",
  "AI commands": "aiCommands",
  "Turn into": "turnInto",
  Text: "text",
  "Heading 1": "heading1",
  "Heading 2": "heading2",
  "Heading 3": "heading3",
  "Heading 4": "heading4",
  "Heading 5": "heading5",
  "Heading 6": "heading6",
  "Bulleted list": "bulletedList",
  "Numbered list": "numberedList",
  "To-do list": "todoList",
  "Toggle list": "toggleList",
  Toggle: "toggle",
  Code: "code",
  "Code Block": "codeBlock",
  Table: "table",
  Blockquote: "blockquote",
  Quote: "quote",
  Callout: "callout",
  "Table of contents": "tableOfContents",
  "3 columns": "columns3",
  Equation: "equation",
  Excalidraw: "excalidraw",
  "Code Drawing": "codeDrawing",
  Date: "date",
  "Inline Equation": "inlineEquation",
  "Bold (⌘+B)": "bold",
  "Italic (⌘+I)": "italic",
  "Underline (⌘+U)": "underline",
  "Strikethrough (⌘+⇧+M)": "strikethrough",
  "Code (⌘+E)": "codeMark",
  "Suggestion edits": "suggestionEdits",
  "Turn off suggesting": "turnOffSuggesting",
  Comment: "comment",
  Link: "link",
  "Inline equation": "equationToolbar",
  More: "more",
  "Keyboard input": "keyboardInput",
  Superscript: "superscript",
  Subscript: "subscript",
  "Text color": "notes.editor.toolbar.textColor",
  "Background color": "notes.editor.toolbar.backgroundColor",
  "Text size": "notes.editor.toolbar.fontSize",
  Emoji: "notes.editor.toolbar.emoji",
  Image: "notes.editor.toolbar.image",
  Video: "notes.editor.toolbar.video",
  Audio: "notes.editor.toolbar.audio",
  File: "notes.editor.toolbar.file",
};

const SLASH_GROUP_KEYS: Record<string, string> = {
  AI: "ai",
  "Basic blocks": "basic",
  "Advanced blocks": "advanced",
  Inline: "inline",
  Tools: "tools",
};

export function translateEditorLabel(t: TranslateFunction, label: string): string {
  const slug = LABEL_KEYS[label];
  if (!slug) return label;
  const key = slug.startsWith("notes.") ? slug : `notes.editor.label.${slug}`;
  const translated = t(key);
  const text = translated === key ? label : translated;
  // Toolbar titles share one format: no shortcut/description parentheses.
  return text.replace(/\s*[（(][^（）()]*[）)]\s*/g, " ").replace(/\s+/g, " ").trim();
}

export function translateSlashGroup(t: TranslateFunction, group: string): string {
  const slug = SLASH_GROUP_KEYS[group];
  if (!slug) return group;
  const key = `notes.editor.slash.group.${slug}`;
  const translated = t(key);
  return translated === key ? group : translated;
}
