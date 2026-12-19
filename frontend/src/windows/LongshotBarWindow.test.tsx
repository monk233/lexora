import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Locale } from "@/lib/i18n";
import type {
  LongshotApi,
  LongshotAutoscrollResult,
  LongshotDirection,
  LongshotDirectionResult,
  LongshotFinishResult,
  LongshotProgress,
  LongshotResult,
  LongshotStateResult,
} from "@/lib/longshot/model";

import { LongshotBarWindow } from "./LongshotBarWindow";

async function flush(times = 10): Promise<void> {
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

const DEFAULT_STATE: LongshotStateResult = {
  ok: true,
  width: 520,
  height: 640,
  frames: 1,
  direction: "vertical",
  autoscroll: false,
  stalled: false,
  done: false,
  revision: 1,
};

function createHarness(
  options: {
    stateResult?: LongshotStateResult | Error;
    omitState?: boolean;
    direction?: (direction: LongshotDirection) => Promise<LongshotDirectionResult>;
    autoscroll?: (enabled: boolean) => Promise<LongshotAutoscrollResult>;
    finish?: () => Promise<LongshotFinishResult>;
    cancel?: () => Promise<LongshotResult>;
  } = {}
) {
  const progressListeners = new Set<(payload: LongshotProgress) => void>();
  const state = vi.fn(async (): Promise<LongshotStateResult> => {
    const value = options.stateResult ?? DEFAULT_STATE;
    if (value instanceof Error) throw value;
    return { ...value };
  });
  const direction = vi.fn(async (value: LongshotDirection): Promise<LongshotDirectionResult> =>
    options.direction ? options.direction(value) : { ok: true, direction: value }
  );
  const autoscroll = vi.fn(async (enabled: boolean): Promise<LongshotAutoscrollResult> =>
    options.autoscroll ? options.autoscroll(enabled) : { ok: true, autoscroll: enabled }
  );
  const finish = vi.fn(async (): Promise<LongshotFinishResult> =>
    options.finish ? options.finish() : { ok: true, width: 520, height: 640, pinId: 1 }
  );
  const cancel = vi.fn(async (): Promise<LongshotResult> =>
    options.cancel ? options.cancel() : { ok: true }
  );
  const api: LongshotApi = {
    ...(options.omitState ? {} : { state }),
    direction,
    autoscroll,
    finish,
    cancel,
    onProgress: (callback) => {
      progressListeners.add(callback);
      return () => progressListeners.delete(callback);
    },
  };
  return {
    api,
    state,
    direction,
    autoscroll,
    finish,
    cancel,
    progressListeners,
    emitProgress(payload: LongshotProgress) {
      for (const listener of Array.from(progressListeners)) listener(payload);
    },
  };
}

async function mount(harness: ReturnType<typeof createHarness>, locale: Locale = "zh") {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(<LongshotBarWindow api={harness.api} initialLocale={locale} />);
    await flush();
  });
  return result;
}

async function click(testId: string) {
  await act(async () => {
    fireEvent.click(screen.getByTestId(testId));
    await flush();
  });
}

async function resolve<T>(value: T, d: { resolve: (value: T) => void }) {
  await act(async () => {
    d.resolve(value);
    await flush();
  });
}

const ALL_BUTTONS = [
  "longshot-direction-vertical",
  "longshot-direction-horizontal",
  "longshot-autoscroll",
  "longshot-cancel",
  "longshot-finish",
];

function expectDisabled(disabled: boolean) {
  for (const id of ALL_BUTTONS) {
    expect((screen.getByTestId(id) as HTMLButtonElement).disabled, id).toBe(disabled);
  }
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.documentElement.lang = "zh-CN";
  delete window.__longshotBarState;
});

