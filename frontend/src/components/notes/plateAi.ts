import { PathApi, type Path, type Range } from "platejs";
import type { PlateEditor } from "platejs/react";

import { deserializeNoteMarkdown } from "@/components/notes/plateMarkdown";

export type NotesAiAction = "continue" | "rewrite" | "shorten" | "translate" | "explain" | "custom";
export type NotesAiLocale = "zh" | "en";

export interface NotesAiTarget {
  /** Slate range of the selected text, or of the whole current block when nothing is selected. */
  range: Range | null;
  /** Top-level block path used for “insert below”. */
  blockPath: Path | null;
  /** Text that the AI prompt is built from. */
  text: string;
}

export interface NotesAiAnchor {
  x: number;
  y: number;
  below: boolean;
}

export type NotesAiPanelState =
  | { phase: "menu"; target: NotesAiTarget; anchor: NotesAiAnchor }
  | {
      phase: "running" | "done" | "error";
      target: NotesAiTarget;
      anchor: NotesAiAnchor;
      action: NotesAiAction;
      label: string;
      requestId: string;
      output: string;
      error?: string;
      hint?: string;
      customPrompt?: string;
    };

function samePath(a: Path, b: Path): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function isCollapsed(range: Range): boolean {
  return range.anchor.offset === range.focus.offset && samePath(range.anchor.path, range.focus.path);
}

/** Capture the current selection (or whole current block) before UI focus moves elsewhere. */
export function captureNotesAiTarget(editor: PlateEditor): NotesAiTarget | null {
  const selection = editor.selection;
  if (selection && !isCollapsed(selection)) {
    const range: Range = {
      anchor: { ...selection.anchor, path: [...selection.anchor.path] },
      focus: { ...selection.focus, path: [...selection.focus.path] },
    };
    return {
      range,
      blockPath: selection.focus.path.slice(0, 1),
      text: editor.api.string(range) || "",
    };
  }
  const entry = editor.api.block();
  if (!entry) return null;
  const [, path] = entry;
  const start = editor.api.start(path);
  const end = editor.api.end(path);
  if (!start || !end) return { range: null, blockPath: path, text: "" };
  const range: Range = { anchor: start, focus: end };
  return { range, blockPath: path, text: editor.api.string(range) || "" };
}

export function aiActionLabel(action: NotesAiAction, locale: NotesAiLocale = "zh"): string {
  const zh: Record<NotesAiAction, string> = {
    continue: "续写",
    rewrite: "改写",
    shorten: "精简",
    translate: "翻译",
    explain: "解释",
    custom: "自定义指令",
  };
  const en: Record<NotesAiAction, string> = {
    continue: "Continue",
    rewrite: "Rewrite",
    shorten: "Shorten",
    translate: "Translate",
    explain: "Explain",
    custom: "Custom prompt",
  };
  return (locale === "en" ? en : zh)[action];
}

function translationTarget(text: string, locale: NotesAiLocale): string {
  const hasCjk = /[\u3400-\u9fff]/.test(text);
  if (hasCjk) return locale === "en" ? "English" : "英文";
  return locale === "en" ? "Chinese" : "简体中文";
}

export function buildNotesAiPrompt(
  action: NotesAiAction,
  targetText: string,
  locale: NotesAiLocale = "zh",
  customPrompt = ""
): string {
  const text = targetText.trim();
  const preamble = locale === "en"
    ? "You are Lexora's note-writing assistant. Return only the final content that can be written straight into the note. Do not add explanations, prefaces, quotes, or Markdown code fences. Preserve Markdown formatting where it helps."
    : "你是 Lexora 的笔记写作助手。只输出可以直接写入笔记的最终内容；不要解释、不要前言、不要加引号、不要用 Markdown 代码围栏包裹。尽量保留 Markdown 格式。";
  let task: string;
  switch (action) {
    case "continue":
      task = locale === "en"
        ? "Continue writing from the content below. Keep the same tone, structure and Markdown style. Output only the continuation, without repeating the original."
        : "请基于下面的内容继续写下去，保持原有语气、结构与 Markdown 风格；只输出续写的新内容，不要重复原文。";
      break;
    case "rewrite":
      task = locale === "en"
        ? "Rewrite the content below to be clearer, more natural and polished while keeping all key meaning and facts."
        : "请改写下面的内容，使表达更清晰、自然、专业，保留原意和关键信息，不删减事实。";
      break;
    case "shorten":
      task = locale === "en"
        ? "Tighten and shorten the content below. Remove repetition while preserving the key meaning and useful details."
        : "请精简下面的内容，删去冗余与重复，保留关键信息、语气和事实。";
      break;
    case "translate":
      task = locale === "en"
        ? `Translate the content below into ${translationTarget(text, locale)}. Preserve headings, lists, links and Markdown formatting.`
        : `请把下面的内容翻译为${translationTarget(text, locale)}，保留标题、列表、链接和 Markdown 格式。`;
      break;
    case "explain":
      task = locale === "en"
        ? "Explain the content below in a concise, clear way that works as a note-sized addition. Use short paragraphs or a compact list."
        : "请用简洁、清晰、适合直接补充到笔记里的方式解释下面的内容，可使用短段落或紧凑列表。";
      break;
    case "custom":
    default:
      task = (customPrompt || "").trim();
      if (!task) {
        task = locale === "en" ? "Help me improve the note content below." : "请帮我优化下面的笔记内容。";
      }
      break;
  }
  const contextBlock = text
    ? `${locale === "en" ? "Content:" : "内容："}\n${text}`
    : locale === "en"
      ? "(No content selected.)"
      : "（当前没有选中或输入内容。）";
  return `${preamble}\n\n${task}\n\n${contextBlock}`;
}

