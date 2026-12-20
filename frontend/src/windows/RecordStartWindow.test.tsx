import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createFakeRecordStartApi,
  flushMicrotasks,
  type FakeRecordStartHarness,
} from "@/test/record-test-utils";

import { RecordStartWindow } from "./RecordStartWindow";

async function mount(harness: FakeRecordStartHarness) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(<RecordStartWindow api={harness.api} initialLocale="zh" />);
    await flushMicrotasks();
  });
  return result;
}

async function ready() {
  await waitFor(() =>
    expect(screen.getByTestId("record-start-panel")).toHaveAttribute("data-ready", "true")
  );
}

afterEach(() => {
  cleanup();
});

describe("RecordStartWindow — boot and layout", () => {
  it("loads get_state, record_sources and record_status and renders the three configuration groups", async () => {
    const harness = createFakeRecordStartApi({
      record: {
        sourceKind: "monitor",
        sourceId: "",
        sourceLabel: "",
        fps: 24,
        resolution: "1080p",
        quality: "high",
        audioMode: "mute",
        microphoneId: "",
        countdownSecs: 5,
      },
    });
    await mount(harness);
    await ready();

    expect(harness.settings.callsOf("get_state")).toHaveLength(1);
    expect(harness.record.api.sources).toHaveBeenCalledTimes(1);
    expect(harness.record.api.status).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("Lexora 录制");
    expect(screen.getByTestId("record-start-panel")).toHaveAttribute("data-ready", "true");
    expect(screen.getByTestId("record-start-source-card")).toHaveTextContent("录制来源");
    expect(screen.getByTestId("record-start-options-card")).toHaveTextContent("录制选项");
    expect(screen.getByTestId("record-start-source-monitor")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("record-start-source-monitor")).toHaveTextContent("显示器");
    expect(screen.getByTestId("record-start-source-window")).toHaveTextContent("窗口");
    expect(screen.getByTestId("record-start-source-region")).toHaveTextContent("自由框选");

    // The saved record had no sourceId; the primary monitor is shown selected.
    expect(screen.getByTestId("record-start-monitor-monitor-0")).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(screen.getByTestId("record-start-monitor-monitor-1")).toHaveAttribute(
      "aria-checked",
      "false"
    );
    expect(screen.getByTestId("record-start-monitor-monitor-0")).toHaveTextContent("主屏");

    expect(screen.getByTestId("record-start-resolution-1080p")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByTestId("record-start-fps-24")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("record-start-quality-high")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByTestId("record-start-countdown-5")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByTestId("record-start-audio-mute")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.queryByTestId("record-start-microphone-select")).not.toBeInTheDocument();
    expect(screen.getByTestId("record-start-submit")).toHaveTextContent("开始录制");
    expect(screen.getByTestId("record-start-close")).toHaveTextContent("取消");
    expect(screen.queryByTestId("record-start-ffmpeg-warning")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-start-error")).not.toBeInTheDocument();
  });

  it("warns when FFmpeg is missing and keeps the panel usable", async () => {
    const harness = createFakeRecordStartApi();
    vi.mocked(harness.record.api.status).mockResolvedValueOnce({
      ok: true,
      ffmpegAvailable: false,
      ffmpegPath: "ffmpeg",
      error: "未找到 ffmpeg",
    });
    await mount(harness);
    await ready();
    expect(screen.getByTestId("record-start-ffmpeg-warning")).toHaveTextContent("未检测到 FFmpeg");
    expect(screen.getByTestId("record-start-submit")).not.toBeDisabled();
  });

  it("shows a load error with a retry that recovers", async () => {
    const harness = createFakeRecordStartApi();
    const realGetState = harness.api.getState;
    let attempts = 0;
    harness.api.getState = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) return { ok: false, error: "state not managed" };
      return realGetState();
    });
    await mount(harness);

    const errorState = await screen.findByTestId("record-start-load-error");
    expect(errorState).toHaveAttribute("role", "alert");
    expect(errorState).toHaveTextContent("state not managed");
    expect(screen.getByTestId("record-start-submit")).toBeDisabled();
    expect(screen.getByTestId("record-start-close")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-retry"));
      await flushMicrotasks();
    });
    await ready();
    expect(harness.api.getState).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("record-start-submit")).not.toBeDisabled();
    expect(screen.queryByTestId("record-start-load-error")).not.toBeInTheDocument();
  });
});