describe("LongshotBarWindow — boot, layout hooks and i18n", () => {
  it("hydrates the warm-paper capsule from longshot_state in Chinese", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await mount(harness);

    expect(harness.state).toHaveBeenCalledTimes(1);
    const bar = screen.getByTestId("longshot-bar");
    expect(bar.id).toBe("ls-bar");
    expect(bar.getAttribute("role")).toBe("toolbar");
    expect(bar.getAttribute("aria-label")).toBe("长截图操作");
    expect(bar.dataset.ready).toBe("true");
    expect(bar.dataset.busy).toBe("false");
    expect(bar.dataset.done).toBe("false");
    expect(screen.getByRole("toolbar", { name: "长截图操作" })).toBe(bar);

    const status = screen.getByTestId("longshot-status");
    expect(status.id).toBe("ls-status");
    expect(status.textContent).toBe("第 1 帧 · 520 × 640");
    expect(status.getAttribute("data-tone")).toBeNull();
    expect(status.getAttribute("role")).toBeNull();

    const vertical = screen.getByTestId("longshot-direction-vertical");
    const horizontal = screen.getByTestId("longshot-direction-horizontal");
    expect(vertical.getAttribute("data-direction")).toBe("vertical");
    expect(horizontal.getAttribute("data-direction")).toBe("horizontal");
    expect(vertical.getAttribute("aria-pressed")).toBe("true");
    expect(vertical.className).toContain("is-active");
    expect(horizontal.getAttribute("aria-pressed")).toBe("false");
    expect(vertical.title).toBe("竖向滚动拼接");
    expect(horizontal.title).toBe("横向滚动拼接");

    const auto = screen.getByTestId("longshot-autoscroll");
    expect(auto.id).toBe("ls-autoscroll");
    expect(auto.getAttribute("aria-pressed")).toBe("false");
    expect(auto.className).not.toContain("is-active");
    expect(auto.title).toBe("自动滚动：程序按稳定步长滚动页面并拼接（推荐）");
    expect(screen.getByTestId("longshot-autoscroll").querySelector("#ls-autoscroll-label")?.textContent).toBe(
      "自动滚动"
    );

    const cancel = screen.getByTestId("longshot-cancel");
    const finish = screen.getByTestId("longshot-finish");
    expect(cancel.id).toBe("ls-cancel");
    expect(finish.id).toBe("ls-finish");
    expect(cancel.textContent).toBe("取消");
    expect(finish.textContent).toBe("完成");
    expect(cancel.title).toBe("取消长截图（恢复截图界面）");
    expect(finish.title).toBe("完成（复制到剪贴板并钉在桌面）");
    expectDisabled(false);

    expect(document.title).toBe("Lexora 长截图控制");
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(window.__longshotBarState).toMatchObject({
      direction: "vertical",
      frames: 1,
      width: 520,
      height: 640,
      busy: false,
      ready: true,
      done: false,
      autoscroll: false,
      progressEvents: 0,
      directionCalls: 0,
      finishCalls: 0,
      cancelCalls: 0,
      autoscrollCalls: 0,
      lastError: "",
    });
  });

  it("renders English copy while keeping the same ids and ARIA hooks", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    await mount(harness, "en");

    expect(screen.getByTestId("longshot-status").textContent).toBe("Frame 1 · 520 × 640");
    expect(screen.getByTestId("longshot-direction-vertical").textContent).toBe("Vertical");
    expect(screen.getByTestId("longshot-direction-horizontal").textContent).toBe("Horizontal");
    expect(screen.getByTestId("longshot-autoscroll").textContent).toBe("Auto scroll");
    expect(screen.getByTestId("longshot-cancel").textContent).toBe("Cancel");
    expect(screen.getByTestId("longshot-finish").textContent).toBe("Finish");
    expect(screen.getByTestId("longshot-bar").getAttribute("aria-label")).toBe("Long screenshot actions");
    expect(screen.getByTestId("longshot-status").textContent).not.toContain("第");
    expect(document.title).toBe("Lexora Long Screenshot Controls");
    expect(document.documentElement.lang).toBe("en");
  });

  it("disables every control until the boot state read settles", async () => {
    vi.useFakeTimers();
    const pending = deferred<LongshotStateResult>();
    const harness = createHarness();
    harness.state.mockImplementationOnce(() => pending.promise);
    await mount(harness);

    expect(screen.getByTestId("longshot-bar").dataset.ready).toBe("false");
    expectDisabled(true);
    expect(screen.getByTestId("longshot-status").textContent).toBe("第 1 帧 · 0 × 0");

    await resolve<LongshotStateResult>({ ...DEFAULT_STATE }, pending);
    expect(screen.getByTestId("longshot-bar").dataset.ready).toBe("true");
    expectDisabled(false);
    expect(screen.getByTestId("longshot-status").textContent).toBe("第 1 帧 · 520 × 640");
  });
});

