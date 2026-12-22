/**
 * Media-safe Markdown persistence for quick notes.
 *
 * BlockNote's `blocksToMarkdownLossy()` lowers every media block to plain
 * Markdown / generic HTML:
 * - videos are exported as `![name](url)`, so they come back as image blocks
 *   (a broken image icon) after leaving and reopening the note;
 * - image/video `previewWidth` (set by dragging the resize handles) is dropped;
 * - captioned images keep a `<figure>` but lose the `<img width>` attribute.
 *
 * We keep the note file as human-readable Markdown, but serialize resized
 * images and all videos as the raw HTML forms that BlockNote's own HTML parser
 * already understands (`<img width>`, `<figure><img width><figcaption>`,
 * `<video width data-name controls>`, `<figure><video …><figcaption>`).
 * To get those raw snippets through the lossy exporter we temporarily swap
 * media blocks for unique text tokens, export, then substitute the tokens with
 * the raw HTML (no regex parsing of the user's Markdown is required).
 *
 * Existing notes written by the old exporter stored videos as
 * `![filename](data:video/…)` image blocks; `restoreLegacyVideoBlocks` turns
 * them back into video blocks on load.
 */

export interface NoteBlockLike {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: NoteBlockLike[];
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

function stringProp(props: Record<string, unknown> | undefined, key: string): string {
  const value = props?.[key];
  return typeof value === "string" ? value : "";
}

function widthAttribute(props: Record<string, unknown> | undefined): string {
  const value = props?.previewWidth;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "";
  return ` width="${Math.max(1, Math.round(value))}"`;
}

function captionHtml(caption: string): string {
  if (!caption) return "";
  return `<figcaption>${escapeHtml(caption).replace(/\r?\n/g, "&#10;")}</figcaption>`;
}

/** Raw HTML that BlockNote's HTML parser maps back to the same media block props. */
function mediaHtml(block: NoteBlockLike): string | null {
  const props = block.props ?? {};
  const url = stringProp(props, "url");
  if (!url.trim()) return null;
  const name = stringProp(props, "name");
  const caption = stringProp(props, "caption");
  const width = widthAttribute(props);

  if (block.type === "image") {
    // Plain images without a custom width stay regular Markdown images.
    if (!width) return null;
    const img = `<img src="${escapeAttribute(url)}"${name ? ` alt="${escapeAttribute(name)}"` : ""}${width}>`;
    const body = caption ? `<figure>${img}${captionHtml(caption)}</figure>` : img;
    return body;
  }

  if (block.type === "video") {
    const video = `<video src="${escapeAttribute(url)}"${name ? ` data-name="${escapeAttribute(name)}"` : ""}${width} controls></video>`;
    return caption ? `<figure>${video}${captionHtml(caption)}</figure>` : video;
  }

  if (block.type === "file") {
    // `<figure><a>` + caption is parsed back into a file block with both name
    // and caption; a bare `<embed data-name>` keeps the filename when caption
    // is absent. Plain HTML `<a>` elsewhere would turn into a paragraph link.
    if (caption) {
      return `<figure><a href="${escapeAttribute(url)}">${escapeHtml(name || url)}</a>${captionHtml(caption)}</figure>`;
    }
    return `<embed src="${escapeAttribute(url)}"${name ? ` data-name="${escapeAttribute(name)}"` : ""}>`;
  }

  return null;
}

function isVideoUrl(url: string): boolean {
  const value = url.trim();
  if (/^data:video\//i.test(value)) return true;
  // Remote video URLs saved by the old exporter as `![name](https://…/clip.mp4)`.
  return /\.(mp4|m4v|webm|mov|ogv)(?:[?#]|$)/i.test(value);
}

/** Old note files stored videos as Markdown images; convert those image blocks back to videos. */
export function restoreLegacyVideoBlocks<T extends NoteBlockLike>(blocks: T[]): T[] {
  let changed = false;
  const next = blocks.map((block) => {
    let result = block;
    if (block.type === "image") {
      const url = stringProp(block.props, "url");
      if (isVideoUrl(url)) {
        changed = true;
        result = { ...block, type: "video" } as T;
      }
    }
    if (result.children?.length) {
      const children = restoreLegacyVideoBlocks(result.children);
      if (children !== result.children) {
        changed = true;
        result = { ...result, children } as T;
      }
    }
    return result;
  });
  return changed ? next : blocks;
}

/**
 * Serialize BlockNote blocks to Markdown while preserving media types, captions
 * and custom display widths. Media is only rewritten at the top level; nested
 * media (not produced by the default upload/paste flows) keeps the exporter's
 * previous behaviour.
 */
export function serializeNoteMarkdown(blocks: NoteBlockLike[], toMarkdown: (blocks: NoteBlockLike[]) => string): string {
  const htmlByToken = new Map<string, string>();
  const nonce = Math.random().toString(36).slice(2, 8).toUpperCase();
  let nextToken = 0;

  const rewrite = (list: NoteBlockLike[], depth: number): NoteBlockLike[] => {
    let listChanged = false;
    const mapped = list.map((block) => {
      if (depth === 0 && (block.type === "image" || block.type === "video" || block.type === "file")) {
        const html = mediaHtml(block);
        if (html) {
          const token = `LEXORAMEDIA${nonce}TOKEN${nextToken++}END`;
          htmlByToken.set(token, html);
          listChanged = true;
          const children = block.children?.length ? rewrite(block.children, depth + 1) : [];
          return {
            ...block,
            type: "paragraph",
            props: {},
            content: [{ type: "text", text: token, styles: {} }],
            children,
          } satisfies NoteBlockLike;
        }
      }
      if (block.children?.length) {
        const children = rewrite(block.children, depth + 1);
        if (children !== block.children) {
          listChanged = true;
          return { ...block, children };
        }
      }
      return block;
    });
    return listChanged ? mapped : list;
  };

  const exportBlocks = rewrite(blocks, 0);
  const markdown = toMarkdown(exportBlocks);
  if (htmlByToken.size === 0) return markdown;
  let result = markdown;
  for (const [token, html] of htmlByToken) {
    result = result.split(token).join(html);
  }
  return result;
}
