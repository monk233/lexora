import { PathApi } from "platejs";
import type { PlateEditor } from "platejs/react";

type MediaKind = "img" | "video" | "audio" | "file";

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("File read failed"));
    reader.readAsDataURL(file);
  });
}

function imageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth || 480, height: image.naturalHeight || 320 });
    image.onerror = () => resolve({ width: 480, height: 320 });
    image.src = dataUrl;
  });
}

function kindForFile(file: File, forced?: MediaKind): MediaKind {
  if (forced) return forced;
  const mime = file.type.toLowerCase();
  if (mime.startsWith("image/")) return "img";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  return "file";
}

/** Read files as data URLs and insert them into the Plate document as media nodes. */
export async function insertMediaFiles(editor: PlateEditor, files: File[], forced?: MediaKind): Promise<void> {
  for (const file of files) {
    let url: string;
    try {
      url = await readFileAsDataURL(file);
    } catch (error) {
      console.warn("[notes] media read failed", error);
      continue;
    }
    const kind = kindForFile(file, forced);
    let node: Record<string, unknown>;
    if (kind === "img") {
      const size = await imageSize(url);
      const maxWidth = 720;
      const width = Math.min(maxWidth, Math.max(120, Math.round(size.width)));
      const ratio = size.width > 0 ? size.height / size.width : 0.66;
      node = {
        type: "img",
        url,
        width,
        initialWidth: width,
        initialHeight: Math.max(1, Math.round(width * ratio)),
        caption: [{ text: file.name }],
        children: [{ text: "" }],
      };
    } else if (kind === "video") {
      node = {
        type: "video",
        url,
        name: file.name,
        width: 480,
        initialWidth: 480,
        initialHeight: 270,
        caption: [{ text: file.name }],
        children: [{ text: "" }],
      };
    } else if (kind === "audio") {
      node = { type: "audio", url, name: file.name, children: [{ text: "" }] };
    } else {
      node = { type: "file", url, name: file.name, children: [{ text: "" }] };
    }

    const current = editor.api.block();
    if (!current) {
      editor.tf.insertNodes(node as never, { select: true });
      continue;
    }
    const [block, path] = current;
    if (editor.api.isEmpty(block)) {
      editor.tf.removeNodes({ at: path });
      try {
        editor.tf.insertNodes(node as never, { at: path, select: true });
      } catch {
        editor.tf.insertNodes(node as never, { select: true });
      }
    } else {
      editor.tf.insertNodes(node as never, { at: PathApi.next(path), select: true });
    }
  }
}

const ACCEPT: Record<MediaKind, string> = {
  img: "image/*",
  video: "video/*",
  audio: "audio/*",
  file: "*/*",
};

export function openMediaPicker(editor: PlateEditor, kind: MediaKind): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ACCEPT[kind];
  input.multiple = kind === "img" || kind === "file";
  input.style.display = "none";
  document.body.appendChild(input);
  input.addEventListener("change", () => {
    const files = Array.from(input.files || []);
    if (files.length) void insertMediaFiles(editor, files, kind);
    input.remove();
  });
  input.click();
}
