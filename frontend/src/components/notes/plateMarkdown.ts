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

function rawHtmlOf(node: AnyNode): string {
  if (!node || node.type !== "p" || !Array.isArray(node.children) || !node.children.length) return "";
  if (!node.children.every((child: AnyNode) => typeof child?.text === "string" && child.rawHtml)) return "";
  return node.children.map((child: AnyNode) => child.text).join("\n");
}

function makeToggleNode(open: boolean, header: string, bodyNodes: AnyNode[]): AnyNode {
  const summaryMatch = header.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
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
  const detailsTag = header.match(/^<details\b[^>]*>/i)?.[0] ?? "";
  const openMatch = detailsTag.match(/\bopen(?:\s*=\s*["']?([^"'\s>]+))?/i);
  const resolvedOpen = openMatch ? (openMatch[1]?.toLowerCase() !== "false") : open;
  const toggleId = `toggle-${Math.random().toString(36).slice(2, 10)}`;
  const children = [
    ...(title ? [{ type: "p", id: `${toggleId}-title`, children: [{ text: title }] }] : []),
    ...convertLegacyDetails(bodyNodes),
  ];
  ensureNodeIds(children, toggleId);
  return {
    type: "toggle",
    id: toggleId,
    open: resolvedOpen,
    level,
    children,
  };
}

/**
 * GFM-only markdown (no remark-mdx) keeps raw HTML as paragraph children with
 * rawHtml: true. A details block therefore arrives as an opening raw block
 * (with summary), normal body blocks, then a closing raw block. This walker
 * groups those siblings into one Plate toggle node and works recursively for
 * nested details.
 */
function convertLegacyDetails(nodes: AnyNode[]): AnyNode[] {
  const out: AnyNode[] = [];
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i];
    const raw = rawHtmlOf(node);
    if (raw && /^\s*<details\b/i.test(raw)) {
      const header = raw.trim();
      // Compact form: the whole <details> block lives in one raw node.
      const closeInHeader = header.search(/<\/details\s*>/i);
      if (closeInHeader >= 0) {
        const inner = header.slice(0, closeInHeader);
        const summaryMatch = inner.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
        const bodyStart = summaryMatch && summaryMatch.index !== undefined
          ? summaryMatch.index + summaryMatch[0].length
          : inner.search(/>/) + 1;
        const bodyText = inner.slice(bodyStart).trim();
        let bodyNodes: AnyNode[] = [];
        if (bodyText) {
          try {
            bodyNodes = normalizePlateMediaValue(
              getMarkdownHelper().getApi(MarkdownPlugin).markdown.deserialize(bodyText) as AnyNode[]
            );
          } catch {
            bodyNodes = [{ type: "p", children: [{ text: bodyText }] }];
          }
        }
        out.push(makeToggleNode(false, header, bodyNodes));
        i++;
        continue;
      }

      let headerBlock = header;
      let j = i + 1;
      // Summary may arrive as its own raw HTML block if a blank line follows <details>.
      const nextRaw = j < nodes.length ? rawHtmlOf(nodes[j]) : "";
      if (!/<summary\b/i.test(headerBlock) && /<summary\b/i.test(nextRaw)) {
        headerBlock += "\n" + nextRaw;
        j++;
      }
      let depth = 1;
      const body: AnyNode[] = [];
      while (j < nodes.length) {
        const r = rawHtmlOf(nodes[j]);
        if (r) {
          if (depth === 1 && /^\s*<\/details\s*>/i.test(r)) {
            j++;
            break;
          }
          const opens = (r.match(/<details\b/gi) || []).length;
          const closes = (r.match(/<\/details\s*>/gi) || []).length;
          depth += opens - closes;
        }
        body.push(nodes[j]);
        j++;
        if (depth <= 0) break;
      }
      out.push(makeToggleNode(false, headerBlock, body));
      i = j;
      continue;
    }
    if (node && typeof node === "object" && Array.isArray(node.children)) {
      out.push({ ...node, children: convertLegacyDetails(node.children) });
    } else {
      out.push(node);
    }
    i++;
  }
  return out;
}

function ensureNodeIds(nodes: AnyNode[], prefix: string): void {
  nodes.forEach((node, index) => {
    if (node && typeof node === "object" && !Array.isArray(node)) {
      if (typeof node.text !== "string" && !node.id) node.id = `${prefix}-${index}`;
      if (Array.isArray(node.children)) ensureNodeIds(node.children, `${prefix}-${index}`);
    }
  });
}

/**
 * remark-mdx (needed for official Callout / Column / TOC / Date round-trips)
 * throws on plain comparison text such as `<290` or `<=` outside code, which
 * makes Plate fall back to a partial parse and swallow the rest of a long
 * note (e.g. CHANGELOG). Escape only `<` that cannot start an MDX tag outside
 * fenced/inline code; legitimate HTML/JSX tags stay untouched.
 */
function escapeMdxUnsafeAngles(markdown: string): string {
  const lines = markdown.split("\n");
  let fence: string | null = null;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence) continue;
    let inInlineCode = false;
    let out = "";
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === "`") {
        let run = 1;
        while (line[i + run] === "`") run++;
        inInlineCode = !inInlineCode;
        out += line.slice(i, i + run);
        i += run - 1;
        continue;
      }
      if (!inInlineCode && ch === "<") {
        const next = line[i + 1] ?? "";
        const validTagStart = /[A-Za-z_$/>!]/.test(next);
        if (!validTagStart) {
          out += "&lt;";
          continue;
        }
      }
      out += ch;
    }
    lines[li] = out;
  }
  return lines.join("\n");
}

