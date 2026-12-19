/* Serial save queue for `update_settings` (port of web/settings.js:384-472).
 *
 * One `send` call is in flight at a time; patches enqueued while a save is
 * running are deep-merged into the next request instead of racing it. A failed
 * save never blocks later patches: the drain awaits `onFailure` (rollback
 * refresh + toast) before sending the next patch, so a stale snapshot can never
 * land after a newer one.
 *
 * Status machine: idle -> saving -> saved -> (savedIdleMs) -> idle, with
 * `error` sticking until the next save starts or succeeds.
 */
import { deepMerge, type PlainObject } from "./constants";
import type { SaveStatus, SettingsPatch, StatePayload, SaveResult } from "./types";

export const SAVED_IDLE_MS = 2200;

export interface FlushResult {
  ok: boolean;
  error?: string;
}

export interface SaveQueueOptions {
  send: (patch: SettingsPatch) => Promise<SaveResult>;
  onStatus: (status: SaveStatus) => void;
  onSaved: (state: StatePayload) => void;
  /** Toast + rollback refresh. Awaited before the next patch is sent. */
  onFailure: (error: string) => void | Promise<void>;
  /** Localized fallback text for a failure without a server message. When
   * omitted the queue surfaces an empty error and callers use their own
   * localized default. */
  failureMessage?: string;
  savedIdleMs?: number;
}

export interface SaveQueue {
  enqueue(patch: SettingsPatch): void;
  flush(): Promise<FlushResult>;
  pending(): boolean;
  dispose(): void;
}

export function createSaveQueue(options: SaveQueueOptions): SaveQueue {
  const savedIdleMs = options.savedIdleMs ?? SAVED_IDLE_MS;

  let queued: PlainObject | null = null;
  let draining: Promise<FlushResult> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  function setStatus(kind: SaveStatus["kind"], message = ""): void {
    if (disposed) return;
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    options.onStatus({ kind, message });
    if (kind === "saved") {
      idleTimer = setTimeout(() => {
        idleTimer = null;
        setStatus("idle");
      }, savedIdleMs);
    }
  }

  async function drain(): Promise<FlushResult> {
    let failure: FlushResult | null = null;

    while (queued !== null && !disposed) {
      const patch = queued;
      queued = null;
      setStatus("saving");

      let result: SaveResult;
      try {
        result = await options.send(patch);
      } catch (error) {
        result = { ok: false, error: String(error) };
      }

      if (disposed) return failure ?? { ok: true };

      if (result.ok) {
        if (result.state) options.onSaved(result.state);
        /* Only claim "saved" when nothing else is waiting. */
        if (queued === null) setStatus("saved");
      } else {
        const error = result.error || options.failureMessage || "";
        failure = { ok: false, error };
        setStatus("error");
        try {
          await options.onFailure(error);
        } catch {
          /* Caller-owned rollback failures never stall the drain. */
        }
      }
    }
    return failure ?? { ok: true };
  }

  function flush(): Promise<FlushResult> {
    if (draining) return draining;
    if (queued === null) return Promise.resolve({ ok: true });
    const promise = drain().finally(() => {
      if (draining === promise) draining = null;
      /* A patch enqueued during the final microtask still needs draining. */
      if (!disposed && queued !== null) void flush();
    });
    draining = promise;
    return promise;
  }

  function enqueue(patch: SettingsPatch): void {
    if (disposed) return;
    queued =
      queued === null
        ? deepMerge({}, patch as PlainObject)
        : deepMerge(queued, patch as PlainObject);
    void flush();
  }

  function pending(): boolean {
    return queued !== null || draining !== null;
  }

  function dispose(): void {
    disposed = true;
    queued = null;
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  return { enqueue, flush, pending, dispose };
}