describe("LongshotBarWindow — direction switch", () => {
  it("switches optimistically, locks while busy, syncs with progress and ignores the active side", async () => {
    vi.useFakeTimers();
    const pending = deferred<LongshotDirectionResult>();
    const harness = createHarness({ direction: () => pending.promise });
    await mount(harness);

    await click("longshot-direction-horizontal");
    expect(harness.direction).toHaveBeenCalledTimes(1);
    expect(harness.direction).toHaveBeenCalledWith("horizontal");
    expect(screen.getByTestId("longshot-direction-horizontal").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("longshot-direction-vertical").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("longshot-bar").dataset.busy).toBe("true");
    expectDisabled(true);
    expect(window.__longshotBarState).toMatchObject({
      direction: "horizontal",
      busy: true,
      directionCalls: 1,
    });

    // Commands are rejected while the shell call is in flight.
    await click("longshot-finish");
    await click("longshot-cancel");
    await click("longshot-autoscroll");
    expect(harness.finish).not.toHaveBeenCalled();
    expect(harness.cancel).not.toHaveBeenCalled();
    expect(harness.autoscroll).not.toHaveBeenCalled();

    await resolve<LongshotDirectionResult>({ ok: true, direction: "horizontal" }, pending);
    expect(screen.getByTestId("longshot-bar").dataset.busy).toBe("false");
    expectDisabled(false);
    expect(window.__longshotBarState?.busy).toBe(false);

    await act(async () => {
      harness.emitProgress({
        width: 520,
        height: 900,
        frames: 2,
        direction: "horizontal",
        revision: 2,
        stalled: false,
        autoscroll: false,
      });
      await flush();
    });
    expect(screen.getByTestId("longshot-status").textContent).toBe("第 2 帧 · 520 × 900");
    expect(screen.getByTestId("longshot-direction-horizontal").getAttribute("aria-pressed")).toBe("true");
    expect(window.__longshotBarState).toMatchObject({ frames: 2, height: 900, progressEvents: 1 });

    // Re-selecting the already active direction is a no-op.
    await click("longshot-direction-horizontal");
    expect(harness.direction).toHaveBeenCalledTimes(1);
    expect(window.__longshotBarState?.directionCalls).toBe(1);

    // Switching back resolves immediately with the default success result.
    await click("longshot-direction-vertical");
    expect(harness.direction).toHaveBeenLastCalledWith("vertical");
    expect(screen.getByTestId("longshot-direction-vertical").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("longshot-bar").dataset.busy).toBe("false");
    expect(window.__longshotBarState?.directionCalls).toBe(2);
  });

  it("rolls back a failed switch and flashes the error for 2.6s, including rejected promises", async () => {
    vi.useFakeTimers();
    const harness = createHarness({
      direction: async () => ({ ok: false, error: "方向不可用", hint: "请重试" }),
    });
    await mount(harness);

    await click("longshot-direction-horizontal");
    const horizontal = screen.getByTestId("longshot-direction-horizontal");
    const vertical = screen.getByTestId("longshot-direction-vertical");
    const status = screen.getByTestId("longshot-status");
    expect(horizontal.getAttribute("aria-pressed")).toBe("false");
    expect(vertical.getAttribute("aria-pressed")).toBe("true");
    expect(status.textContent).toBe("方向不可用：请重试");
    expect(status.getAttribute("data-tone")).toBe("error");
    expect(status.getAttribute("role")).toBe("alert");
    expect(status.title).toBe("方向不可用：请重试");
    expect(screen.getByTestId("longshot-bar").dataset.busy).toBe("false");
    expectDisabled(false);
    expect(window.__longshotBarState?.lastError).toBe("方向不可用：请重试");

    await act(async () => {
      vi.advanceTimersByTime(2600);
      await flush();
    });
    expect(status.textContent).toBe("第 1 帧 · 520 × 640");
    expect(status.getAttribute("data-tone")).toBeNull();
    expect(status.getAttribute("role")).toBeNull();
    expect(window.__longshotBarState?.lastError).toBe("");

    harness.direction.mockRejectedValueOnce(new Error("boom"));
    await click("longshot-direction-horizontal");
    expect(horizontal.getAttribute("aria-pressed")).toBe("false");
    expect(status.textContent).toBe("切换拼接方向失败：boom");
    expect(status.getAttribute("data-tone")).toBe("error");
    await act(async () => {
      vi.advanceTimersByTime(2600);
      await flush();
    });
    expect(status.textContent).toBe("第 1 帧 · 520 × 640");
  });
});

