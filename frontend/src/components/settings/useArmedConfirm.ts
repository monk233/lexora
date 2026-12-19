/* Two-step confirmation for destructive buttons (legacy `armDanger` /
 * `armSkillDelete`, 4 second window). First armed() call arms and swaps the
 * label; a second call within the window runs `onConfirm`; timeout / cancel
 * disarms silently.
 */
import { useCallback, useEffect, useRef, useState } from "react";

export const ARMED_CONFIRM_MS = 4000;

export interface ArmedConfirm {
  armed: boolean;
  /** First call arms, a second call within `timeoutMs` confirms. */
  arm: () => void;
  /** Disarm without confirming. */
  cancel: () => void;
}

export function useArmedConfirm(
  onConfirm: () => void,
  timeoutMs: number = ARMED_CONFIRM_MS
): ArmedConfirm {
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const setArmedState = useCallback((next: boolean) => {
    armedRef.current = next;
    setArmed(next);
  }, []);

  const cancel = useCallback(() => {
    clearTimer();
    setArmedState(false);
  }, [clearTimer, setArmedState]);

  const arm = useCallback(() => {
    if (armedRef.current) {
      clearTimer();
      setArmedState(false);
      onConfirmRef.current();
      return;
    }
    clearTimer();
    setArmedState(true);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setArmedState(false);
    }, timeoutMs);
  }, [clearTimer, setArmedState, timeoutMs]);

  useEffect(() => clearTimer, [clearTimer]);

  return { armed, arm, cancel };
}