export function deserializeNoteMarkdown(markdown: string): Value {
  const normalized = escapeMdxUnsafeAngles(markdown || "").replace(/^\+-\s+/gm, "- ");
  try {
    const value = convertLegacyDetails(
      normalizePlateMediaValue(
        getMarkdownHelper().getApi(MarkdownPlugin).markdown.deserialize(normalized) as AnyNode[]
      )
    ) as Value;
    normalizeTaskListNodes(value);
    return value.length ? value : [{ type: KEYS.p, children: [{ text: "" }] }];
  } catch (error) {
    console.warn("[notes] markdown parse failed", error);
    return [{ type: KEYS.p, children: [{ text: markdown || "" }] }];
  }
}

/**
 * GFM keeps adjacent `- [ ] task` and `- bullet` items in one list node. The
 * Markdown plugin's list deserializer remembers "todo" for every later item
 * in that list, turning ordinary bullets after a task item into checkboxes.
 * Real task items always carry a boolean `checked`; items without it are the
 * ordinary bullets that followed a task item and get their disc style back.
 */
function normalizeTaskListNodes(nodes: AnyNode[]): void {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    if (node.listStyleType === KEYS.listTodo && node.checked === undefined) {
      node.listStyleType = "disc";
    }
    // GFM serializes an empty task checkbox with a placeholder `&#x20;`
    // space so the marker survives; restore a truly empty task paragraph so
    // the editor placeholder and emptiness checks still apply after reload.
    if (
      node.listStyleType === KEYS.listTodo &&
      typeof node.checked === "boolean" &&
      Array.isArray(node.children) &&
      node.children.length === 1 &&
      typeof node.children[0]?.text === "string" &&
      /^\s+$/.test(node.children[0].text)
    ) {
      node.children[0].text = "";
    }
    if (Array.isArray(node.children)) normalizeTaskListNodes(node.children);
  }
}

export function serializeNoteValue(editor: PlateEditor): string {
  if (!editor.children?.length) return "";
  const markdown = editor.getApi(MarkdownPlugin).markdown.serialize();
  return markdown === "\u200b" ? "" : markdown;
}

/**
 * Serialize a detached editor value through the scratch editor. The note save
 * pipeline captures the value of the note being left and runs this after the
 * next note has painted, so Markdown generation (the expensive part for large
 * notes) never blocks switching.
 */
export function serializeNoteValueSnapshot(value: Value): string {
  const helper = getMarkdownHelper();
  const mutable = helper as unknown as { children: Value };
  const previous = mutable.children;
  try {
    mutable.children = value;
    return serializeNoteValue(helper);
  } finally {
    mutable.children = previous;
  }
}

/**
 * Context extraction for official Plate AIKit requests. The request carries
 * the current Slate value + selection; read them through a scratch editor
 * (same plugins as notes) without touching the live note editor.
 */
export function extractNotesAiContext(
  value: AnyNode[] | undefined,
  selection: AnyNode | null | undefined
): { text: string; hasSelection: boolean } {
  if (!Array.isArray(value) || value.length === 0) return { text: "", hasSelection: false };
  const helper = getMarkdownHelper();
  const mutable = helper as unknown as { children: AnyNode[]; selection: unknown };
  const prevChildren = mutable.children;
  const prevSelection = mutable.selection;
  try {
    mutable.children = value;
    helper.selection = (selection as never) ?? null;
    const anchor = selection?.anchor;
    const focus = selection?.focus;
    const expanded = !!(anchor && focus) &&
      (anchor.offset !== focus.offset ||
        (Array.isArray(anchor.path) && Array.isArray(focus.path) &&
          (anchor.path.length !== focus.path.length || anchor.path.some((part: number, i: number) => part !== focus.path[i]))));
    if (expanded) {
      const selected = helper.api.string(helper.selection ?? undefined) || "";
      return { text: selected, hasSelection: true };
    }
    const block = helper.api.block();
    if (block) {
      const blockText = helper.api.string(block[1]) || "";
      if (blockText.trim()) return { text: blockText, hasSelection: false };
    }
    const full = helper.api.string([]) || "";
    return { text: full.slice(-4000), hasSelection: false };
  } catch {
    return { text: "", hasSelection: false };
  } finally {
    mutable.children = prevChildren;
    helper.selection = prevSelection as never;
  }
}
