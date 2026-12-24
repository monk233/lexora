/** In-app media/file clipboard entry. Keeps a detached copy of the copied
 * media node so ordinary Paste can re-insert it; the OS clipboard receives a
 * readable URL/file-name fallback for text-aware targets. */
export type NotesMediaClipboardEntry = {
  node: Record<string, unknown>;
  plainText: string;
};

let entry: NotesMediaClipboardEntry | null = null;

export function setNotesMediaClipboard(next: NotesMediaClipboardEntry | null): void {
  entry = next;
}

export function getNotesMediaClipboard(): NotesMediaClipboardEntry | null {
  return entry;
}

export function cloneClipboardValue<T>(value: T): T {
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}