describe("LongshotBarWindow — autoscroll toggle", () => {
  it("toggles optimistically, adopts the shell result, reflects progress and updates label/title", async () => {
    vi.useFakeTimers();
    const first = deferred<LongshotAutoscrollResult>();
    let calls = 0;
    const harness = createHarness({
      autoscroll: (enabled) => {
        calls += 1;
        return calls === 1 ? first.promise : Promise.resolve({ ok: true, autoscroll: enabled });
      },
    });
    await mount(harness);
    const auto = screen.getByTestId("longshot-autoscroll") as HTMLButtonElement;
    const label = () => screen.getByTestId("longshot-autoscroll").querySelector("#ls-autoscroll-label")?.textContent;
    const status = screen.getByTestId("longshot-status");

    await click("longshot-autoscroll");
    expect(harness.autoscroll).toHaveBeenCalledWith(true);
    expect(auto.getAttribute("aria-pressed")).toBe("true");
    expect(auto.className).toContain("is-active");
    expect(auto.title).toBe("停止自动滚动");
    expect(label()).toBe("停止滚动");
    expectDisabled(true);
    expect(window.__longshotBarState).toMatchObject({ autoscroll: true, busy: true, autoscrollCalls: 1 });

    await resolve<LongshotAutoscrollResult>({ ok: true, autoscroll: true }, first);
    expect(screen.getByTestId("longshot-bar").dataset.busy).toBe("false");
    expectDisabled(false);
    expect(auto.getAttribute("aria-pressed")).toBe("true");
    expect(label()).toBe("停止滚动");
    expect(status.textContent).toBe("自动滚动中 · 第 1 帧 · 520 × 640");
    expect(status.getAttribute("data-tone")).toBeNull();

    await act(async () => {
      harness.emitProgress({
        width: 520,
        height: 1100,
        frames: 3,
        revision: 3,
        autoscroll: false,
        direction: "vertical",
        stalled: false,
      });
      await flush();
    });
    expect(auto.getAttribute("aria-pressed")).toBe("false");
    expect(auto.className).not.toContain("is-active");
    expect(auto.title).toBe("自动滚动：程序按稳定步长滚动页面并拼接（推荐）");
    expect(label()).toBe("自动滚动");
    expect(status.textContent).toBe("第 3 帧 · 520 × 1100");
    expect(window.__longshotBarState).toMatchObject({ autoscroll: false, frames: 3, height: 1100 });

    await click("longshot-autoscroll");
    expect(harness.autoscroll).toHaveBeenLastCalledWith(true);
    expect(auto.getAttribute("aria-pressed")).toBe("true");
    expect(label()).toBe("停止滚动");
    expect(status.textContent).toBe("自动滚动中 · 第 3 帧 · 520 × 1100");
    expect(window.__longshotBarState?.autoscrollCalls).toBe(2);
  });

  it("reverts on {ok:false} and on rejected calls, then restores the live readout", async () => {
    vi.useFakeTimers();
    const harness = createHarness({
      autoscroll: async () => ({ ok: false, error: "无法自动滚动", hint: "光标移入选区" }),
    });
    await mount(harness);
    const auto = screen.getByTestId("longshot-autoscroll");
    const status = screen.getByTestId("longshot-status");

    await click("longshot-autoscroll");
    expect(auto.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("longshot-bar").dataset.busy).toBe("false");
    expect(status.textContent).toBe("无法自动滚动：光标移入选区");
    expect(status.getAttribute("data-tone")).toBe("error");
    expectDisabled(false);

    await act(async () => {
      vi.advanceTimersByTime(2600);
      await flush();
    });
    expect(status.textContent).toBe("第 1 帧 · 520 × 640");

    harness.autoscroll.mockRejectedValueOnce(new Error("boom"));
    await click("longshot-autoscroll");
    expect(auto.getAttribute("aria-pressed")).toBe("false");
    expect(status.textContent).toBe("切换自动滚动失败：boom");
    expect(status.getAttribute("data-tone")).toBe("error");

    // {ok:true} without an autoscroll field adopts false, like the legacy bar.
    await act(async () => {
      vi.advanceTimersByTime(2600);
      await flush();
    });
    harness.autoscroll.mockResolvedValueOnce({ ok: true });
    await click("longshot-autoscroll");
    expect(auto.getAttribute("aria-pressed")).toBe("false");
    expect(status.textContent).toBe("第 1 帧 · 520 × 640");
    expect(window.__longshotBarState?.autoscrollCalls).toBe(3);
  });
});