function stripOuterFence(text: string): string {
  let result = text.trim();
  const match = result.match(/^```[a-zA-Z0-9_+-]*\s*\n([\s\S]*?)\n```\s*$/);
  if (match) result = match[1].trim();
  return result;
}

function insertParagraphsAfter(editor: PlateEditor, path: Path, text: string): void {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!paragraphs.length) return;
  let at: Path | null = path;
  const nodes = paragraphs.map((paragraph) => ({
    type: "p",
    children: [{ text: paragraph.replace(/\s*\n\s*/g, " ") }],
  }));
  if (!editor.api.node(at)) {
    const last = editor.api.end([])?.path ?? null;
    at = null;
    if (last) editor.tf.insertNodes(nodes as never, { at: PathApi.next(last), select: true });
    else editor.tf.insertNodes(nodes as never, { select: true });
    return;
  }
  editor.tf.insertNodes(nodes as never, { at: PathApi.next(at), select: true });
}

/** Apply an AI result: replace the captured range or insert Markdown blocks below the target block. */
export function applyNotesAiOutput(
  editor: PlateEditor,
  target: NotesAiTarget,
  mode: "replace" | "insert" | "continue",
  rawOutput: string
): boolean {
  const output = stripOuterFence(rawOutput);
  if (!output) return false;
  if (mode === "continue") {
    if (!target.range) return false;
    const paragraphs = output.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
    if (!paragraphs.length) return false;
    editor.tf.insertText(paragraphs[0], { at: target.range.focus });
    for (const paragraph of paragraphs.slice(1)) {
      const entry = editor.api.block();
      if (!entry) break;
      editor.tf.insertNodes(
        { type: "p", children: [{ text: paragraph.replace(/\s*\n\s*/g, " ") }] } as never,
        { at: PathApi.next(entry[1]) }
      );
    }
    editor.tf.focus();
    return true;
  }
  if (mode === "replace") {
    if (!target.range) return false;
    // Simple single-article replacement: first paragraph replaces the
    // selection, extra paragraphs are appended after the current block.
    const paragraphs = output.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
    if (!paragraphs.length) return false;
    editor.tf.select(target.range);
    editor.tf.insertText(paragraphs[0]);
    for (const paragraph of paragraphs.slice(1)) {
      const entry = editor.api.block();
      if (!entry) break;
      editor.tf.insertNodes(
        { type: "p", children: [{ text: paragraph.replace(/\s*\n\s*/g, " ") }] } as never,
        { at: PathApi.next(entry[1]) }
      );
    }
    editor.tf.focus();
    return true;
  }

  // Insert below: parse Markdown so headings, lists and code remain real blocks.
  const nodes = deserializeNoteMarkdown(output);
  let basePath: Path | null = target.blockPath;
  if (!basePath || !editor.api.node(basePath)) {
    basePath = editor.api.block()?.[1] ?? null;
  }
  try {
    if (basePath) editor.tf.insertNodes(nodes as never, { at: PathApi.next(basePath), select: true });
    else editor.tf.insertNodes(nodes as never, { select: true });
    editor.tf.focus();
    return true;
  } catch (error) {
    console.warn("[notes] AI insert failed, falling back to paragraphs", error);
    if (basePath) insertParagraphsAfter(editor, basePath, output);
    return true;
  }
}