describe("RecordStartWindow — source, quality and audio selection", () => {
  it("switches source tabs, searches windows, marks browser tabs and records a picked region", async () => {
    const harness = createFakeRecordStartApi();
    await mount(harness);
    await ready();

    fireEvent.click(screen.getByTestId("record-start-source-window"));
    expect(await screen.findByTestId("record-start-window-101")).toBeInTheDocument();
    expect(screen.getByTestId("record-start-browser-hint")).toHaveTextContent(
      "浏览器窗口只录制当前可见的标签页。"
    );
    expect(screen.getByTestId("record-start-window-202")).toHaveTextContent("浏览器标签页");
    expect(screen.getByTestId("record-start-window-202")).toHaveAttribute("data-kind", "browser");

    fireEvent.change(screen.getByTestId("record-start-window-search"), {
      target: { value: "code" },
    });
    expect(screen.queryByTestId("record-start-window-202")).not.toBeInTheDocument();
    expect(screen.getByTestId("record-start-window-101")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("record-start-window-101"));
    expect(screen.getByTestId("record-start-window-101")).toHaveAttribute(
      "aria-selected",
      "true"
    );

    fireEvent.click(screen.getByTestId("record-start-source-region"));
    await waitFor(() =>
      expect(screen.getByTestId("record-start-region-selection")).toHaveTextContent(
        "尚未选择区域"
      )
    );
    fireEvent.click(screen.getByTestId("record-start-pick-region"));
    await waitFor(() =>
      expect(harness.record.api.beginRegionSelect).toHaveBeenCalledTimes(1)
    );
    expect(screen.getByTestId("record-start-region-selection")).toHaveTextContent(
      "尚未选择区域"
    );

    await act(async () => {
      harness.emitRegion({
        sourceId: "120,80,1280,720",
        sourceLabel: "框选区域 1280×720",
        x: 120,
        y: 80,
        width: 1280,
        height: 720,
      });
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(screen.getByTestId("record-start-region-selection")).toHaveTextContent(
        "框选区域 1280×720"
      )
    );
    expect(screen.getByTestId("record-start-region-selection")).toHaveAttribute(
      "data-selected",
      "true"
    );
    expect(screen.getByTestId("record-start-pick-region")).toHaveTextContent("重新框选");

    // Back to monitors: the primary monitor becomes the implicit selection.
    fireEvent.click(screen.getByTestId("record-start-source-monitor"));
    await waitFor(() =>
      expect(screen.getByTestId("record-start-monitor-monitor-0")).toHaveAttribute(
        "aria-checked",
        "true"
      )
    );
    fireEvent.click(screen.getByTestId("record-start-monitor-monitor-1"));
    expect(screen.getByTestId("record-start-monitor-monitor-1")).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(screen.getByTestId("record-start-monitor-monitor-0")).toHaveAttribute(
      "aria-checked",
      "false"
    );
  });

  it("saves the complete recording patch and then starts with the resolved source", async () => {
    const harness = createFakeRecordStartApi();
    const order: string[] = [];
    const realUpdate = harness.api.updateSettings;
    const realStart = harness.api.start;
    harness.api.updateSettings = vi.fn(async (patch) => {
      order.push("save");
      return realUpdate(patch);
    });
    harness.api.start = vi.fn(async (input) => {
      order.push("start");
      return realStart(input);
    });
    await mount(harness);
    await ready();

    fireEvent.click(screen.getByTestId("record-start-source-window"));
    fireEvent.click(await screen.findByTestId("record-start-window-202"));
    fireEvent.click(screen.getByTestId("record-start-resolution-720p"));
    fireEvent.click(screen.getByTestId("record-start-fps-60"));
    fireEvent.click(screen.getByTestId("record-start-quality-compact"));
    fireEvent.click(screen.getByTestId("record-start-countdown-0"));
    fireEvent.click(screen.getByTestId("record-start-audio-microphone"));
    const mic = (await screen.findByTestId(
      "record-start-microphone-select"
    )) as HTMLSelectElement;
    expect(mic).toHaveValue("");
    fireEvent.change(mic, { target: { value: "mic-usb" } });
    expect(mic).toHaveValue("mic-usb");

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-submit"));
      await flushMicrotasks();
    });
    await waitFor(() => expect(harness.api.start).toHaveBeenCalledTimes(1));

    expect(order).toEqual(["save", "start"]);
    const updates = harness.settings.callsOf("update_settings");
    expect(updates).toHaveLength(1);
    expect(updates[0].args?.patch).toEqual({
      record: {
        sourceKind: "window",
        sourceId: "202",
        sourceLabel: "设计评审 - Google Chrome",
        fps: 60,
        resolution: "720p",
        quality: "compact",
        audioMode: "microphone",
        microphoneId: "mic-usb",
        countdownSecs: 0,
      },
    });
    expect(vi.mocked(harness.api.start).mock.calls[0][0]).toEqual({
      sourceKind: "window",
      sourceId: "202",
      sourceLabel: "设计评审 - Google Chrome",
    });
    const stored = harness.settings.state.settings.record;
    expect(stored).toMatchObject({
      sourceKind: "window",
      sourceId: "202",
      fps: 60,
      resolution: "720p",
      quality: "compact",
      audioMode: "microphone",
      microphoneId: "mic-usb",
      countdownSecs: 0,
    });
    // Other preference fields are untouched by the start panel's patch.
    expect(stored?.hotkey).toBe("Alt+Shift+R");
    expect(stored?.showCursor).toBe(true);
    expect(stored?.autoFocus).toBe(true);
    expect(screen.getByTestId("record-start-submit")).not.toBeDisabled();
    expect(screen.getByTestId("record-start-submit")).toHaveTextContent("开始录制");
  });

  it("starts from the primary monitor by default and includes every panel choice in the save patch", async () => {
    const harness = createFakeRecordStartApi();
    await mount(harness);
    await ready();

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-submit"));
      await flushMicrotasks();
    });
    await waitFor(() => expect(harness.api.start).toHaveBeenCalledTimes(1));
    expect(harness.settings.callsOf("update_settings")[0].args?.patch).toEqual({
      record: {
        sourceKind: "monitor",
        sourceId: "monitor-0",
        sourceLabel: "显示器 1",
        fps: 30,
        resolution: "source",
        quality: "balanced",
        audioMode: "system",
        microphoneId: "",
        countdownSecs: 3,
      },
    });
    expect(vi.mocked(harness.api.start).mock.calls[0][0]).toEqual({
      sourceKind: "monitor",
      sourceId: "monitor-0",
      sourceLabel: "显示器 1",
    });
  });
});

