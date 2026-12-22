import type { Value } from "platejs";
import { KEYS } from "platejs";
import { MarkdownPlugin } from "@platejs/markdown";
import { createPlateEditor, type PlateEditor } from "platejs/react";

import { NOTES_PLATE_PLUGINS } from "@/components/notes/plate-kit";
import { normalizePlateMediaValue } from "@/components/notes/plateMediaMarkdown";

let markdownHelper: PlateEditor | null = null;

type AnyNode = Record<string, any>;

function getMarkdownHelper(): PlateEditor {
  if (!markdownHelper) {
    markdownHelper = createPlateEditor({ plugins: NOTES_PLATE_PLUGINS });
  }
  return markdownHelper;
}

function htmlText(html: string): string {
  if (!html) return "";
  if (typeof DOMParser !== "undefined") {
    try {
      return new DOMParser().parseFromString(html, "text/html").body.textContent || "";
    } catch {
      // fall through to the regex fallback
    }
  }
  return html.replace(/<[^>]*>/g, "");
}

function parseLegacyDetails(rawHtml: string): AnyNode | null {
  const text = rawHtml.trim();
  const openTag = text.match(/^<details\b[^>]*>/i);
  if (!openTag) return null;
  const summaryMatch = text.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
  let level = 3;
  let title = "";
  if (summaryMatch) {
    const heading = summaryMatch[1].match(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/i);
    if (heading) {
      level = Number(heading[1]);
      title = htmlText(heading[2]).trim();
    } else {
      title = htmlText(summaryMatch[1]).trim();
    }
  }
  const summaryEnd = summaryMatch && summaryMatch.index !== undefined
    ? summaryMatch.index + summaryMatch[0].length
    : openTag[0].length;
  const closeIndex = text.toLowerCase().lastIndexOf("</details>");
  const body = (closeIndex > summaryEnd ? text.slice(summaryEnd, closeIndex) : text.slice(summaryEnd)).trim();
  let bodyNodes: AnyNode[] = [];
  if (body) {
    try {
      const raw = getMarkdownHelper().getApi(MarkdownPlugin).markdown.deserialize(body);
      bodyNodes = convertLegacyDetails(normalizePlateMediaValue(raw as AnyNode[]));
    } catch {
      bodyNodes = [{ type: "p", children: [{ text: body }] }];
    }
  }
  const openAttr = openTag[0].match(/\bopen(?:\s*=\s*["']?([^"'\s>]+))?/i);
  const open = openAttr ? openAttr[1]?.toLowerCase() !== "false" : false;
  const toggleId = `toggle-${Math.random().toString(36).slice(2, 10)}`;
  const children = [{ type: "p", id: `${toggleId}-title`, children: [{ text: title }] }, ...bodyNodes];
  ensureNodeIds(children, toggleId);
  return {
    type: "toggle",
    id: toggleId,
    open,
    level,
    children,
  };
}

function convertLegacyDetails(nodes: AnyNode[]): AnyNode[] {
  return nodes.map((node) => {
    if (!node || typeof node !== "object") return node;
    if (
      node.type === "p" &&
      node.children?.length === 1 &&
      typeof node.children[0]?.text === "string" &&
      /^\s*<details\b/i.test(node.children[0].text)
    ) {
      const toggle = parseLegacyDetails(node.children[0].text);
      if (toggle) return toggle;
    }
    if (Array.isArray(node.children)) {
      return { ...node, children: convertLegacyDetails(node.children) };
    }
    return node;
  });
}

function ensureNodeIds(nodes: AnyNode[], prefix: string): void {
  nodes.forEach((node, index) => {
    if (node && typeof node === "object" && !Array.isArray(node)) {
      if (typeof node.text !== "string" && !node.id) node.id = `${prefix}-${index}`;
      if (Array.isArray(node.children)) ensureNodeIds(node.children, `${prefix}-${index}`);
    }
  });
}

export function deserializeNoteMarkdown(markdown: string): Value {
  const normalized = (markdown || "").replace(/^\+-\s+/gm, "- ");
  try {
    const value = convertLegacyDetails(
      normalizePlateMediaValue(
        getMarkdownHelper().getApi(MarkdownPlugin).markdown.deserialize(normalized) as AnyNode[]
      )
    ) as Value;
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