describe("LongshotBarWindow — finish / cancel", () => {
  it("finish locks the bar as done, disables every control and keeps the done readout against late progress", async () => {
    vi.useFakeTimers();
    const pending = deferred<LongshotFinishResult>();
    const harness = createHarness({ finish: () => pending.promise });
    await mount(harness);

    await click("longshot-finish");
    expect(harness.finish).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("longshot-bar").dataset.busy).toBe("true");
    expectDisabled(true);
    expect(window.__longshotBarState).toMatchObject({ busy: true, finishCalls: 1, done: false });

    await resolve<LongshotFinishResult>({ ok: true, width: 520, height: 900, pinId: 7 }, pending);
    const bar = screen.getByTestId("longshot-bar");
    const status = screen.getByTestId("longshot-status");
    expect(bar.dataset.busy).toBe("false");
    expect(bar.dataset.done).toBe("true");
    expect(status.textContent).toBe("已完成，正在钉在桌面…");
    expect(status.getAttribute("data-tone")).toBeNull();
    expectDisabled(true);
    expect(window.__longshotBarState).toMatchObject({ done: true, busy: false, finishCalls: 1 });

    // Done is terminal for commands...
    await click("longshot-finish");
    await click("longshot-cancel");
    await click("longshot-direction-horizontal");
    await click("longshot-autoscroll");
    expect(harness.finish).toHaveBeenCalledTimes(1);
    expect(harness.cancel).not.toHaveBeenCalled();
    expect(harness.direction).not.toHaveBeenCalled();
    expect(harness.autoscroll).not.toHaveBeenCalled();

    // ...but progress still updates the debug snapshot; the done text wins.
    await act(async () => {
      harness.emitProgress({
        width: 520,
        height: 1400,
        frames: 5,
        revision: 5,
        autoscroll: false,
        direction: "vertical",
        stalled: false,
      });
      await flush();
    });
    expect(status.textContent).toBe("已完成，正在钉在桌面…");
    expect(window.__longshotBarState).toMatchObject({ frames: 5, height: 1400, done: true, progressEvents: 1 });
  });

  it("finish failure keeps the bar usable, flashes error+hint, then lets a retry succeed", async () => {
    vi.useFakeTimers();
    const pending = deferred<LongshotFinishResult>();
    const harness = createHarness({ finish: () => pending.promise });
    await mount(harness);
    const status = screen.getByTestId("longshot-status");

    await click("longshot-finish");
    expectDisabled(true);
    await resolve<LongshotFinishResult>({ ok: false, error: "钉图失败", hint: "请重试" }, pending);
    expect(screen.getByTestId("longshot-bar").dataset.busy).toBe("false");
    expect(screen.getByTestId("longshot-bar").dataset.done).toBe("false");
    expectDisabled(false);
    expect(status.textContent).toBe("钉图失败：请重试");
    expect(status.getAttribute("data-tone")).toBe("error");
    expect(status.getAttribute("role")).toBe("alert");
    expect(window.__longshotBarState).toMatchObject({ done: false, busy: false, finishCalls: 1 });

    await act(async () => {
      vi.advanceTimersByTime(2600);
      await flush();
    });
    expect(status.textContent).toBe("第 1 帧 · 520 × 640");

    harness.finish.mockRejectedValueOnce(new Error("boom"));
    await click("longshot-finish");
    expect(status.textContent).toBe("完成长截图失败：boom");
    expect(status.getAttribute("data-tone")).toBe("error");
    expectDisabled(false);
    expect(screen.getByTestId("longshot-bar").dataset.done).toBe("false");

    await act(async () => {
      vi.advanceTimersByTime(2600);
      await flush();
    });
    harness.finish.mockResolvedValueOnce({ ok: true, width: 520, height: 640, pinId: 9 });
    await click("longshot-finish");
    expect(screen.getByTestId("longshot-bar").dataset.done).toBe("true");
    expect(status.textContent).toBe("已完成，正在钉在桌面…");
    expectDisabled(true);
    expect(window.__longshotBarState?.finishCalls).toBe(3);
  });

  it("cancel locks as done; a rejected cancel flashes and restores the controls for retry", async () => {
    vi.useFakeTimers();
    const pending = deferred<LongshotResult>();
    const harness = createHarness({ cancel: () => pending.promise });
    await mount(harness);
    const status = screen.getByTestId("longshot-status");

    await click("longshot-cancel");
    expect(harness.cancel).toHaveBeenCalledTimes(1);
    expectDisabled(true);
    expect(screen.getByTestId("longshot-bar").dataset.busy).toBe("true");
    await resolve<LongshotResult>({ ok: true }, pending);
    expect(screen.getByTestId("longshot-cancel").id).toBe("ls-cancel");
    expect(screen.getByTestId("longshot-bar").dataset.done).toBe("true");
    expect(status.textContent).toBe("已取消长截图");
    expect(status.getAttribute("data-tone")).toBeNull();
    expectDisabled(true);
    expect(window.__longshotBarState).toMatchObject({ done: true, cancelCalls: 1 });

    cleanup();
    vi.useRealTimers();
    vi.useFakeTimers();

    const failing = createHarness();
    failing.cancel.mockRejectedValueOnce(new Error("boom"));
    await mount(failing);
    const failingStatus = screen.getByTestId("longshot-status");
    await click("longshot-cancel");
    expect(failingStatus.textContent).toBe("取消长截图失败：boom");
    expect(failingStatus.getAttribute("data-tone")).toBe("error");
    expect(screen.getByTestId("longshot-bar").dataset.done).toBe("false");
    expectDisabled(false);
    expect(failing.cancel).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(2600);
      await flush();
    });
    expect(failingStatus.textContent).toBe("第 1 帧 · 520 × 640");

    failing.cancel.mockResolvedValueOnce({ ok: true });
    await click("longshot-cancel");
    expect(failingStatus.textContent).toBe("已取消长截图");
    expect(screen.getByTestId("longshot-bar").dataset.done).toBe("true");
    expect(window.__longshotBarState?.cancelCalls).toBe(2);
  });
});

