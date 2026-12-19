import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Locale } from "@/lib/i18n";
import type {
  LongshotApi,
  LongshotPreviewResult,
  LongshotProgress,
  LongshotStateResult,
} from "@/lib/longshot/model";

import { LongshotWindow } from "./LongshotWindow";

async function flush(times = 10): Promise<void> {
  for (let index = 0; index < times; index += 1) await Promise.resolve();
}

const URL_A = "data:image/jpeg;base64,AAAA";
const URL_B = "data:image/jpeg;base64,BBBB";

const DEFAULT_STATE: LongshotStateResult = {
  ok: true,
  width: 520,
  height: 640,
  frames: 1,
  direction: "vertical",
  stalled: false,
  done: false,
  revision: 1,
  autoscroll: false,
};

const DEFAULT_PREVIEW: LongshotPreviewResult = {
  ok: true,
  dataUrl: URL_A,
  width: 520,
  height: 640,
  frames: 1,
  direction: "vertical",
  revision: 1,
};

function createHarness(
  options: {
    stateResult?: LongshotStateResult;
    stateError?: Error;
    omitState?: boolean;
    omitPreview?: boolean;
    preview?: () => Promise<LongshotPreviewResult>;
  } = {}
) {
  const progressListeners = new Set<(payload: LongshotProgress) => void>();
  const cancelledListeners = new Set<(payload?: unknown) => void>();
  const state = vi.fn(async (): Promise<LongshotStateResult> => {
    if (options.stateError) throw options.stateError;
    return { ...(options.stateResult ?? DEFAULT_STATE) };
  });
  const preview = vi.fn(async (): Promise<LongshotPreviewResult> =>
    options.preview ? options.preview() : { ...DEFAULT_PREVIEW }
  );
  const previewReady = vi.fn(async () => ({ ok: true, shown: true }));
  const api: LongshotApi = {
    ...(options.omitState ? {} : { state }),
    ...(options.omitPreview ? {} : { preview }),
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

async function mount(harness: ReturnType<typeof createHarness>, locale: Locale = "zh") {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(<LongshotWindow api={harness.api} initialLocale={locale} />);
    await flush();
  });
  return result;
}

const originalDecode = (HTMLImageElement.prototype as { decode?: () => Promise<void> }).decode;

beforeEach(() => {
  // jsdom never decodes images; resolve decode() so the hook promotes the layer.
  Object.defineProperty(HTMLImageElement.prototype, "decode", {
    configurable: true,
    writable: true,
    value: () => Promise.resolve(),
  });
});

afterEach(() => {
  cleanup();
  Object.defineProperty(HTMLImageElement.prototype, "decode", {
    configurable: true,
    writable: true,
    value: originalDecode,
  });
  delete window.__longshotState;
  delete window.__longshotRefresh;
  document.title = "";
  document.documentElement.lang = "zh-CN";
});

