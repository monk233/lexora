/** Remembers which block was right-clicked so the custom menu can act on it
 * without moving the editor's caret or changing the user's text selection. */
let targetBlockId: string | null = null;

export function setNotesContextMenuTarget(blockId: string | null): void {
  targetBlockId = blockId;
}

export function getNotesContextMenuTarget(): string | null {
  return targetBlockId;
}
