import { useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";

export interface DraggableWindowApi {
  dragPanel(dx: number, dy: number): Promise<{ ok?: boolean }>;
}

const DRAG_EXCLUDE = "button, select, input, textarea, a, label, [contenteditable], [role='button']";

interface DragState {
  active: boolean;
  session: number;
  lastX: number;
  lastY: number;
  pendingX: number;
  pendingY: number;
  frame: number | null;
  frameIsTimeout: boolean;
}

function isExcluded(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") {
    const element = (target as Node | null)?.parentElement;
    if (!element) return true;
    return !!element.closest(DRAG_EXCLUDE);
  }
  return !!(target as Element).closest(DRAG_EXCLUDE);
}

/**
 * Top-bar window drag: batches mousemove screen-coordinate deltas into one
 * shell call per animation frame. Interactive header controls are excluded.
 */
export function useQuickDrag(api: DraggableWindowApi) {
  const [dragging, setDragging] = useState(false);
  const stateRef = useRef<DragState>({
    active: false,
    session: 0,
    lastX: 0,
    lastY: 0,
    pendingX: 0,
    pendingY: 0,
    frame: null,
    frameIsTimeout: false,
  });

  const cancelFrame = useCallback(() => {
    const state = stateRef.current;
    if (state.frame === null) return;
    if (state.frameIsTimeout) window.clearTimeout(state.frame);
    else if (typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(state.frame);
    state.frame = null;
  }, []);

  const flush = useCallback(() => {
    const state = stateRef.current;
    state.frame = null;
    const dx = state.pendingX;
    const dy = state.pendingY;
    state.pendingX = 0;
    state.pendingY = 0;
    if (!dx && !dy) return;
    const session = state.session;
    void api
      .dragPanel(dx, dy)
      .then((result) => {
        const current = stateRef.current;
        if (result?.ok === false && current.active && current.session === session) {
          endDragRef.current();
        }
      })
      .catch((error) => {
        console.warn("[quicktranslate] drag failed:", error);
        endDragRef.current();
      });
  }, [api]);

  const endDrag = useCallback(() => {
    const state = stateRef.current;
    if (!state.active) return;
    state.active = false;
    cancelFrame();
    flush();
    if (stateRef.current.session >= 0) setDragging(false);
  }, [cancelFrame, flush]);

  const endDragRef = useRef(endDrag);
  endDragRef.current = endDrag;

  const onMouseMove = useCallback((event: MouseEvent) => {
    const state = stateRef.current;
    if (!state.active) return;
    if (event.buttons === 0) {
      endDragRef.current();
      return;
    }
    const x = Number(event.screenX) || 0;
    const y = Number(event.screenY) || 0;
    const dx = x - state.lastX;
    const dy = y - state.lastY;
    if (!dx && !dy) return;
    state.lastX = x;
    state.lastY = y;
    state.pendingX += dx;
    state.pendingY += dy;
    if (state.frame === null) {
      if (typeof window.requestAnimationFrame === "function") {
        state.frameIsTimeout = false;
        state.frame = window.requestAnimationFrame(flush);
      } else {
        state.frameIsTimeout = true;
        state.frame = window.setTimeout(flush, 16);
      }
    }
  }, [flush]);

  useEffect(() => {
    const onUp = () => endDrag();
    const onBlur = () => endDrag();
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onBlur);
      cancelFrame();
    };
  }, [cancelFrame, endDrag, onMouseMove]);

  const onMouseDown = useCallback((event: ReactMouseEvent) => {
    if (event.button !== 0 || isExcluded(event.target)) return;
    const state = stateRef.current;
    state.active = true;
    state.session += 1;
    state.lastX = Number(event.screenX) || 0;
    state.lastY = Number(event.screenY) || 0;
    state.pendingX = 0;
    state.pendingY = 0;
    setDragging(true);
    event.preventDefault();
  }, []);

  return { dragging, onMouseDown };
}
