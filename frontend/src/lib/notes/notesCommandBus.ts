export type NotesCommandTool =
  | "textColor"
  | "backgroundColor"
  | "fontSize"
  | "emoji"
  | "image"
  | "video"
  | "audio"
  | "file";

export type NotesCommandToolListener = (tool: NotesCommandTool) => void;

const listeners = new Set<NotesCommandToolListener>();

/** Open a formatting / media picker from the "/" command menu. */
export function openNotesCommandTool(tool: NotesCommandTool): void {
  for (const listener of listeners) listener(tool);
}

export function subscribeNotesCommandTool(listener: NotesCommandToolListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