describe("LongshotWindow — pure preview surface", () => {
  it("boots through longshot_state + longshot_preview, decodes on the back layer and calls previewReady once", async () => {
    const harness = createHarness();
    const onPreviewReady = harness.previewReady;
    await mount(harness);
    await waitFor(() =>
      expect(screen.getByTestId("longshot-root").dataset.hasFrame).toBe("true")
    );

    expect(harness.state).toHaveBeenCalledTimes(1);
    expect(harness.preview).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("Lexora 长截图");
    expect(document.documentElement.lang).toBe("zh-CN");

    const root = screen.getByTestId("longshot-root");
    expect(root.id).toBe("longshot-root");
    expect(root.className).toContain("longshot-root");
    const frame = screen.getByTestId("longshot-frame");
    expect(frame.id).toBe("longshot-frame");
    expect(frame.className).toContain("longshot-frame");
    expect(frame.querySelectorAll("img")).toHaveLength(2);

    const front = screen.getByTestId("longshot-image") as HTMLImageElement;
    const buffer = screen.getByTestId("longshot-image-buffer") as HTMLImageElement;
    expect(front.id).toBe("longshot-image");
    expect(buffer.id).toBe("longshot-image-buffer");
    // First frame lands on the buffer layer; the first <img> stays hidden.
    expect(buffer.classList.contains("is-front")).toBe(true);
    expect(buffer.hidden).toBe(false);
    expect(buffer.getAttribute("src")).toBe(URL_A);
    expect(buffer.getAttribute("draggable")).toBe("false");
    expect(buffer.getAttribute("aria-hidden")).toBe("true");
    expect(front.classList.contains("is-front")).toBe(false);
    expect(front.hidden).toBe(true);
    expect(screen.queryByTestId("longshot-empty")).toBeNull();

    // Image-only surface: no controls, no status, no error banner.
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(root.querySelectorAll(".longshot-meta, .longshot-error, .longshot-toast, .longshot-card")).toHaveLength(0);
    expect(onPreviewReady).toHaveBeenCalledTimes(1);

    expect(window.__longshotState).toMatchObject({
      direction: "vertical",
      width: 520,
      height: 640,
      frames: 1,
      stalled: false,
      done: false,
      cancelled: false,
      ready: true,
      revision: 1,
      renderedRevision: 1,
      renders: 1,
      frontLayer: 1,
      stateCalls: 1,
      previewCalls: 1,
      progressEvents: 0,
      imageSrcLength: URL_A.length,
      previewShown: true,
    });
    expect(typeof window.__longshotRefresh).toBe("function");
  });

  it("swaps the double buffer to the other layer when a newer revision arrives", async () => {
    const harness = createHarness();
    await mount(harness);
    await waitFor(() =>
      expect(screen.getByTestId("longshot-root").dataset.hasFrame).toBe("true")
    );
    expect(harness.preview).toHaveBeenCalledTimes(1);

    harness.preview.mockImplementation(async () => ({
      ok: true,
      dataUrl: URL_B,
      width: 520,
      height: 980,
      frames: 2,
      direction: "vertical",
      revision: 2,
    }));
    await act(async () => {
      harness.emitProgress({
        width: 520,
        height: 980,
        frames: 2,
        revision: 2,
        stalled: false,
        autoscroll: false,
      });
    });
    await waitFor(() =>
      expect((screen.getByTestId("longshot-image") as HTMLImageElement).classList.contains("is-front")).toBe(true)
    );

    const front = screen.getByTestId("longshot-image") as HTMLImageElement;
    const buffer = screen.getByTestId("longshot-image-buffer") as HTMLImageElement;
    expect(front.hidden).toBe(false);
    expect(front.getAttribute("src")).toBe(URL_B);
    expect(front.classList.contains("is-front")).toBe(true);
    expect(buffer.classList.contains("is-front")).toBe(false);
    expect(buffer.hidden).toBe(false);
    expect(harness.preview).toHaveBeenCalledTimes(2);
    expect(harness.previewReady).toHaveBeenCalledTimes(1);
    expect(window.__longshotState).toMatchObject({
      renders: 2,
      frontLayer: 0,
      frames: 2,
      height: 980,
      revision: 2,
      renderedRevision: 2,
      progressEvents: 1,
      imageSrcLength: URL_B.length,
      previewShown: true,
    });
  });

  it("exposes the legacy __longshotRefresh hook to refresh state + preview on demand", async () => {
    const harness = createHarness();
    await mount(harness);
    await waitFor(() => expect(screen.getByTestId("longshot-root").dataset.hasFrame).toBe("true"));

    harness.state.mockImplementation(async () => ({
      ...DEFAULT_STATE,
      revision: 2,
      frames: 2,
      height: 900,
    }));
    harness.preview.mockImplementation(async () => ({
      ...DEFAULT_PREVIEW,
      revision: 2,
      frames: 2,
      height: 900,
      dataUrl: URL_B,
    }));
    await act(async () => {
      await window.__longshotRefresh?.();
      await flush();
    });
    await waitFor(() => expect(window.__longshotState?.renders).toBe(2));
    expect(harness.state).toHaveBeenCalledTimes(2);
    expect(harness.preview).toHaveBeenCalledTimes(2);
    expect((screen.getByTestId("longshot-image") as HTMLImageElement).getAttribute("src")).toBe(URL_B);
    expect(window.__longshotState?.height).toBe(900);
  });
});