describe("LongshotBarWindow — boot failures and missing service", () => {
  it("shows a localized read error when longshot_state rejects, then recovers on the next progress tick", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ stateResult: new Error("offline") });
    await mount(harness);
    const status = screen.getByTestId("longshot-status");
    expect(screen.getByTestId("longshot-bar").dataset.ready).toBe("true");
    expect(status.textContent).toBe("读取长截图状态失败：offline");
    expect(status.getAttribute("data-tone")).toBe("error");
    expectDisabled(false);

    await act(async () => {
      harness.emitProgress({
        width: 520,
        height: 900,
        frames: 2,
        direction: "horizontal",
        revision: 2,
        autoscroll: false,
        stalled: false,
      });
      await flush();
    });
    expect(status.textContent).toBe("第 2 帧 · 520 × 900");
    expect(status.getAttribute("data-tone")).toBeNull();
    expect(screen.getByTestId("longshot-direction-horizontal").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("longshot-bar").dataset.busy).toBe("false");
  });

  it("formats {ok:false,error,hint} from boot and reports a missing service as unavailable", async () => {
    vi.useFakeTimers();
    const failing = createHarness({
      stateResult: { ok: false, error: "服务未启动", hint: "请启动" },
    });
    await mount(failing);
    expect(screen.getByTestId("longshot-status").textContent).toBe("服务未启动：请启动");
    expect(screen.getByTestId("longshot-status").getAttribute("data-tone")).toBe("error");
    cleanup();

    const missing = createHarness({ omitState: true });
    await mount(missing);
    expect(missing.state).not.toHaveBeenCalled();
    const status = screen.getByTestId("longshot-status");
    expect(status.textContent).toBe("长截图服务不可用，请重启 Lexora 后再试。");
    expect(status.getAttribute("data-tone")).toBe("error");
    expectDisabled(false);
  });

  it("treats missing autoscroll/direction/finish/cancel methods as failures instead of throwing", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    delete harness.api.autoscroll;
    delete harness.api.direction;
    delete harness.api.finish;
    delete harness.api.cancel;
    await mount(harness);
    const status = screen.getByTestId("longshot-status");

    await click("longshot-autoscroll");
    expect(status.textContent).toBe("切换自动滚动失败：长截图服务不可用，请重启 Lexora 后再试。");
    expect(status.getAttribute("data-tone")).toBe("error");

    await click("longshot-direction-horizontal");
    expect(screen.getByTestId("longshot-direction-horizontal").getAttribute("aria-pressed")).toBe("false");
    expect(status.textContent).toBe("切换拼接方向失败：长截图服务不可用，请重启 Lexora 后再试。");

    await click("longshot-finish");
    expect(screen.getByTestId("longshot-bar").dataset.done).toBe("false");
    expect(status.textContent).toBe("长截图服务不可用，请重启 Lexora 后再试。");
    expectDisabled(false);
  });
});
