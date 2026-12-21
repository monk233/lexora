import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createFakeRecordStartApi,
  flushMicrotasks,
  type FakeRecordStartHarness,
} from "@/test/record-test-utils";

import {
  RECORD_START_HEIGHTS,
  RecordStartWindow,
  deriveRecordAudioMode,
} from "./RecordStartWindow";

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

function lastHeight(harness: FakeRecordStartHarness): number | undefined {
  const calls = vi.mocked(harness.api.setHeight).mock.calls;
  return calls.length ? calls[calls.length - 1][0] : undefined;
}

async function openSourceMenu(harness: FakeRecordStartHarness) {
  fireEvent.click(screen.getByTestId("record-start-source-trigger"));
  await screen.findByTestId("record-start-source-menu");
  await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.sourceMenu));
}

async function openQualityMenu(harness: FakeRecordStartHarness) {
  fireEvent.click(screen.getByTestId("record-start-quality-trigger"));
  await screen.findByTestId("record-start-quality-menu");
  await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.qualityMenu));
}

afterEach(() => {
  cleanup();
});

describe("RecordStartWindow — floating capsule boot", () => {
  it("loads state and renders the compact capsule with both audio toggles on by default", async () => {
    const harness = createFakeRecordStartApi();
    await mount(harness);
    await ready();

    expect(harness.settings.callsOf("get_state")).toHaveLength(1);
    expect(harness.record.api.sources).toHaveBeenCalledTimes(1);
    expect(harness.record.api.status).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("Lexora 录制");

    const root = screen.getByTestId("record-start-panel");
    expect(root).toHaveAttribute("data-ready", "true");
    expect(root).toHaveAttribute("data-expanded", "none");
    await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.collapsed));

    const capsule = screen.getByTestId("record-start-capsule");
    expect(capsule).toHaveAttribute("role", "toolbar");
    expect(capsule).toHaveAttribute("aria-label", "Lexora 录制");

    const sourceTrigger = screen.getByTestId("record-start-source-trigger");
    expect(sourceTrigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(sourceTrigger).toHaveAttribute("aria-expanded", "false");
    expect(sourceTrigger).toHaveTextContent("显示器 1");
    expect(sourceTrigger).toHaveAttribute("aria-label", "录制来源：显示器 1");

    const qualityTrigger = screen.getByTestId("record-start-quality-trigger");
    expect(qualityTrigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(qualityTrigger).toHaveAttribute("aria-expanded", "false");
    expect(qualityTrigger).toHaveTextContent("原始 · 30");
    expect(qualityTrigger).toHaveAttribute("aria-label", "画质与帧率：原始 · 30");

    const mic = screen.getByTestId("record-start-mic");
    const volume = screen.getByTestId("record-start-volume");
    expect(mic).toHaveAttribute("aria-pressed", "true");
    expect(mic).toHaveAttribute("aria-label", "麦克风");
    expect(volume).toHaveAttribute("aria-pressed", "true");
    expect(volume).toHaveAttribute("aria-label", "系统声音");
    expect(mic.querySelector("svg")).toBeInTheDocument();
    expect(volume.querySelector("svg")).toBeInTheDocument();

    const submit = screen.getByTestId("record-start-submit");
    expect(submit).toHaveAttribute("aria-label", "开始录制");
    expect(submit).toHaveAttribute("title", "开始录制");
    expect(submit).not.toBeDisabled();
    // Icon-only primary action: no visible text label.
    expect(submit.textContent).toBe("");

    const close = screen.getByTestId("record-start-close");
    expect(close).toHaveAttribute("aria-label", "关闭");
    expect(close.textContent).toBe("");

    // Only the capsule is painted initially: no menus, no audio dropdown, no pills.
    expect(screen.queryByTestId("record-start-source-menu")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-start-quality-menu")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-start-error")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-start-load-error")).not.toBeInTheDocument();
    for (const removed of [
      "record-start-audio-system",
      "record-start-audio-microphone",
      "record-start-audio-mute",
      "record-start-microphone-select",
      "record-start-microphone-row",
      "record-start-ffmpeg-warning",
      "record-start-source-card",
      "record-start-options-card",
      "record-start-ashen",
    ]) {
      expect(screen.queryByTestId(removed), removed).not.toBeInTheDocument();
    }
  });

  it("derives the legacy audioMode from both independent toggles", () => {
    expect(deriveRecordAudioMode(true, true)).toBe("system");
    expect(deriveRecordAudioMode(false, true)).toBe("system");
    expect(deriveRecordAudioMode(true, false)).toBe("microphone");
    expect(deriveRecordAudioMode(false, false)).toBe("mute");
  });

  it("shows a load error pill with a retry that recovers", async () => {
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
    expect(screen.getByTestId("record-start-panel")).toHaveAttribute("data-ready", "false");
    expect(screen.getByTestId("record-start-submit")).toBeDisabled();
    expect(screen.getByTestId("record-start-mic")).toBeDisabled();
    expect(screen.getByTestId("record-start-close")).toBeInTheDocument();
    await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.bubble));

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-retry"));
      await flushMicrotasks();
    });
    await ready();
    expect(harness.api.getState).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("record-start-load-error")).not.toBeInTheDocument();
    expect(screen.getByTestId("record-start-submit")).not.toBeDisabled();
    await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.collapsed));
  });
});

