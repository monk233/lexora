import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createFakeRecordApi,
  flushMicrotasks,
  type FakeRecordHarness,
} from "@/test/record-test-utils";
import type { RecordRuntimeState } from "@/lib/record/types";

import { RecordBarWindow } from "./RecordBarWindow";

async function mount(harness: FakeRecordHarness) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(<RecordBarWindow api={harness.api} initialLocale="zh" />);
    await flushMicrotasks();
  });
  return result;
}

async function emit(harness: FakeRecordHarness, state: RecordRuntimeState) {
  await act(async () => {
    harness.emitState(state);
    await flushMicrotasks();
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RecordBarWindow", () => {
  it("hydrates a recording, advances the timer locally and stops through record_stop", async () => {
    vi.useFakeTimers();
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.state).mockResolvedValueOnce({
      ok: true,
      state: {
        status: "recording",
        elapsedMs: 5000,
        sourceLabel: "显示器 1",
        sessionId: "session-1",
      },
    });
    const { api } = harness;
    await mount(harness);

    expect(api.state).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("Lexora 录制控制");
    expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "recording");
    expect(screen.getByTestId("record-bar")).toHaveAttribute("role", "group");
    expect(screen.getByTestId("record-bar")).toHaveAttribute("aria-label", "录制控制条");
    expect(screen.getByTestId("record-bar-timer")).toHaveTextContent("00:00:05");
    expect(screen.getByTestId("record-bar-timer")).toHaveAccessibleName("已录制 00:00:05");
    expect(screen.getByTestId("record-bar-source")).toHaveTextContent("显示器 1");
    expect(screen.getByTestId("record-stop")).toHaveTextContent("停止");

    // The local interval keeps the timer smooth between backend ticks.
    await act(async () => {
      vi.advanceTimersByTime(1000);
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-bar-timer")).toHaveTextContent("00:00:06");
    await act(async () => {
      vi.advanceTimersByTime(250);
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-bar-timer")).toHaveTextContent("00:00:06");
    await act(async () => {
      vi.advanceTimersByTime(2000);
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-bar-timer")).toHaveTextContent("00:00:08");

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-stop"));
      await flushMicrotasks();
    });
    expect(api.stop).toHaveBeenCalledTimes(1);
    // The fake stop has no session → optimistic idle; the stop button disappears.
    expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "idle");
    expect(screen.queryByTestId("record-stop")).not.toBeInTheDocument();
  });

  it("follows record-state events through countdown, processing, finished, error and idle", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "idle");
    expect(screen.getByTestId("record-bar-status")).toHaveTextContent("等待录制");

    await emit(harness, {
      status: "countdown",
      elapsedMs: 0,
      remainingMs: 2400,
      sourceLabel: "浏览器标签页",
    });
    expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "countdown");
    expect(screen.getByTestId("record-bar-countdown")).toHaveTextContent("3");
    expect(screen.getByTestId("record-bar-status")).toHaveTextContent("即将开始录制");
    expect(screen.getByTestId("record-bar-source")).toHaveTextContent("浏览器标签页");
    expect(screen.getByTestId("record-bar-source")).toBeInTheDocument();
    // Countdown offers a cancel affordance that reuses record-stop.
    expect(screen.getByTestId("record-stop")).toHaveTextContent("取消");

    await emit(harness, {
      status: "recording",
      elapsedMs: 0,
      sourceLabel: "浏览器标签页",
      sessionId: "session-9",
    });
    expect(screen.getByTestId("record-stop")).toHaveTextContent("停止");
    expect(screen.getByTestId("record-bar-timer")).toHaveTextContent("00:00:00");

    await emit(harness, { status: "processing", elapsedMs: 4000, sourceLabel: "浏览器标签页" });
    expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "processing");
    expect(screen.getByTestId("record-bar-status")).toHaveTextContent("正在生成视频…");
    expect(screen.queryByTestId("record-stop")).not.toBeInTheDocument();

    await emit(harness, { status: "finished", elapsedMs: 4000, sourceLabel: "浏览器标签页" });
    expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "finished");
    expect(screen.getByTestId("record-bar-status")).toHaveTextContent("录制完成");
    expect(screen.getByTestId("record-bar")).toHaveTextContent("视频已保存");

    await emit(harness, {
      status: "error",
      elapsedMs: 0,
      sourceLabel: "",
      error: "编码器崩溃",
      hint: "请重试",
    });
    expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "error");
    expect(screen.getByTestId("record-bar-error")).toHaveTextContent("编码器崩溃");
    expect(screen.getByTestId("record-bar-error")).toHaveTextContent("请重试");
    expect(screen.getByTestId("record-bar-error")).toHaveAttribute("role", "alert");

    await emit(harness, { status: "idle", elapsedMs: 0, sourceLabel: "" });
    expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "idle");
    expect(screen.queryByTestId("record-stop")).not.toBeInTheDocument();
  });

  it("disables stop while the command is pending and keeps recording with an inline error on failure", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.state).mockResolvedValueOnce({
      ok: true,
      state: { status: "recording", elapsedMs: 1000, sourceLabel: "窗口" },
    });
    let resolveStop!: (value: { ok: boolean; error?: string; hint?: string }) => void;
    vi.mocked(harness.api.stop).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStop = resolve;
        })
    );
    await mount(harness);
    const button = screen.getByTestId("record-stop");

    await act(async () => {
      fireEvent.click(button);
      await flushMicrotasks();
    });
    expect(harness.api.stop).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveTextContent("正在处理…");

    await act(async () => {
      resolveStop({ ok: false, error: "停止失败", hint: "稍后重试" });
      await flushMicrotasks();
    });
    await waitFor(() => expect(button).not.toBeDisabled());
    expect(button).toHaveTextContent("停止");
    const error = screen.getByTestId("record-bar-error");
    expect(error).toHaveTextContent("停止失败");
    expect(error).toHaveTextContent("稍后重试");
    expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "recording");
  });

  it("shows a retry action when record_state fails at boot and recovers on retry", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.state)
      .mockResolvedValueOnce({ ok: false, error: "状态服务离线" })
      .mockResolvedValueOnce({
        ok: true,
        state: { status: "idle", elapsedMs: 0, sourceLabel: "" },
      });
    await mount(harness);

    expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "error");
    expect(screen.getByTestId("record-bar-error")).toHaveTextContent("状态服务离线");
    expect(screen.getByTestId("record-bar")).toHaveTextContent("无法读取录制状态");
    const retry = screen.getByTestId("record-bar-retry");
    expect(retry).toHaveTextContent("重试");

    await act(async () => {
      fireEvent.click(retry);
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(screen.getByTestId("record-bar")).toHaveAttribute("data-status", "idle")
    );
    expect(harness.api.state).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("record-bar-retry")).not.toBeInTheDocument();
  });
});
