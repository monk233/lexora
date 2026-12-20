import type { ChatImage } from "./api";

export const MAX_CHAT_IMAGES = 4;
const MAX_IMAGE_EDGE = 1280;
const MAX_DATA_CHARS = 1_500_000;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;

interface Drawable {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function loadDrawable(file: File): Promise<Drawable> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("image decode failed"));
      element.src = url;
    });
    return {
      source: image,
      width: image.naturalWidth || image.width,
      height: image.naturalHeight || image.height,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** Downscales and re-encodes an attached image as a bounded JPEG data payload. */
export async function prepareChatImage(file: File): Promise<ChatImage | null> {
  if (!file.type.startsWith("image/") || file.size > MAX_SOURCE_BYTES) return null;
  let drawable: Drawable | null = null;
  try {
    drawable = await loadDrawable(file);
    if (!drawable.width || !drawable.height) return null;
    let edge = MAX_IMAGE_EDGE;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const scale = Math.min(1, edge / Math.max(drawable.width, drawable.height));
      const width = Math.max(1, Math.round(drawable.width * scale));
      const height = Math.max(1, Math.round(drawable.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(drawable.source, 0, 0, width, height);
      for (const quality of [0.84, 0.72, 0.6]) {
        const url = canvas.toDataURL("image/jpeg", quality);
        const comma = url.indexOf(",");
        if (comma < 0) continue;
        const data = url.slice(comma + 1);
        if (data.length <= MAX_DATA_CHARS) {
          return { mime: "image/jpeg", data };
        }
      }
      edge = Math.max(640, Math.round(edge * 0.72));
    }
    return null;
  } catch (error) {
    console.warn("[chat] image prepare failed:", error);
    return null;
  } finally {
    drawable?.release();
  }
}

/** Prepares up to `MAX_CHAT_IMAGES` files, preserving order and skipping failures. */
export async function prepareChatImages(files: readonly File[]): Promise<ChatImage[]> {
  const out: ChatImage[] = [];
  for (const file of files.slice(0, MAX_CHAT_IMAGES)) {
    const prepared = await prepareChatImage(file);
    if (prepared) out.push(prepared);
  }
  return out;
}
