/* Control-bar state and actions for the manual long screenshot.
 *
 * Faithful port of web/longshot-bar.js:
 *   - boot subscribes `longshot-progress` (fixed label `longshot-bar`) and then
 *     calls `longshot_state`; buttons stay disabled until that read settles;
 *   - direction and autoscroll are optimistic and revert with a flash error if
 *     the command fails; autoscroll adopts `{autoscroll}` from the response;
 *   - finish / cancel lock the bar (`done`) on success and leave it usable for
 *     retry on failure; errors show in the status slot for 2.6s, then the live
 *     frame/size readout returns;
 *   - a failed boot read shows the localized read error until a later update.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { TranslateFunction } from "@/lib/i18n";
import type {
  LongshotApi,
  LongshotAutoscrollResult,
  LongshotBarDebugState,
  LongshotDirection,
  LongshotDirectionResult,
  LongshotFinishResult,
  LongshotProgress,
  LongshotResult,
  LongshotStateResult,
  LongshotStatusTone,
} from "@/lib/longshot/model";
import {
  longshotErrorText,
  longshotFailureText,
  longshotStatusParams,
  oppositeDirection,
  positiveNumber,
} from "@/lib/longshot/model";

export const LONGSHOT_TOAST_MS = 2600;

export interface LongshotBarViewState {
  direction: LongshotDirection;
  width: number;
  height: number;
  frames: number;
  autoscroll: boolean;
  busy: boolean;
  ready: boolean;
  done: boolean;
  locked: boolean;
  statusText: string;
  statusTone: LongshotStatusTone;
  autoscrollLabel: string;
  autoscrollTitle: string;
  lastError: string;
}

export interface LongshotBarActions {
  setDirection(direction: LongshotDirection): void;
  toggleAutoscroll(): void;
  finish(): void;
  cancel(): void;
}

export interface LongshotBarController {
  state: LongshotBarViewState;
  actions: LongshotBarActions;
}

export function useLongshotBar({
  api,
  t,
}: {
  api: LongshotApi;
  t: TranslateFunction;
}): LongshotBarController {
  const [direction, setDirectionState] = useState<LongshotDirection>("vertical");
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [frames, setFrames] = useState(0);
  const [autoscroll, setAutoscrollState] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [doneKey, setDoneKey] = useState<"done" | "cancelled" | null>(null);
  const [flashError, setFlashError] = useState("");
  const [readError, setReadError] = useState<string | null>(null);

  const mountedRef = useRef(false);
  const toastTimerRef = useRef(0);
  const tRef = useRef(t);
  tRef.current = t;

  const progressEventsRef = useRef(0);
  const directionCallsRef = useRef(0);
  const finishCallsRef = useRef(0);
  const cancelCallsRef = useRef(0);
  const autoscrollCallsRef = useRef(0);

  const debugRef = useRef<LongshotBarDebugState | null>(null);
  if (!debugRef.current) {
    debugRef.current = {
      direction: "vertical",
      frames: 0,
      width: 0,
      height: 0,
      busy: false,
      ready: false,
      done: false,
      progressEvents: 0,
      directionCalls: 0,
      finishCalls: 0,
      cancelCalls: 0,
      autoscroll: false,
      autoscrollCalls: 0,
      lastError: "",
    };
  }

  const applyState = useCallback(
    (result: LongshotProgress | LongshotStateResult | null | undefined) => {
      if (!result || result.ok === false) return;
      if (result.direction === "horizontal" || result.direction === "vertical") {
        setDirectionState(result.direction);
      }
      const nextWidth = positiveNumber(result.width);
      const nextHeight = positiveNumber(result.height);
      if (nextWidth) setWidth(nextWidth);
      if (nextHeight) setHeight(nextHeight);
      const nextFrames = positiveNumber(result.frames);
      if (nextFrames) setFrames(nextFrames);
      if (typeof result.autoscroll === "boolean") setAutoscrollState(result.autoscroll);
    },
    []
  );

  /** Error toast in the status slot; reverts to the live readout after 2.6s. */
  const flashStatus = useCallback((text: string) => {
    const message = String(text || "");
    setFlashError(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = 0;
      if (mountedRef.current) setFlashError("");
    }, LONGSHOT_TOAST_MS);
  }, []);

  const setDirection = useCallback(
    (raw: LongshotDirection) => {
      const next: LongshotDirection = raw === "horizontal" ? "horizontal" : "vertical";
      if (busy || doneKey !== null) return;
      if (next === direction) return;
      setReadError(null);
      setBusy(true);
      directionCallsRef.current += 1;
      /* Optimistic switch so the segmented control feels instant; the shell
       * event is authoritative and the failure path restores the old side. */
      setDirectionState(next);
      let request: Promise<LongshotDirectionResult>;
      try {
        request =
          typeof api.direction === "function"
            ? api.direction(next)
            : Promise.reject(new Error(t("longshot.serviceUnavailable")));
      } catch (error) {
        request = Promise.reject(error);
      }
      void Promise.resolve(request)
        .then((result) => {
          if (!mountedRef.current) return;
          if (!result || result.ok === false) {
            setDirectionState(oppositeDirection(next));
            flashStatus(
              longshotFailureText(result, t("longshot.toast.directionFailed"), t("common.detailSeparator"))
            );
          }
        })
        .catch((error: unknown) => {
          if (!mountedRef.current) return;
          setDirectionState(oppositeDirection(next));
          flashStatus(
            t("longshot.toast.directionFailed") +
              t("common.detailSeparator") +
              longshotErrorText(error, t("common.unknownError"))
          );
        })
        .then(() => {
          if (!mountedRef.current) return;
          setBusy(false);
        });
    },
    [api, busy, direction, doneKey, flashStatus, t]
  );

  const toggleAutoscroll = useCallback(() => {
    if (busy || doneKey !== null) return;
    const next = !autoscroll;
    setReadError(null);
    setBusy(true);
    autoscrollCallsRef.current += 1;
    setAutoscrollState(next);
    let request: Promise<LongshotAutoscrollResult>;
    try {
      request =
        typeof api.autoscroll === "function"
          ? api.autoscroll(next)
          : Promise.reject(new Error(t("longshot.serviceUnavailable")));
    } catch (error) {
      request = Promise.reject(error);
    }
    void Promise.resolve(request)
      .then((result) => {
        if (!mountedRef.current) return;
        if (!result || result.ok === false) {
          setAutoscrollState(!next);
          flashStatus(
            longshotFailureText(result, t("longshot.toast.autoscrollFailed"), t("common.detailSeparator"))
          );
          return;
        }
        setAutoscrollState(result.autoscroll === true);
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) return;
        setAutoscrollState(!next);
        flashStatus(
          t("longshot.toast.autoscrollFailed") +
            t("common.detailSeparator") +
            longshotErrorText(error, t("common.unknownError"))
        );
      })
      .then(() => {
        if (!mountedRef.current) return;
        setBusy(false);
      });
  }, [api, autoscroll, busy, doneKey, flashStatus, t]);

  const finish = useCallback(() => {
    if (busy || doneKey !== null) return;
    setReadError(null);
    setBusy(true);
    finishCallsRef.current += 1;
    let request: Promise<LongshotFinishResult>;
    try {
      request =
        typeof api.finish === "function"
          ? api.finish()
          : Promise.resolve({ ok: false, error: t("longshot.serviceUnavailable") });
    } catch (error) {
      request = Promise.reject(error);
    }
    void Promise.resolve(request)
      .then((result) => {
        if (!mountedRef.current) return;
        if (!result || result.ok === false) {
          setBusy(false);
          flashStatus(
            longshotFailureText(result, t("longshot.toast.finishFailed"), t("common.detailSeparator"))
          );
          return;
        }
        setDoneKey("done");
        setBusy(false);
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) return;
        setBusy(false);
        flashStatus(
          t("longshot.toast.finishFailed") +
            t("common.detailSeparator") +
            longshotErrorText(error, t("common.unknownError"))
        );
      });
  }, [api, busy, doneKey, flashStatus, t]);

  const cancel = useCallback(() => {
    if (busy || doneKey !== null) return;
    setReadError(null);
    setBusy(true);
    cancelCallsRef.current += 1;
    let request: Promise<LongshotResult>;
    try {
      request =
        typeof api.cancel === "function"
          ? api.cancel()
          : Promise.resolve({ ok: false, error: t("longshot.serviceUnavailable") });
    } catch (error) {
      request = Promise.reject(error);
    }
    void Promise.resolve(request)
      .then((result) => {
        if (!mountedRef.current) return;
        if (!result || result.ok === false) {
          setBusy(false);
          flashStatus(
            longshotFailureText(result, t("longshot.toast.cancelFailed"), t("common.detailSeparator"))
          );
          return;
        }
        setDoneKey("cancelled");
        setBusy(false);
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) return;
        setBusy(false);
        flashStatus(
          t("longshot.toast.cancelFailed") +
            t("common.detailSeparator") +
            longshotErrorText(error, t("common.unknownError"))
        );
      });
  }, [api, busy, doneKey, flashStatus, t]);

  /* Expose the legacy CDP snapshot `window.__longshotBarState` once mounted. */
  useEffect(() => {
    if (typeof window !== "undefined") window.__longshotBarState = debugRef.current ?? undefined;
  }, []);

  const load = useCallback(() => {
    let request: Promise<LongshotStateResult>;
    try {
      request =
        typeof api.state === "function"
          ? api.state()
          : Promise.resolve({ ok: false, error: tRef.current("longshot.serviceUnavailable") });
    } catch (error) {
      request = Promise.reject(error);
    }
    void Promise.resolve(request)
      .then((result) => {
        if (!mountedRef.current) return;
        if (!result || result.ok === false) {
          setReadError(
            longshotFailureText(
              result,
              tRef.current("longshot.status.readFailed"),
              tRef.current("common.detailSeparator")
            )
          );
          return;
        }
        applyState(result);
        setReadError(null);
      })
      .catch((error: unknown) => {
        if (!mountedRef.current) return;
        setReadError(
          tRef.current("longshot.status.readFailed") +
            tRef.current("common.detailSeparator") +
            longshotErrorText(error, tRef.current("common.unknownError"))
        );
      })
      .then(() => {
        if (mountedRef.current) setReady(true);
      });
  }, [api, applyState]);

  useEffect(() => {
    mountedRef.current = true;
    let off: (() => void) | undefined;
    if (typeof api.onProgress === "function") {
      try {
        off = api.onProgress((payload) => {
          if (!mountedRef.current) return;
          progressEventsRef.current += 1;
          /* Any progress tick repaints the readout, replacing a boot read error. */
          applyState(payload);
          setReadError(null);
          const debug = debugRef.current;
          if (debug) debug.progressEvents = progressEventsRef.current;
        });
      } catch {
        /* the boot state query still fills the bar */
      }
    }
    load();
    return () => {
      mountedRef.current = false;
      if (typeof off === "function") {
        try {
          off();
        } catch {
          /* already disposed */
        }
      }
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = 0;
      }
    };
  }, [api, applyState, load]);

  const done = doneKey !== null;
  const locked = busy || done;
  const params = longshotStatusParams(width, height, frames);
  let statusText: string;
  let statusTone: LongshotStatusTone = "";
  if (flashError) {
    statusText = flashError;
    statusTone = "error";
  } else if (doneKey === "done") {
    statusText = t("longshot.status.done");
  } else if (doneKey === "cancelled") {
    statusText = t("longshot.status.cancelled");
  } else if (readError) {
    statusText = readError;
    statusTone = "error";
  } else if (autoscroll) {
    statusText = t("longshot.statusAuto", params);
  } else {
    statusText = t("longshot.status", params);
  }

  const debug = debugRef.current;
  if (debug) {
    debug.direction = direction;
    debug.frames = frames;
    debug.width = width;
    debug.height = height;
    debug.busy = busy;
    debug.ready = ready;
    debug.done = done;
    debug.progressEvents = progressEventsRef.current;
    debug.directionCalls = directionCallsRef.current;
    debug.finishCalls = finishCallsRef.current;
    debug.cancelCalls = cancelCallsRef.current;
    debug.autoscroll = autoscroll;
    debug.autoscrollCalls = autoscrollCallsRef.current;
    debug.lastError = flashError;
  }

  return {
    state: {
      direction,
      width,
      height,
      frames,
      autoscroll,
      busy,
      ready,
      done,
      locked,
      statusText,
      statusTone,
      autoscrollLabel: autoscroll ? t("longshot.stopAutoscroll") : t("longshot.autoscroll"),
      autoscrollTitle: autoscroll ? t("longshot.stopAutoscrollHint") : t("longshot.autoscrollHint"),
      lastError: flashError,
    },
    actions: { setDirection, toggleAutoscroll, finish, cancel },
  };
}