describe("RecordStartWindow — popover sizing and dismissal", () => {
  it("resizes the native window for the source/quality popovers and folds back to 72", async () => {
    const harness = createFakeRecordStartApi();
    await mount(harness);
    await ready();
    await waitFor(() => expect(lastHeight(harness)).toBe(72));

    await openSourceMenu(harness);
    expect(screen.getByTestId("record-start-source-trigger")).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    expect(screen.getByTestId("record-start-panel")).toHaveAttribute("data-expanded", "source");
    expect(screen.queryByTestId("record-start-quality-menu")).not.toBeInTheDocument();

    // Clicking the same trigger folds the popover and restores the capsule height.
    fireEvent.click(screen.getByTestId("record-start-source-trigger"));
    await waitFor(() =>
      expect(screen.queryByTestId("record-start-source-menu")).not.toBeInTheDocument()
    );
    expect(screen.getByTestId("record-start-source-trigger")).toHaveAttribute(
      "aria-expanded",
      "false"
    );
    await waitFor(() => expect(lastHeight(harness)).toBe(72));

    await openQualityMenu(harness);
    for (const id of [
      "record-start-resolution-source",
      "record-start-fps-30",
      "record-start-quality-balanced",
      "record-start-countdown-3",
    ]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(screen.queryByTestId("record-start-source-menu")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-start-audio-system")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("record-start-quality-trigger"));
    await waitFor(() =>
      expect(screen.queryByTestId("record-start-quality-menu")).not.toBeInTheDocument()
    );
    await waitFor(() => expect(lastHeight(harness)).toBe(72));

    // Clicking the transparent area around the capsule closes an open popover.
    await openSourceMenu(harness);
    fireEvent.click(screen.getByTestId("record-start-panel"));
    await waitFor(() =>
      expect(screen.queryByTestId("record-start-source-menu")).not.toBeInTheDocument()
    );
    await waitFor(() => expect(lastHeight(harness)).toBe(72));
    expect(harness.api.close).not.toHaveBeenCalled();

    // Esc closes the popover first, then falls back to record_start_close.
    await openQualityMenu(harness);
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    await waitFor(() =>
      expect(screen.queryByTestId("record-start-quality-menu")).not.toBeInTheDocument()
    );
    await waitFor(() => expect(lastHeight(harness)).toBe(72));
    expect(harness.api.close).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(harness.api.close).toHaveBeenCalledTimes(1));

    // The minimal close icon is the other way to call record_start_close.
    fireEvent.click(screen.getByTestId("record-start-close"));
    await waitFor(() => expect(harness.api.close).toHaveBeenCalledTimes(2));
  });
});

describe("RecordStartWindow — source and region selection", () => {
  it("picks displays/windows, marks browser tabs and adopts a picked region", async () => {
    const harness = createFakeRecordStartApi();
    await mount(harness);
    await ready();

    await openSourceMenu(harness);
    const primary = screen.getByTestId("record-start-monitor-monitor-0");
    expect(primary).toHaveAttribute("aria-checked", "true");
    expect(primary).toHaveTextContent("主屏");
    expect(screen.getByTestId("record-start-monitor-monitor-1")).toHaveAttribute(
      "aria-checked",
      "false"
    );

    // Picking a display updates the trigger summary and closes the popover.
    fireEvent.click(screen.getByTestId("record-start-monitor-monitor-1"));
    await waitFor(() =>
      expect(screen.queryByTestId("record-start-source-menu")).not.toBeInTheDocument()
    );
    expect(screen.getByTestId("record-start-source-trigger")).toHaveTextContent("DELL U2720Q");
    expect(screen.getByTestId("record-start-source-trigger")).toHaveAttribute(
      "aria-label",
      "录制来源：DELL U2720Q"
    );
    await waitFor(() => expect(lastHeight(harness)).toBe(72));
    expect(harness.api.close).not.toHaveBeenCalled();

    await openSourceMenu(harness);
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
    await waitFor(() =>
      expect(screen.queryByTestId("record-start-source-menu")).not.toBeInTheDocument()
    );
    expect(screen.getByTestId("record-start-source-trigger")).toHaveTextContent(
      "项目文档 - Visual Studio Code"
    );
    await waitFor(() => expect(lastHeight(harness)).toBe(72));

    // Region: the popover stays open while the overlay is active, then closes
    // when record-region-selected arrives and the chosen area is applied.
    await openSourceMenu(harness);
    fireEvent.click(screen.getByTestId("record-start-source-region"));
    // Clicking the free-region tab immediately opens the desktop picker.
    await waitFor(() =>
      expect(harness.record.api.beginRegionSelect).toHaveBeenCalledTimes(1)
    );
    await waitFor(() =>
      expect(screen.getByTestId("record-start-region-selection")).toHaveTextContent(
        "尚未选择区域"
      )
    );
    expect(screen.getByTestId("record-start-source-menu")).toBeInTheDocument();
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
      expect(screen.queryByTestId("record-start-source-menu")).not.toBeInTheDocument()
    );
    const sourceTrigger = screen.getByTestId("record-start-source-trigger");
    expect(sourceTrigger).toHaveTextContent("框选区域 1280×720");
    expect(sourceTrigger).toHaveAttribute("aria-label", "录制来源：框选区域 1280×720");
    await waitFor(() => expect(lastHeight(harness)).toBe(72));

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-submit"));
      await flushMicrotasks();
    });
    await waitFor(() => expect(harness.api.start).toHaveBeenCalledTimes(1));
    expect(harness.settings.callsOf("update_settings")[0].args?.patch).toEqual({
      record: {
        sourceKind: "region",
        sourceId: "120,80,1280,720",
        sourceLabel: "框选区域 1280×720",
        fps: 30,
        resolution: "source",
        quality: "balanced",
        countdownSecs: 3,
        microphoneEnabled: true,
        systemAudioEnabled: true,
        audioMode: "system",
        autoFocus: true,
        focusStrength: "standard",
      },
    });
    expect(vi.mocked(harness.api.start).mock.calls[0][0]).toEqual({
      sourceKind: "region",
      sourceId: "120,80,1280,720",
      sourceLabel: "框选区域 1280×720",
    });
  });
});

