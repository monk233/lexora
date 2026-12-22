import type { Value } from "platejs";
import { KEYS } from "platejs";
import { MarkdownPlugin } from "@platejs/markdown";
import { createPlateEditor, type PlateEditor } from "platejs/react";

import { NOTES_PLATE_PLUGINS } from "@/components/notes/plate-kit";
import { normalizePlateMediaValue } from "@/components/notes/plateMediaMarkdown";

let markdownHelper: PlateEditor | null = null;

function getMarkdownHelper(): PlateEditor {
  if (!markdownHelper) {
    markdownHelper = createPlateEditor({ plugins: NOTES_PLATE_PLUGINS });
  }
  return markdownHelper;
}

export function deserializeNoteMarkdown(markdown: string): Value {
  const normalized = (markdown || "").replace(/^\+-\s+/gm, "- ");
  try {
    const value = normalizePlateMediaValue(
      getMarkdownHelper().getApi(MarkdownPlugin).markdown.deserialize(normalized)
    );
    return value.length ? value : [{ type: KEYS.p, children: [{ text: "" }] }];
  } catch (error) {
    console.warn("[notes] markdown parse failed", error);
    return [{ type: KEYS.p, children: [{ text: markdown || "" }] }];
  }
}

export function serializeNoteValue(editor: PlateEditor): string {
  if (!editor.children?.length) return "";
  const markdown = editor.getApi(MarkdownPlugin).markdown.serialize();
  return markdown === "\u200b" ? "" : markdown;
}