describe("LongshotWindow — termination, fallback and failures", () => {
  it("longshot-cancelled locks the preview against late progress and timers", async () => {
    const harness = createHarness();
    await mount(harness);
    await waitFor(() => expect(screen.getByTestId("longshot-root").dataset.hasFrame).toBe("true"));

    await act(async () => {
      harness.emitCancelled();
      await flush();
    });
    expect(window.__longshotState?.cancelled).toBe(true);

    await act(async () => {
      harness.emitProgress({ width: 600, height: 2000, frames: 9, revision: 9 });
      await flush();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    expect(harness.preview).toHaveBeenCalledTimes(1);
    expect(harness.state).toHaveBeenCalledTimes(1);
    expect(window.__longshotState).toMatchObject({
      cancelled: true,
      frames: 1,
      width: 520,
      progressEvents: 0,
      renders: 1,
    });

    await act(async () => {
      harness.emitCancelled();
    });
    expect(window.__longshotState?.cancelled).toBe(true);
  });

  it("treats state.done (size limit reached) as terminal and never fetches a preview", async () => {
    const harness = createHarness({ stateResult: { ...DEFAULT_STATE, done: true } });
    await mount(harness);
    await waitFor(() => expect(window.__longshotState?.ready).toBe(true));
    await act(async () => {
      await flush();
    });

    expect(harness.state).toHaveBeenCalledTimes(1);
    expect(harness.preview).not.toHaveBeenCalled();
    expect(harness.previewReady).not.toHaveBeenCalled();
    expect(screen.getByTestId("longshot-root").dataset.hasFrame).toBe("false");
    expect(screen.getByTestId("longshot-empty").textContent).toContain("正在拼接…");
    expect(window.__longshotState).toMatchObject({ done: true, renders: 0, previewCalls: 0, previewShown: false });

    await act(async () => {
      harness.emitProgress({ width: 600, height: 2000, frames: 9, revision: 9 });
      await flush();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });
    expect(harness.state).toHaveBeenCalledTimes(1);
    expect(harness.preview).not.toHaveBeenCalled();
    expect(window.__longshotState?.frames).toBe(1);
  });

  it("keeps polling and rendering when the initial state read rejects; no error UI leaks into preview", async () => {
    const harness = createHarness({ stateError: new Error("offline") });
    await mount(harness);
    await waitFor(() => expect(screen.getByTestId("longshot-root").dataset.hasFrame).toBe("true"));

    expect(harness.state).toHaveBeenCalledTimes(1);
    expect(harness.preview).toHaveBeenCalledTimes(1);
    expect(harness.previewReady).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("longshot-root").textContent).not.toContain("offline");
    expect(screen.getByTestId("longshot-root").textContent).not.toContain("失败");
    expect(window.__longshotState?.ready).toBe(true);
  });

  it("shows the localized stitching placeholder when no preview command exists (English)", async () => {
    const harness = createHarness({ omitPreview: true });
    await mount(harness, "en");
    await waitFor(() => expect(window.__longshotState?.ready).toBe(true));
    await act(async () => {
      await flush();
    });

    expect(screen.getByTestId("longshot-empty").textContent).toContain("Stitching…");
    expect(screen.getByTestId("longshot-root").dataset.hasFrame).toBe("false");
    expect(document.title).toBe("Lexora Long Screenshot");
    expect(document.documentElement.lang).toBe("en");
    expect(harness.preview).not.toHaveBeenCalled();
    expect(window.__longshotState).toMatchObject({ renders: 0, previewCalls: 1, previewShown: false });
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("ignores preview payloads without dataUrl while still applying their dimensions", async () => {
    const harness = createHarness({
      preview: async () => ({ ok: true, dataUrl: "", width: 520, height: 700, frames: 1, revision: 1 }),
    });
    await mount(harness);
    await waitFor(() => expect(window.__longshotState?.previewCalls).toBe(1));
    await act(async () => {
      await flush();
    });
    expect(harness.previewReady).not.toHaveBeenCalled();
    expect(screen.getByTestId("longshot-root").dataset.hasFrame).toBe("false");
    expect(window.__longshotState).toMatchObject({ height: 700, renders: 0, previewShown: false });
  });
});
