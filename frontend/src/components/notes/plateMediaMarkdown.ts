import { propsToAttributes, serializeMd } from "@platejs/markdown";
import { TogglePlugin } from "@platejs/toggle/react";

/**
 * Cross-format media compatibility for the Plate quick-notes editor.
 *
 * R37 note files store resized images/videos/attachments as the raw HTML forms
 * emitted by the BlockNote implementation. Plate's stock Markdown rules keep
 * `<video>`/`<audio>` but turn `<figure>` and `<embed>` blocks into raw
 * paragraphs, and drop image widths. This module:
 *  - normalizes those legacy blocks into real Plate media elements on load;
 *  - serializes media back to the same raw HTML forms so width/caption/type
 *    survive repeated save → reopen cycles.
 */

type AnyNode = Record<string, any>;

function mdxElement(name: string, attributes: Record<string, unknown> = {}, children: AnyNode[] = []): AnyNode {
  const clean = Object.fromEntries(
    Object.entries(attributes).filter(([, value]) => value !== undefined && value !== null && value !== "")
  );
  return {
    type: "mdxJsxFlowElement",
    name,
    attributes: propsToAttributes(clean),
    children,
  };
}

function captionText(node: AnyNode): string {
  if (Array.isArray(node.caption)) {
    return node.caption.map((item: AnyNode) => (typeof item?.text === "string" ? item.text : "")).join("");
  }
  return typeof node.caption === "string" ? node.caption : "";
}

function mediaWidth(node: AnyNode): number | undefined {
  const width = Number(node.width ?? node.previewWidth);
  return Number.isFinite(width) && width > 0 ? Math.round(width) : undefined;
}

