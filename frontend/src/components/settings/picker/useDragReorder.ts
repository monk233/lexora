/* Native HTML5 drag ordering for one skill list.
 *
 * No @dnd-kit: the window runs with native browser drags. The hook tracks the
 * dragged id and the hovered row's insertion side (before/after based on the
 * pointer position within the row) and computes the next order. The caller
 * merges that order back into the stored list (text category merge or direct
 * captureSkills replacement).
 */
import { useCallback, useRef, useState, type DragEvent } from "react";

export interface DragHandlers {
  draggable: boolean;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDragLeave: () => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
}

export interface UseDragReorderInput {
  /** Enabled ids in their rendered order. */
  ids: string[];
  canDrag: (id: string) => boolean;
  onReorder: (next: string[]) => void;
}

export interface UseDragReorderResult {
  dragId: string | null;
  overId: string | null;
  overAfter: boolean;
  handlers: (id: string) => DragHandlers;
}

/** Interactive controls inside a row never start a drag (legacy guard). */
const INTERACTIVE_SELECTOR =
  "button, input, label, textarea, .switch, .st-switch, .st-prompt, [role='switch']";

function insertionAfter(event: DragEvent<HTMLElement>): boolean {
  const current = event.currentTarget as HTMLElement | null;
  if (!current || typeof current.getBoundingClientRect !== "function") return false;
  const rect = current.getBoundingClientRect();
  if (!rect || !(rect.height > 0)) return false;
  return event.clientY > rect.top + rect.height / 2;
}

export function useDragReorder({
  ids,
  canDrag,
  onReorder,
}: UseDragReorderInput): UseDragReorderResult {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [overAfter, setOverAfter] = useState(false);
  const dragRef = useRef<string | null>(null);
  const overRef = useRef<{ id: string; after: boolean } | null>(null);

  const clear = useCallback(() => {
    dragRef.current = null;
    overRef.current = null;
    setDragId(null);
    setOverId(null);
    setOverAfter(false);
  }, []);

  const handlers = useCallback(
    (id: string): DragHandlers => ({
      draggable: canDrag(id),
      onDragStart: (event) => {
        if (!canDrag(id)) {
          event.preventDefault();
          return;
        }
        const target = event.target as HTMLElement | null;
        if (target && typeof target.closest === "function" && target.closest(INTERACTIVE_SELECTOR)) {
          event.preventDefault();
          return;
        }
        dragRef.current = id;
        setDragId(id);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
          try {
            event.dataTransfer.setData("text/plain", id);
          } catch {
            /* jsdom / browser drag quirks: id is tracked in memory. */
          }
        }
      },
      onDragOver: (event) => {
        if (!dragRef.current || !canDrag(id)) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        const after = insertionAfter(event);
        overRef.current = { id, after };
        setOverId(id);
        setOverAfter(after);
      },
      onDragLeave: () => {
        /* Keep the computed target until another row or dragend clears it;
         * moving over a child fires dragleave on the row. */
      },
      onDrop: (event) => {
        const moved = dragRef.current;
        event.preventDefault();
        const computed = insertionAfter(event);
        const target = overRef.current && overRef.current.id === id
          ? overRef.current
          : { id, after: computed };
        clear();
        if (!moved || moved === id) return;
        const from = ids.indexOf(moved);
        if (from < 0) return;
        const next = ids.slice();
        next.splice(from, 1);
        const to = next.indexOf(id);
        if (to < 0) return;
        next.splice(target.after ? to + 1 : to, 0, moved);
        if (next.join("|") === ids.join("|")) return;
        onReorder(next);
      },
      onDragEnd: clear,
    }),
    [canDrag, clear, ids, onReorder]
  );

  return { dragId, overId, overAfter, handlers };
}