describe("RecordStartWindow — validation, failures, reload and cancel", () => {
  it("validates missing window/region sources inline before saving or starting", async () => {
    const harness = createFakeRecordStartApi({
      record: { sourceKind: "window", sourceId: "", sourceLabel: "" },
    });
    await mount(harness);
    await ready();
    await waitFor(() =>
      expect(screen.getByTestId("record-start-source-window")).toHaveAttribute(
        "aria-pressed",
        "true"
      )
    );

    fireEvent.click(screen.getByTestId("record-start-submit"));
    expect(await screen.findByTestId("record-start-error")).toHaveTextContent(
      "请先选择一个窗口。"
    );
    expect(harness.settings.callsOf("update_settings")).toHaveLength(0);
    expect(harness.api.start).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("record-start-source-region"));
    fireEvent.click(screen.getByTestId("record-start-submit"));
    await waitFor(() =>
      expect(screen.getByTestId("record-start-error")).toHaveTextContent(
        "请先框选录制区域。"
      )
    );
    expect(harness.settings.callsOf("update_settings")).toHaveLength(0);
    expect(harness.api.start).not.toHaveBeenCalled();
  });

  it("surfaces save and start failures inline, keeps the panel open and re-enables submit", async () => {
    const harness = createFakeRecordStartApi();
    await mount(harness);
    await ready();
    const realUpdate = harness.api.updateSettings;
    harness.api.updateSettings = vi.fn(async () => ({ ok: false, error: "磁盘只读" }));
    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-submit"));
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(screen.getByTestId("record-start-error")).toHaveTextContent(
        "无法保存录制设置：磁盘只读"
      )
    );
    expect(harness.api.start).not.toHaveBeenCalled();
    expect(screen.getByTestId("record-start-submit")).not.toBeDisabled();

    harness.api.updateSettings = realUpdate;
    vi.mocked(harness.api.start).mockResolvedValueOnce({
      ok: false,
      error: "FFmpeg 未安装",
      hint: "请在录屏设置中指定路径",
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-submit"));
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(screen.getByTestId("record-start-error")).toHaveTextContent("FFmpeg 未安装")
    );
    expect(screen.getByTestId("record-start-error")).toHaveTextContent("请在录屏设置中指定路径");
    expect(screen.getByTestId("record-start-submit")).not.toBeDisabled();
    expect(screen.getByTestId("record-start-submit")).toHaveTextContent("开始录制");
    // The failed save was mocked before reaching the settings store; only the retry persisted.
    expect(harness.settings.callsOf("update_settings")).toHaveLength(1);
  });

  it("disables submit while a request is pending and calls record_start_close on cancel", async () => {
    const harness = createFakeRecordStartApi();
    let releaseUpdate!: (value: { ok: boolean; error?: string }) => void;
    const realUpdate = harness.api.updateSettings;
    harness.api.updateSettings = vi.fn(
      () =>
        new Promise<{ ok: boolean; error?: string }>((resolve) => {
          releaseUpdate = resolve;
        })
    );
    await mount(harness);
    await ready();

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-submit"));
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-start-submit")).toBeDisabled();
    expect(screen.getByTestId("record-start-submit")).toHaveTextContent("正在开始…");
    expect((screen.getByTestId("record-start-close") as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      releaseUpdate({ ok: false, error: "cancelled for test" });
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(screen.getByTestId("record-start-submit")).not.toBeDisabled()
    );
    harness.api.updateSettings = realUpdate;

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-close"));
      await flushMicrotasks();
    });
    expect(harness.api.close).toHaveBeenCalledTimes(1);
  });

  it("reloads state on record-start-open and selects the saved window, quality and microphone", async () => {
    const harness = createFakeRecordStartApi();
    await mount(harness);
    await ready();
    expect(harness.settings.callsOf("get_state")).toHaveLength(1);
    expect(screen.getByTestId("record-start-fps-30")).toHaveAttribute("aria-pressed", "true");

    harness.settings.setState({
      settings: {
        record: {
          sourceKind: "window",
          sourceId: "101",
          sourceLabel: "项目文档 - Visual Studio Code",
          fps: 60,
          resolution: "720p",
          quality: "compact",
          audioMode: "microphone",
          microphoneId: "mic-usb",
          countdownSecs: 0,
        },
      },
    });
    await act(async () => {
      harness.emitOpen();
      await flushMicrotasks();
    });

    await waitFor(() => expect(harness.settings.callsOf("get_state")).toHaveLength(2));
    await waitFor(() =>
      expect(screen.getByTestId("record-start-fps-60")).toHaveAttribute("aria-pressed", "true")
    );
    expect(harness.record.api.sources).toHaveBeenCalledTimes(2);
    expect(harness.record.api.status).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("record-start-resolution-720p")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByTestId("record-start-quality-compact")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByTestId("record-start-countdown-0")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByTestId("record-start-audio-microphone")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByTestId("record-start-source-window")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await waitFor(() =>
      expect(screen.getByTestId("record-start-window-101")).toHaveAttribute(
        "aria-selected",
        "true"
      )
    );
    expect(screen.getByTestId("record-start-microphone-select")).toHaveValue("mic-usb");
  });
});