describe("RecordStartWindow — quality, audio toggles and submit payload", () => {
  it("toggles both audio icons locally, then saves both booleans with the derived mute audioMode", async () => {
    const harness = createFakeRecordStartApi();
    await mount(harness);
    await ready();

    const mic = screen.getByTestId("record-start-mic");
    const volume = screen.getByTestId("record-start-volume");
    fireEvent.click(mic);
    expect(mic).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("record-start-mic")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("record-start-volume")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(volume);
    expect(screen.getByTestId("record-start-volume")).toHaveAttribute("aria-pressed", "false");

    // Toggling is local until submit.
    expect(harness.settings.callsOf("update_settings")).toHaveLength(0);
    expect(harness.api.start).not.toHaveBeenCalled();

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
        countdownSecs: 3,
        microphoneEnabled: false,
        systemAudioEnabled: false,
        audioMode: "mute",
        autoFocus: true,
        focusStrength: "standard",
      },
    });
    expect(vi.mocked(harness.api.start).mock.calls[0][0]).toEqual({
      sourceKind: "monitor",
      sourceId: "monitor-0",
      sourceLabel: "显示器 1",
    });
    const stored = harness.settings.state.settings.record;
    expect(stored).toMatchObject({
      microphoneEnabled: false,
      systemAudioEnabled: false,
      audioMode: "mute",
    });
    expect(stored?.microphoneId).toBe("");
    expect(stored?.hotkey).toBe("Alt+Q");
    expect(stored?.showCursor).toBe(true);
    expect(stored?.autoFocus).toBe(true);
  });

  it("edits resolution, fps, quality and countdown in the quality popover and submits the full patch", async () => {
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

    await openQualityMenu(harness);
    fireEvent.click(screen.getByTestId("record-start-resolution-720p"));
    expect(screen.getByTestId("record-start-resolution-720p")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    fireEvent.click(screen.getByTestId("record-start-fps-60"));
    fireEvent.click(screen.getByTestId("record-start-quality-compact"));
    fireEvent.click(screen.getByTestId("record-start-countdown-0"));

    // Choosing options keeps the popover open and updates the capsule summary live.
    expect(screen.getByTestId("record-start-quality-menu")).toBeInTheDocument();
    expect(screen.getByTestId("record-start-quality-trigger")).toHaveTextContent("720p · 60");
    await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.qualityMenu));

    fireEvent.click(screen.getByTestId("record-start-quality-trigger"));
    await waitFor(() =>
      expect(screen.queryByTestId("record-start-quality-menu")).not.toBeInTheDocument()
    );
    await waitFor(() => expect(lastHeight(harness)).toBe(72));

    // Microphone off, system audio still on → legacy audioMode stays "system".
    fireEvent.click(screen.getByTestId("record-start-mic"));
    expect(screen.getByTestId("record-start-mic")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("record-start-volume")).toHaveAttribute("aria-pressed", "true");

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
        sourceKind: "monitor",
        sourceId: "monitor-0",
        sourceLabel: "显示器 1",
        fps: 60,
        resolution: "720p",
        quality: "compact",
        countdownSecs: 0,
        microphoneEnabled: false,
        systemAudioEnabled: true,
        audioMode: "system",
        autoFocus: true,
        focusStrength: "standard",
      },
    });
    expect(vi.mocked(harness.api.start).mock.calls[0][0]).toEqual({
      sourceKind: "monitor",
      sourceId: "monitor-0",
      sourceLabel: "显示器 1",
    });
    const stored = harness.settings.state.settings.record;
    expect(stored).toMatchObject({
      fps: 60,
      resolution: "720p",
      quality: "compact",
      countdownSecs: 0,
      microphoneEnabled: false,
      systemAudioEnabled: true,
      audioMode: "system",
    });
    expect(screen.getByTestId("record-start-submit")).not.toBeDisabled();
    expect(screen.getByTestId("record-start-submit")).toHaveAttribute("aria-label", "开始录制");
    expect(screen.getByTestId("record-start-submit").textContent).toBe("");
  });
});

