import { describe, expect, it, vi } from "vitest";

import type {
  LongshotApi,
  LongshotPreviewResult,
  LongshotProgress,
  LongshotStateResult,
} from "./model";
import {
  createLongshotPreviewController,
  PREVIEW_THROTTLE_MS,
  STATE_FALLBACK_MS,
} from "./preview-controller";

class ManualScheduler {
  now = 0;
  private nextId = 1;
  private tasks = new Map<number, { at: number; callback: () => void }>();

  setTimeout = (callback: () => void, ms: number): number => {
    const id = this.nextId++;
    this.tasks.set(id, { at: this.now + ms, callback });
    return id;
  };

  clearTimeout = (id: number): void => {
    this.tasks.delete(id);
  };

  get pending(): number {
    return this.tasks.size;
  }

  advance(ms: number): void {
    this.now += ms;
    for (;;) {
      let dueId = 0;
      let dueAt = Number.POSITIVE_INFINITY;
      for (const [id, task] of this.tasks) {
        if (task.at <= this.now && task.at < dueAt) {
          dueAt = task.at;
          dueId = id;
        }
      }
      if (!dueId) break;
      const task = this.tasks.get(dueId)!;
      this.tasks.delete(dueId);
      task.callback();
    }
  }
}

async function flush(times = 12): Promise<void> {
  for (let index = 0; index < times; index += 1) await Promise.resolve();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const STATE = {
  ok: true,
  width: 520,
  height: 640,
  frames: 1,
  direction: "vertical" as const,
  stalled: false,
  done: false,
  revision: 1,
  autoscroll: false,
};

const PREVIEW_URL = "data:image/jpeg;base64,AAAA";
const PREVIEW: LongshotPreviewResult = {
  ok: true,
  dataUrl: PREVIEW_URL,
  width: 520,
  height: 640,
  frames: 1,
  revision: 1,
  direction: "vertical",
};

function createHarness() {
  const progressListeners = new Set<(payload: LongshotProgress) => void>();
  const cancelledListeners = new Set<(payload?: unknown) => void>();
  const state = vi.fn(async (): Promise<LongshotStateResult> => ({ ...STATE }));
  const preview = vi.fn(async (): Promise<LongshotPreviewResult> => ({ ...PREVIEW }));
  const previewReady = vi.fn(async () => ({ ok: true, shown: true }));
  const onPreview = vi.fn((_dataUrl: string) => undefined);
  const api: LongshotApi = {
    state,
    preview,
    previewReady,
    onProgress: (callback) => {
      progressListeners.add(callback);
      return () => progressListeners.delete(callback);
    },
    onCancelled: (callback) => {
      cancelledListeners.add(callback);
      return () => cancelledListeners.delete(callback);
    },
  };
  return {
    api,
    state,
    preview,
    previewReady,
    onPreview,
    progressListeners,
    cancelledListeners,
    emitProgress(payload: LongshotProgress) {
      for (const listener of Array.from(progressListeners)) listener(payload);
    },
    emitCancelled() {
      for (const listener of Array.from(cancelledListeners)) listener({});
    },
  };
}

async function boot(
  harness: ReturnType<typeof createHarness>,
  options: { previewMode?: boolean } = {}
) {
  const scheduler = new ManualScheduler();
  const controller = createLongshotPreviewController({
    api: harness.api,
    previewMode: options.previewMode ?? false,
    onPreview: harness.onPreview,
    now: () => scheduler.now,
    setTimeoutFn: scheduler.setTimeout,
    clearTimeoutFn: scheduler.clearTimeout,
  });
  const stop = controller.start();
  await flush();
  return { controller, stop, scheduler };
}

describe("longshot preview controller — boot", () => {
  it("subscribes, reads state + preview, and reports previewReady once after the first paint", async () => {
    const harness = createHarness();
    harness.state.mockImplementation(async () => ({ ...STATE, revision: 3, frames: 2, height: 900 }));
    harness.preview.mockImplementation(async () => ({
      ...PREVIEW,
      revision: 3,
      frames: 2,
      height: 900,
      dataUrl: PREVIEW_URL,
    }));
    const { controller, scheduler } = await boot(harness);

    expect(harness.progressListeners.size).toBe(1);
    expect(harness.cancelledListeners.size).toBe(1);
    expect(harness.state).toHaveBeenCalledTimes(1);
    expect(harness.preview).toHaveBeenCalledTimes(1);
    expect(harness.onPreview).toHaveBeenCalledWith(PREVIEW_URL);
    expect(controller.state).toMatchObject({
      direction: "vertical",
      width: 520,
      height: 900,
      frames: 2,
      revision: 3,
      renderedRevision: 0,
      stateCalls: 1,
      previewCalls: 1,
      ready: true,
      renders: 0,
      previewShown: false,
    });

    controller.markRendered(PREVIEW_URL.length, 0, 1);
    expect(controller.state).toMatchObject({
      renders: 1,
      frontLayer: 1,
      imageSrcLength: PREVIEW_URL.length,
      renderedRevision: 3,
      previewShown: true,
    });
    expect(harness.previewReady).toHaveBeenCalledTimes(1);
    controller.markRendered(PREVIEW_URL.length, 0, 0);
    expect(controller.state.renders).toBe(2);
    expect(harness.previewReady).toHaveBeenCalledTimes(1);
    expect(scheduler.pending).toBe(1); // the 1s state fallback
    controller.dispose();
  });

  it("still fetches the preview when the state read fails, and reports ready", async () => {
    const harness = createHarness();
    harness.state.mockRejectedValueOnce(new Error("offline"));
    const { controller, scheduler } = await boot(harness);

    expect(harness.state).toHaveBeenCalledTimes(1);
    expect(harness.preview).toHaveBeenCalledTimes(1);
    expect(harness.onPreview).toHaveBeenCalledWith(PREVIEW_URL);
    expect(controller.state.ready).toBe(true);
    expect(scheduler.pending).toBe(1);
    controller.dispose();
  });

  it("degrades gracefully when legacy API methods are missing", async () => {
    const onPreview = vi.fn();
    const scheduler = new ManualScheduler();
    const controller = createLongshotPreviewController({
      api: {},
      previewMode: false,
      onPreview,
      now: () => scheduler.now,
      setTimeoutFn: scheduler.setTimeout,
      clearTimeoutFn: scheduler.clearTimeout,
    });
    const stop = controller.start();
    await flush();

    expect(controller.state.stateCalls).toBe(1);
    expect(controller.state.previewCalls).toBe(1);
    expect(controller.state.ready).toBe(true);
    expect(onPreview).not.toHaveBeenCalled();
    // markRendered without previewReady must not throw or pretend it was shown.
    controller.markRendered(10, 0, 1);
    expect(controller.state.renders).toBe(1);
    expect(controller.state.previewShown).toBe(false);
    await expect(controller.refresh()).resolves.toBeUndefined();
    expect(controller.state.previewCalls).toBe(2);
    stop();
    controller.dispose();
  });
});

describe("longshot preview controller — throttled progress", () => {
  it("coalesces progress events into one throttled preview fetch", async () => {
    const harness = createHarness();
    const { controller, scheduler } = await boot(harness);
    controller.markRendered(PREVIEW_URL.length, 0, 1);
    expect(harness.preview).toHaveBeenCalledTimes(1);

    harness.preview.mockImplementation(async () => ({
      ...PREVIEW,
      revision: 3,
      frames: 3,
      width: 500,
      height: 1000,
      dataUrl: "data:image/jpeg;base64,BBBB",
    }));

    harness.emitProgress({ width: 500, height: 800, frames: 2, revision: 2, stalled: false });
    harness.emitProgress({ width: 500, height: 1000, frames: 3, revision: 3, stalled: false });
    expect(controller.state.progressEvents).toBe(2);
    expect(controller.state.frames).toBe(3);
    expect(controller.state.revision).toBe(3);

    scheduler.advance(PREVIEW_THROTTLE_MS - 1);
    await flush();
    expect(harness.preview).toHaveBeenCalledTimes(1);

    scheduler.advance(1);
    await flush();
    expect(harness.preview).toHaveBeenCalledTimes(2);
    expect(harness.onPreview).toHaveBeenLastCalledWith("data:image/jpeg;base64,BBBB");
    // The new preview is still decoding, so the rendered revision stays at the first frame.
    expect(controller.state.renderedRevision).toBe(1);

    controller.markRendered("data:image/jpeg;base64,BBBB".length, scheduler.now, 0);
    expect(controller.state.renderedRevision).toBe(3);
    controller.dispose();
  });

  it("polls longshot_state every second and only refetches when needed", async () => {
    const harness = createHarness();
    const { controller, scheduler } = await boot(harness);
    controller.markRendered(PREVIEW_URL.length, 0, 1);
    expect(harness.state).toHaveBeenCalledTimes(1);
    expect(harness.preview).toHaveBeenCalledTimes(1);
    expect(scheduler.pending).toBe(1);

    harness.state.mockImplementation(async () => ({ ...STATE, revision: 1, frames: 1, height: 640 }));
    scheduler.advance(STATE_FALLBACK_MS - 1);
    await flush();
    expect(harness.state).toHaveBeenCalledTimes(1);

    scheduler.advance(1);
    await flush();
    expect(harness.state).toHaveBeenCalledTimes(2);
    expect(harness.preview).toHaveBeenCalledTimes(1);
    expect(scheduler.pending).toBe(1); // next fallback scheduled

    // A revision that advanced without a progress event must refetch.
    harness.state.mockImplementation(async () => ({
      ...STATE,
      revision: 2,
      frames: 2,
      height: 900,
    }));
    scheduler.advance(STATE_FALLBACK_MS);
    await flush();
    expect(harness.state).toHaveBeenCalledTimes(3);
    expect(controller.state.revision).toBe(2);
    expect(controller.state.height).toBe(900);
    // Throttled preview fetch + the next 1s fallback tick.
    expect(scheduler.pending).toBe(2);
    harness.preview.mockImplementation(async () => ({
      ...PREVIEW,
      revision: 2,
      frames: 2,
      height: 900,
      dataUrl: "data:image/jpeg;base64,CCCC",
    }));
    scheduler.advance(PREVIEW_THROTTLE_MS);
    await flush();
    expect(harness.preview).toHaveBeenCalledTimes(2);
    expect(harness.onPreview).toHaveBeenLastCalledWith("data:image/jpeg;base64,CCCC");
    controller.dispose();
  });

  it("recovers from a failed initial preview on the 1s fallback", async () => {
    const harness = createHarness();
    harness.preview.mockResolvedValueOnce({ ok: false, error: "not ready" });
    const { controller, scheduler } = await boot(harness);
    expect(harness.onPreview).not.toHaveBeenCalled();
    expect(controller.state.imageSrcLength).toBe(0);

    harness.state.mockImplementation(async () => ({
      ...STATE,
      revision: 2,
      frames: 2,
      height: 880,
    }));
    harness.preview.mockImplementation(async () => ({
      ...PREVIEW,
      revision: 2,
      frames: 2,
      height: 880,
      dataUrl: "data:image/jpeg;base64,RECOVERED",
    }));
    scheduler.advance(STATE_FALLBACK_MS);
    await flush();
    expect(harness.state).toHaveBeenCalledTimes(2);
    expect(harness.preview.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(harness.onPreview).toHaveBeenCalledWith("data:image/jpeg;base64,RECOVERED");
    expect(controller.state.revision).toBe(2);
    controller.dispose();
  });
});

describe("longshot preview controller — in-flight + termination races", () => {
  it("queues at most one follow-up while a preview fetch is in flight", async () => {
    const harness = createHarness();
    const first = deferred<LongshotPreviewResult>();
    harness.preview.mockImplementationOnce(() => first.promise);
    const { controller, scheduler } = await boot(harness);
    expect(harness.preview).toHaveBeenCalledTimes(1);

    harness.emitProgress({ width: 500, height: 800, frames: 2, revision: 2 });
    scheduler.advance(PREVIEW_THROTTLE_MS);
    await flush();
    expect(harness.preview).toHaveBeenCalledTimes(1);

    harness.emitProgress({ width: 500, height: 1000, frames: 3, revision: 3 });
    scheduler.advance(PREVIEW_THROTTLE_MS);
    await flush();
    expect(harness.preview).toHaveBeenCalledTimes(1);

    first.resolve({ ...PREVIEW, revision: 1, dataUrl: "A" });
    await flush();
    expect(harness.onPreview).toHaveBeenCalledWith("A");
    expect(harness.preview).toHaveBeenCalledTimes(1);

    harness.preview.mockImplementationOnce(async () => ({
      ...PREVIEW,
      revision: 3,
      frames: 3,
      height: 1000,
      dataUrl: "B",
    }));
    scheduler.advance(PREVIEW_THROTTLE_MS);
    await flush();
    expect(harness.preview).toHaveBeenCalledTimes(2);
    expect(harness.onPreview).toHaveBeenLastCalledWith("B");
    expect(controller.state.revision).toBe(3);
    expect(controller.state.frames).toBe(3);
    controller.dispose();
  });

  it("locks on longshot-cancelled: late events, timers and in-flight previews are dropped", async () => {
    const harness = createHarness();
    const first = deferred<LongshotPreviewResult>();
    harness.preview.mockImplementationOnce(() => first.promise);
    const { controller, scheduler } = await boot(harness);
    expect(scheduler.pending).toBeGreaterThanOrEqual(1);

    harness.emitCancelled();
    expect(controller.state.cancelled).toBe(true);
    expect(controller.isLocked()).toBe(true);
    expect(scheduler.pending).toBe(0);

    harness.emitProgress({ width: 999, height: 999, frames: 9, revision: 9 });
    scheduler.advance(PREVIEW_THROTTLE_MS + STATE_FALLBACK_MS * 2);
    await flush();
    expect(controller.state.progressEvents).toBe(0);
    expect(controller.state.width).toBe(520);
    expect(controller.state.frames).toBe(1);

    first.resolve({ ...PREVIEW, revision: 9, dataUrl: "LATE" });
    await flush();
    expect(harness.onPreview).not.toHaveBeenCalled();
    expect(controller.state.renders).toBe(0);
    expect(controller.state.imageSrcLength).toBe(0);
    expect(harness.state).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it("treats state.done (size limit reached) as terminal", async () => {
    const harness = createHarness();
    harness.state.mockImplementation(async () => ({ ...STATE, done: true }));
    const { controller, scheduler } = await boot(harness);

    expect(controller.state.done).toBe(true);
    expect(controller.isLocked()).toBe(true);
    expect(harness.state).toHaveBeenCalledTimes(1);
    expect(harness.preview).not.toHaveBeenCalled();
    expect(scheduler.pending).toBe(0);

    harness.emitProgress({ frames: 2, width: 600, height: 2000, revision: 4 });
    await flush();
    expect(controller.state.frames).toBe(1);
    expect(controller.state.progressEvents).toBe(0);
    expect(scheduler.pending).toBe(0);
    controller.dispose();
  });

  it("unsubscribes on stop and ignores everything after dispose", async () => {
    const harness = createHarness();
    const { controller, scheduler, stop } = await boot(harness);
    stop();
    expect(harness.progressListeners.size).toBe(0);
    expect(harness.cancelledListeners.size).toBe(0);
    harness.emitProgress({ frames: 2, revision: 2, width: 600, height: 1000 });
    await flush();
    expect(controller.state.frames).toBe(1);
    controller.dispose();
    expect(scheduler.pending).toBe(0);
    controller.dispose();

    const pendingState = deferred<LongshotStateResult>();
    const secondHarness = createHarness();
    secondHarness.state.mockImplementationOnce(() => pendingState.promise);
    const scheduler2 = new ManualScheduler();
    const second = createLongshotPreviewController({
      api: secondHarness.api,
      previewMode: false,
      onPreview: secondHarness.onPreview,
      setTimeoutFn: scheduler2.setTimeout,
      clearTimeoutFn: scheduler2.clearTimeout,
    });
    second.start();
    second.dispose();
    pendingState.resolve({ ...STATE });
    await flush();
    expect(secondHarness.preview).not.toHaveBeenCalled();
    expect(secondHarness.onPreview).not.toHaveBeenCalled();
    expect(second.state.ready).toBe(false);
    expect(scheduler2.pending).toBe(0);
  });
});

describe("longshot preview controller — browser preview mode", () => {
  it("always refetches on progress in preview mode, otherwise only when needed", async () => {
    const previewModeHarness = createHarness();
    previewModeHarness.preview.mockImplementation(async () => ({
      ...PREVIEW,
      revision: 1,
    }));
    const a = await boot(previewModeHarness, { previewMode: true });
    a.controller.markRendered(PREVIEW_URL.length, 0, 1);
    previewModeHarness.emitProgress({ width: 520, height: 640, frames: 1, revision: 1 });
    a.scheduler.advance(PREVIEW_THROTTLE_MS);
    await flush();
    expect(previewModeHarness.preview).toHaveBeenCalledTimes(2);
    a.controller.dispose();

    const realHarness = createHarness();
    const b = await boot(realHarness, { previewMode: false });
    b.controller.markRendered(PREVIEW_URL.length, 0, 1);
    realHarness.emitProgress({ width: 520, height: 640, frames: 1, revision: 1 });
    b.scheduler.advance(PREVIEW_THROTTLE_MS);
    await flush();
    expect(realHarness.preview).toHaveBeenCalledTimes(1);
    b.controller.dispose();
  });
});