function isVideoUrl(url: unknown): boolean {
  if (typeof url !== "string") return false;
  const value = url.trim();
  if (/^data:video\//i.test(value)) return true;
  return /\.(mp4|m4v|webm|mov|ogv)(?:[?#]|$)/i.test(value);
}

export const NOTES_MEDIA_MARKDOWN_RULES: AnyNode = {
  img: {
    serialize: (node: AnyNode) => {
      const url = typeof node.url === "string" ? node.url : "";
      if (!url) return { type: "text", value: "" };
      const caption = captionText(node);
      const width = mediaWidth(node);
      if (!width) {
        return {
          type: "paragraph",
          children: [{ type: "image", url, alt: caption || "", title: undefined }],
        };
      }
      const img = mdxElement("img", { src: url, alt: caption || undefined, width });
      if (!caption) return img;
      return mdxElement("figure", {}, [img, mdxElement("figcaption", {}, [{ type: "text", value: caption }])]);
    },
  },
  video: {
    serialize: (node: AnyNode) => {
      const url = typeof node.url === "string" ? node.url : "";
      if (!url) return { type: "text", value: "" };
      const caption = captionText(node);
      const width = mediaWidth(node);
      const name = typeof node.name === "string" ? node.name : typeof node["data-name"] === "string" ? node["data-name"] : "";
      const video = mdxElement("video", { src: url, "data-name": name || undefined, width, controls: "true" });
      if (!caption) return video;
      return mdxElement("figure", {}, [video, mdxElement("figcaption", {}, [{ type: "text", value: caption }])]);
    },
  },
  audio: {
    serialize: (node: AnyNode) => {
      const url = typeof node.url === "string" ? node.url : "";
      if (!url) return { type: "text", value: "" };
      const caption = captionText(node);
      const audio = mdxElement("audio", { src: url, controls: "true" });
      if (!caption) return audio;
      return mdxElement("figure", {}, [audio, mdxElement("figcaption", {}, [{ type: "text", value: caption }])]);
    },
  },
  file: {
    serialize: (node: AnyNode) => {
      const url = typeof node.url === "string" ? node.url : "";
      if (!url) return { type: "text", value: "" };
      const name = typeof node.name === "string" ? node.name : "";
      const caption = captionText(node);
      if (!caption) return mdxElement("embed", { src: url, "data-name": name || undefined });
      return mdxElement("figure", {}, [
        mdxElement("a", { href: url }, [{ type: "text", value: name || url }]),
        mdxElement("figcaption", {}, [{ type: "text", value: caption }]),
      ]);
    },
  },
  toggle: {
    serialize: (node: AnyNode, options: AnyNode) => {
      const children = Array.isArray(node.children) ? node.children : [];
      const first = children[0];
      const title = first && Array.isArray(first.children)
        ? first.children.map((item: AnyNode) => (typeof item.text === "string" ? item.text : "")).join("")
        : "";
      const level = Math.min(6, Math.max(1, Number(node.level) || 3));
      const rest = children.slice(1);
      const escapedTitle = title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      let body = "";
      if (options.editor && rest.length) {
        try {
          body = serializeMd(options.editor, { value: rest }).trim();
        } catch (error) {
          console.warn("[notes] nested toggle serialization failed", error);
        }
      }
      let isOpen = node.open !== false;
      try {
        const toggleOptions = (options as AnyNode).editor?.getOptions?.(TogglePlugin);
        if (toggleOptions?.openIds instanceof Set && typeof node.id === "string") {
          isOpen = toggleOptions.openIds.has(node.id);
        }
      } catch {
        // fall back to the node's own open flag
      }
      const openAttr = isOpen ? " open" : "";
      const html = `<details${openAttr}>\n<summary><h${level}>${escapedTitle}</h${level}></summary>${body ? `\n\n${body}` : ""}\n</details>`;
      return { type: "html", value: html };
    },
  },
};

function parseRawMediaHtml(html: string): AnyNode | null {
  const trimmed = html.trim();
  if (!/^<(figure|img|video|audio|embed|a)\b/i.test(trimmed)) return null;
  if (typeof DOMParser === "undefined") return null;
  let root: Element | null;
  try {
    root = new DOMParser().parseFromString(trimmed, "text/html").body.firstElementChild;
  } catch {
    return null;
  }
  if (!root) return null;
  const tag = root.tagName.toLowerCase();
  const captionNode = tag === "figure" ? root.querySelector("figcaption") : null;
  const caption = captionNode?.textContent?.trim() || "";
  const media = tag === "figure" ? root.querySelector("img,video,audio,a") : root;
  if (!media) return null;
  const mediaTag = media.tagName.toLowerCase();
  const widthAttr = media.getAttribute("width");
  const width = widthAttr && /^\d+(\.\d+)?$/.test(widthAttr) ? Math.round(Number(widthAttr)) : undefined;

  if (mediaTag === "img") {
    const url = media.getAttribute("src") || "";
    if (!url) return null;
    const node: AnyNode = {
      type: "img",
      url,
      children: [{ text: "" }],
      ...(caption ? { caption: [{ text: caption }] } : {}),
    };
    if (width) node.width = width;
    if (isVideoUrl(url)) {
      return {
        type: "video",
        url,
        name: media.getAttribute("alt") || "",
        ...(caption ? { caption: [{ text: caption }] } : {}),
        ...(width ? { width } : {}),
        children: [{ text: "" }],
      };
    }
    return node;
  }
  if (mediaTag === "video") {
    const url = media.getAttribute("src") || media.querySelector("source")?.getAttribute("src") || "";
    if (!url) return null;
    return {
      type: "video",
      url,
      name: media.getAttribute("data-name") || "",
      ...(caption ? { caption: [{ text: caption }] } : {}),
      ...(width ? { width } : {}),
      children: [{ text: "" }],
    };
  }
  if (mediaTag === "audio") {
    const url = media.getAttribute("src") || media.querySelector("source")?.getAttribute("src") || "";
    if (!url) return null;
    return {
      type: "audio",
      url,
      ...(caption ? { caption: [{ text: caption }] } : {}),
      children: [{ text: "" }],
    };
  }
  if (mediaTag === "a") {
    const url = media.getAttribute("href") || "";
    if (!url) return null;
    return {
      type: "file",
      url,
      name: (media.textContent || "").trim(),
      ...(caption ? { caption: [{ text: caption }] } : {}),
      children: [{ text: "" }],
    };
  }
  if (mediaTag === "embed") {
    const url = media.getAttribute("src") || "";
    if (!url) return null;
    return {
      type: "file",
      url,
      name: media.getAttribute("data-name") || "",
      ...(caption ? { caption: [{ text: caption }] } : {}),
      children: [{ text: "" }],
    };
  }
  return null;
}

/** Convert legacy R37 raw-HTML paragraphs and video-as-image nodes into native Plate media nodes. */
export function normalizePlateMediaValue<T extends AnyNode[]>(value: T): T {
  const walk = (nodes: AnyNode[]): AnyNode[] =>
    nodes.map((node) => {
      if (!node || typeof node !== "object") return node;
      const children = Array.isArray(node.children) ? walk(node.children) : node.children;

      // R37 raw HTML kept by Plate's MDX parser as a plain paragraph.
      if (
        node.type === "p" &&
        children?.length === 1 &&
        typeof children[0]?.text === "string" &&
        /^\s*<(figure|img|video|audio|embed)\b/i.test(children[0].text)
      ) {
        const converted = parseRawMediaHtml(children[0].text);
        if (converted) return converted;
      }
      // Old BlockNote serialized videos as Markdown images.
      if (node.type === "img" && isVideoUrl(node.url)) {
        const caption = Array.isArray(node.caption) ? node.caption : [];
        const name = caption.map((item: AnyNode) => item?.text || "").join("");
        const rest = { ...node };
        delete rest.caption;
        return {
          ...rest,
          type: "video",
          name,
          children: [{ text: "" }],
        };
      }
      // Native `<video>` parsed by remark-mdx receives data-name instead of name.
      if (node.type === "video" && !node.name && typeof node["data-name"] === "string") {
        return { ...node, name: node["data-name"] };
      }
      return children === node.children ? node : { ...node, children };
    });
  return walk(value) as T;
}