describe("RecordStartWindow — validation, failures, reload and cancel", () => {
  it("validates missing window/region sources inline before saving or starting", async () => {
    const harness = createFakeRecordStartApi({
      record: { sourceKind: "window", sourceId: "", sourceLabel: "" },
    });
    await mount(harness);
    await ready();
    expect(screen.getByTestId("record-start-source-trigger")).toHaveTextContent("选择窗口");

    fireEvent.click(screen.getByTestId("record-start-submit"));
    const error = await screen.findByTestId("record-start-error");
    expect(error).toHaveAttribute("role", "alert");
    expect(error).toHaveTextContent("请先选择一个窗口。");
    expect(harness.settings.callsOf("update_settings")).toHaveLength(0);
    expect(harness.api.start).not.toHaveBeenCalled();
    await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.bubble));

    // Choosing the region tab without picking an area yields the region error.
    fireEvent.click(screen.getByTestId("record-start-source-trigger"));
    await screen.findByTestId("record-start-source-menu");
    fireEvent.click(screen.getByTestId("record-start-source-region"));
    expect(screen.getByTestId("record-start-source-trigger")).toHaveTextContent("选择区域");
    fireEvent.click(screen.getByTestId("record-start-submit"));
    await waitFor(() =>
      expect(screen.queryByTestId("record-start-source-menu")).not.toBeInTheDocument()
    );
    expect(await screen.findByTestId("record-start-error")).toHaveTextContent(
      "请先框选录制区域。"
    );
    expect(harness.settings.callsOf("update_settings")).toHaveLength(0);
    expect(harness.api.start).not.toHaveBeenCalled();
    await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.bubble));

    // Clicking the transparent root dismisses the error pill; the capsule folds again.
    fireEvent.click(screen.getByTestId("record-start-panel"));
    await waitFor(() =>
      expect(screen.queryByTestId("record-start-error")).not.toBeInTheDocument()
    );
    await waitFor(() => expect(lastHeight(harness)).toBe(72));
  });

  it("surfaces save and start failures inline, keeps the capsule usable and re-enables submit", async () => {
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
    await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.bubble));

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
    expect(screen.getByTestId("record-start-submit")).toHaveAttribute("aria-label", "开始录制");
    expect(screen.getByTestId("record-start-submit").textContent).toBe("");
    expect(harness.settings.callsOf("update_settings")).toHaveLength(1);
    await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.bubble));
  });

  it("locks the capsule while submitting and calls record_start_close on cancel afterwards", async () => {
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
    const submit = screen.getByTestId("record-start-submit");
    expect(submit).toBeDisabled();
    expect(submit).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTestId("record-start-close")).toBeDisabled();
    expect(screen.getByTestId("record-start-mic")).toBeDisabled();
    expect(screen.getByTestId("record-start-volume")).toBeDisabled();
    expect(screen.getByTestId("record-start-source-trigger")).toBeDisabled();
    expect(screen.getByTestId("record-start-quality-trigger")).toBeDisabled();

    await act(async () => {
      releaseUpdate({ ok: false, error: "failed for test" });
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(screen.getByTestId("record-start-submit")).not.toBeDisabled()
    );
    expect(screen.getByTestId("record-start-close")).not.toBeDisabled();
    harness.api.updateSettings = realUpdate;

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-close"));
      await flushMicrotasks();
    });
    expect(harness.api.close).toHaveBeenCalledTimes(1);
  });

  it("reloads state on record-start-open, closes any popover and resets the height to 72", async () => {
    const harness = createFakeRecordStartApi();
    await mount(harness);
    await ready();
    expect(harness.settings.callsOf("get_state")).toHaveLength(1);

    await openQualityMenu(harness);
    expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.qualityMenu);

    harness.settings.setState({
      settings: {
        record: {
          sourceKind: "window",
          sourceId: "101",
          sourceLabel: "项目文档 - Visual Studio Code",
          fps: 60,
          resolution: "720p",
          quality: "compact",
          countdownSecs: 0,
          microphoneEnabled: false,
          systemAudioEnabled: true,
          audioMode: "system",
          microphoneId: "mic-usb",
        },
      },
    });
    await act(async () => {
      harness.emitOpen();
      await flushMicrotasks();
    });

    await waitFor(() => expect(harness.settings.callsOf("get_state")).toHaveLength(2));
    await waitFor(() =>
      expect(screen.queryByTestId("record-start-quality-menu")).not.toBeInTheDocument()
    );
    await waitFor(() => expect(lastHeight(harness)).toBe(72));
    expect(harness.record.api.sources).toHaveBeenCalledTimes(2);
    expect(harness.record.api.status).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("record-start-source-trigger")).toHaveTextContent(
      "项目文档 - Visual Studio Code"
    );
    expect(screen.getByTestId("record-start-quality-trigger")).toHaveTextContent("720p · 60");
    expect(screen.getByTestId("record-start-mic")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("record-start-volume")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("record-start-panel")).toHaveAttribute("data-expanded", "none");

    // The next submit saves the reloaded settings, keeping the saved microphoneId.
    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-submit"));
      await flushMicrotasks();
    });
    await waitFor(() => expect(harness.api.start).toHaveBeenCalledTimes(1));
    expect(harness.settings.callsOf("update_settings")[0].args?.patch).toEqual({
      record: {
        sourceKind: "window",
        sourceId: "101",
        sourceLabel: "项目文档 - Visual Studio Code",
        fps: 60,
        resolution: "720p",
        quality: "compact",
        countdownSecs: 0,
        microphoneEnabled: false,
        systemAudioEnabled: true,
        audioMode: "system",
        autoFocus: true,
        focusStrength: "standard",
      },
    });
    expect(harness.settings.state.settings.record?.microphoneId).toBe("mic-usb");
  });

  it("opens the four-mode auto-focus dropdown, grades the icon and submits the chosen mode", async () => {
    const harness = createFakeRecordStartApi();
    await mount(harness);
    await ready();
    const toggle = screen.getByTestId("record-start-autofocus");
    expect(toggle).toHaveTextContent("");
    expect(toggle).toHaveAttribute("aria-label", "跟随鼠标自动聚焦：标准");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle).toHaveAttribute("data-focus-mode", "standard");
    expect(screen.queryByTestId("record-start-focus-menu")).not.toBeInTheDocument();

    fireEvent.click(toggle);
    await waitFor(() => expect(lastHeight(harness)).toBe(RECORD_START_HEIGHTS.focusMenu));
    const menu = screen.getByTestId("record-start-focus-menu");
    const options = within(menu).getAllByRole("radio");
    expect(options.map((option) => option.textContent?.trim())).toEqual([
      "轻微",
      "标准",
      "较强",
      "关闭",
    ]);
    expect(menu).toContainElement(screen.getByTestId("record-start-focus-standard"));
    expect(screen.getByTestId("record-start-focus-standard")).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByTestId("record-start-focus-subtle"));
    expect(screen.queryByTestId("record-start-focus-menu")).not.toBeInTheDocument();
    await waitFor(() => expect(lastHeight(harness)).toBe(72));
    expect(toggle).toHaveAttribute("data-focus-mode", "subtle");
    expect(toggle).toHaveAttribute("aria-label", "跟随鼠标自动聚焦：轻微");
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(toggle.querySelector('[data-mode="subtle"] svg')).toHaveAttribute("stroke-width", "1.5");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByTestId("record-start-focus-strong"));
    expect(toggle).toHaveAttribute("data-focus-mode", "strong");
    expect(toggle).toHaveAttribute("aria-label", "跟随鼠标自动聚焦：较强");
    expect(toggle.querySelector('[data-mode="strong"] svg')).toHaveAttribute("stroke-width", "2.7");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByTestId("record-start-focus-off"));
    expect(toggle).toHaveAttribute("data-focus-mode", "off");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle).toHaveAttribute("aria-label", "跟随鼠标自动聚焦：关闭");
    expect(toggle.querySelector(".rst-focus-off-slash")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-start-submit"));
      await flushMicrotasks();
    });
    await waitFor(() => expect(harness.api.start).toHaveBeenCalledTimes(1));
    const patch = harness.settings.callsOf("update_settings")[0].args?.patch as {
      record?: { autoFocus?: boolean; focusStrength?: string };
    };
    expect(patch.record?.autoFocus).toBe(false);
    expect(patch.record?.focusStrength).toBe("strong");
    expect(harness.settings.state.settings.record?.autoFocus).toBe(false);
    expect(harness.settings.state.settings.record?.focusStrength).toBe("strong");
  });

  it("drags the floating capsule from its grip or surface but not from its controls", async () => {
    const startDragging = vi.fn(async () => undefined);
    Object.defineProperty(window, "__TAURI__", {
      configurable: true,
      writable: true,
      value: {
        window: { getCurrentWindow: () => ({ startDragging }) },
      } as unknown as Window["__TAURI__"],
    });
    try {
      const harness = createFakeRecordStartApi();
      await mount(harness);
      await ready();

      fireEvent.mouseDown(screen.getByTestId("record-start-drag"), { button: 0 });
      expect(startDragging).toHaveBeenCalledTimes(1);
      fireEvent.mouseDown(screen.getByTestId("record-start-capsule"), { button: 0 });
      expect(startDragging).toHaveBeenCalledTimes(2);
      fireEvent.mouseDown(screen.getByTestId("record-start-mic"), { button: 0 });
      expect(startDragging).toHaveBeenCalledTimes(2);
    } finally {
      delete window.__TAURI__;
    }
  });
});
