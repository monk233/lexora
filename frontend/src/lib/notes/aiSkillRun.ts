import { useSyncExternalStore } from "react";

/**
 * The currently running configured Ask AI skill id (or null for manual Ask AI
 * questions). A small external store is used because the AI menu and the
 * global bottom-center status bar are rendered by different Plate plugin slots
 * and must agree on whether the request belongs to a skill (global status bar)
 * or to a manual selection question (inline near-selection feedback).
 */
let current: string | null = null;
const listeners = new Set<() => void>();

export function setNotesAiSkillRun(id: string | null): void {
  if (current === id) return;
  current = id;
  for (const listener of Array.from(listeners)) listener();
}

export function getNotesAiSkillRun(): string | null {
  return current;
}

export function useNotesAiSkillRun(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getNotesAiSkillRun,
    getNotesAiSkillRun
  );
}
