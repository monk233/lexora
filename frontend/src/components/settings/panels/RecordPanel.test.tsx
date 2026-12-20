import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettingsFormProvider } from "@/hooks/useSettingsForm";
import { I18nProvider, translate } from "@/lib/i18n";
import { createFakeSettingsApi, type FakeSettingsApi } from "@/lib/settings/fake-api";
import type { RecordSettings } from "@/lib/settings/types";
import { createFakeRecordApi, flushMicrotasks } from "@/test/record-test-utils";
import { SettingsWindow } from "@/windows/SettingsWindow";

import { RecordPanel } from "./RecordPanel";

const zh = (key: string, params?: Record<string, string | number>) =>
  translate("zh", key, params);

function renderPanel(options: { record?: Partial<RecordSettings> } = {}) {
  const harness = createFakeRecordApi();
  const settingsApi = createFakeSettingsApi(
    options.record ? { state: { settings: { record: options.record } } } : {}
  );
  render(
    <SettingsFormProvider api={settingsApi}>
      <I18nProvider locale="zh">
        <RecordPanel api={harness.api} />
      </I18nProvider>
    </SettingsFormProvider>
  );
  return { harness, settingsApi };
}

function lastRecordPatch(api: FakeSettingsApi): Record<string, unknown> | undefined {
  const calls = api.callsOf("update_settings");
  if (calls.length === 0) return undefined;
  const patch = calls[calls.length - 1].args?.patch as Record<string, unknown> | undefined;
  return patch?.record as Record<string, unknown> | undefined;
}

async function waitRecordPatch(api: FakeSettingsApi, expected: Record<string, unknown>) {
  await waitFor(() => expect(lastRecordPatch(api)).toEqual(expect.objectContaining(expected)));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RecordPanel — source selection", () => {
  it("renders the hero, FFmpeg state and monitors, then saves monitor/window/region choices", async () => {
    const { harness, settingsApi } = renderPanel();
    await screen.findByTestId("record-panel");
    const primary = await screen.findByTestId("record-monitor-monitor-0");

    expect(screen.getByTestId("record-start")).toHaveTextContent(zh("settings.record.start"));
    expect(screen.getByTestId("record-ffmpeg-badge")).toHaveTextContent("FFmpeg 可用");
    expect(screen.getByTestId("record-hero-state")).toHaveTextContent("等待开始");
    expect(screen.getByTestId("record-ffmpeg-status")).toHaveAttribute("data-state", "available");
    expect(screen.getByTestId("record-ffmpeg-status")).toHaveTextContent(
      "C:\\tools\\ffmpeg\\bin\\ffmpeg.exe"
    );
    expect(primary).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("record-monitor-monitor-1")).toHaveAttribute("aria-checked", "false");
    expect(harness.api.status).toHaveBeenCalledTimes(1);
    expect(harness.api.sources).toHaveBeenCalledTimes(1);
    expect(harness.api.state).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("record-monitor-monitor-1"));
    await waitRecordPatch(settingsApi, {
      sourceKind: "monitor",
      sourceId: "monitor-1",
      sourceLabel: "DELL U2720Q",
    });
    expect(screen.getByTestId("record-monitor-monitor-1")).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByTestId("record-source-window"));
    await waitRecordPatch(settingsApi, { sourceKind: "window", sourceId: "", sourceLabel: "" });
    expect(await screen.findByTestId("record-window-202")).toHaveTextContent("浏览器标签页");
    expect(screen.getByTestId("record-browser-hint")).toHaveTextContent("当前可见的标签页");
    expect(screen.getByTestId("record-window-101")).toHaveTextContent("Visual Studio Code");

    fireEvent.change(screen.getByTestId("record-window-search"), { target: { value: "code" } });
    expect(screen.queryByTestId("record-window-202")).not.toBeInTheDocument();
    expect(screen.getByTestId("record-window-101")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("record-window-101"));
    await waitRecordPatch(settingsApi, {
      sourceKind: "window",
      sourceId: "101",
      sourceLabel: "项目文档 - Visual Studio Code",
    });
    expect(screen.getByTestId("record-window-101")).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByTestId("record-source-region"));
    await waitRecordPatch(settingsApi, { sourceKind: "region", sourceId: "", sourceLabel: "" });
    expect(screen.getByTestId("record-region-selection")).toHaveTextContent(
      zh("settings.record.source.region.none")
    );
    fireEvent.click(screen.getByTestId("record-pick-region"));
    await waitFor(() => expect(harness.api.beginRegionSelect).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("record-region-hint")).toHaveTextContent(
      zh("settings.record.source.region.picking")
    );

    await act(async () => {
      harness.emitRegion({
        sourceId: "region:120,80,800,600",
        sourceLabel: "区域 800×600",
        x: 120,
        y: 80,
        width: 800,
        height: 600,
      });
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(screen.getByTestId("record-region-selection")).toHaveTextContent("区域 800×600")
    );
    expect(screen.getByTestId("record-region-size")).toHaveTextContent("800 × 600");
    expect(screen.getByTestId("record-pick-region")).toHaveTextContent(
      zh("settings.record.source.region.repick")
    );
    expect(screen.queryByTestId("record-region-hint")).not.toBeInTheDocument();
  });

  it("shows a retryable source error when record_sources fails", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.sources)
      .mockResolvedValueOnce({
        ok: false,
        monitors: [],
        windows: [],
        microphones: [],
        outputs: [],
        error: "枚举失败",
      })
      .mockResolvedValueOnce({
        ok: true,
        monitors: [
          { id: "monitor-0", name: "主显示器", width: 1920, height: 1080, primary: true },
        ],
        windows: [],
        microphones: [],
        outputs: [],
      });
    const settingsApi = createFakeSettingsApi();
    render(
      <SettingsFormProvider api={settingsApi}>
        <I18nProvider locale="zh">
          <RecordPanel api={harness.api} />
        </I18nProvider>
      </SettingsFormProvider>
    );
    await screen.findByTestId("record-panel");
    expect(await screen.findByTestId("record-sources-error")).toHaveTextContent("枚举失败");
    fireEvent.click(screen.getByTestId("record-sources-retry"));
    expect(await screen.findByTestId("record-monitor-monitor-0")).toHaveTextContent("主显示器");
    expect(harness.api.sources).toHaveBeenCalledTimes(2);
  });
});

describe("RecordPanel — autosaved options", () => {
  it("saves quality, audio, focus, FFmpeg path and folder changes", async () => {
    const { harness, settingsApi } = renderPanel();
    await screen.findByTestId("record-panel");
    await screen.findByTestId("record-monitor-monitor-0");

    fireEvent.click(screen.getByTestId("record-resolution-720p"));
    await waitRecordPatch(settingsApi, { resolution: "720p" });

    fireEvent.click(screen.getByTestId("record-fps-60"));
    await waitRecordPatch(settingsApi, { fps: 60 });

    fireEvent.click(screen.getByTestId("record-quality-high"));
    await waitRecordPatch(settingsApi, { quality: "high" });
    expect(screen.getByTestId("record-quality-hint")).toHaveTextContent("码率最高");

    fireEvent.click(screen.getByTestId("record-countdown-5"));
    await waitRecordPatch(settingsApi, { countdownSecs: 5 });

    fireEvent.click(screen.getByTestId("record-audio-microphone"));
    await waitRecordPatch(settingsApi, { audioMode: "microphone" });
    const microphoneSelect = (await screen.findByTestId(
      "record-microphone-select"
    )) as HTMLSelectElement;
    expect(screen.getByTestId("record-audio-hint")).toHaveTextContent("通过所选麦克风");
    fireEvent.change(microphoneSelect, { target: { value: "mic-usb" } });
    await waitRecordPatch(settingsApi, { audioMode: "microphone", microphoneId: "mic-usb" });
    expect(microphoneSelect.value).toBe("mic-usb");

    fireEvent.click(screen.getByTestId("record-audio-system"));
    await waitRecordPatch(settingsApi, { audioMode: "system" });

    // Auto focus defaults to on (mirrors the Rust schema); toggling off saves false.
    expect(screen.getByTestId("record-focus-hint")).not.toHaveTextContent(
      zh("settings.record.focus.pendingHint")
    );
    fireEvent.click(screen.getByTestId("record-auto-focus"));
    await waitRecordPatch(settingsApi, { autoFocus: false });
    expect(screen.getByTestId("record-focus-hint")).toHaveTextContent(
      zh("settings.record.focus.pendingHint")
    );
    fireEvent.click(screen.getByTestId("record-auto-focus"));
    await waitRecordPatch(settingsApi, { autoFocus: true });
    expect(screen.getByTestId("record-focus-hint")).not.toHaveTextContent(
      zh("settings.record.focus.pendingHint")
    );
    fireEvent.click(screen.getByTestId("record-focus-strength-strong"));
    await waitRecordPatch(settingsApi, { focusStrength: "strong" });
    expect(screen.getByTestId("record-focus-hint")).toHaveTextContent("1.48×");

    fireEvent.click(screen.getByTestId("record-show-cursor"));
    await waitRecordPatch(settingsApi, { showCursor: false });

    const ffmpeg = screen.getByTestId("record-ffmpeg-path") as HTMLInputElement;
    fireEvent.change(ffmpeg, { target: { value: "D:\\tools\\ffmpeg.exe" } });
    fireEvent.blur(ffmpeg);
    await waitRecordPatch(settingsApi, { ffmpegPath: "D:\\tools\\ffmpeg.exe" });
    await waitFor(() => expect(harness.api.status).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByTestId("record-choose-dir"));
    await waitFor(() =>
      expect(harness.api.chooseDir).toHaveBeenCalledWith("C:\\Users\\test\\Videos\\Lexora")
    );
    await waitRecordPatch(settingsApi, { outputDir: "D:\\Recordings" });
    await waitFor(() =>
      expect(screen.getByTestId("record-output-dir")).toHaveValue("D:\\Recordings")
    );
    fireEvent.click(screen.getByTestId("record-open-folder"));
    await waitFor(() =>
      expect(harness.api.openFolder).toHaveBeenCalledWith("D:\\Recordings")
    );
  });
});

describe("RecordPanel — start / stop commands", () => {
  it("starts from the primary monitor, flushes the queue first, surfaces failures and stops again", async () => {
    const { harness, settingsApi } = renderPanel({ record: { countdownSecs: 0 } });
    await screen.findByTestId("record-monitor-monitor-0");

    vi.mocked(harness.api.start).mockResolvedValueOnce({
      ok: false,
      error: "FFmpeg 未安装",
      hint: "请在设置中指定路径",
    });
    fireEvent.click(screen.getByTestId("record-start"));
    await waitFor(() => expect(harness.api.start).toHaveBeenCalledTimes(1));
    expect(vi.mocked(harness.api.start).mock.calls[0][0]).toEqual({
      sourceKind: "monitor",
      sourceId: "monitor-0",
      sourceLabel: "显示器 1",
    });
    expect(await screen.findByTestId("record-start-error")).toHaveTextContent("FFmpeg 未安装");
    expect(screen.getByTestId("record-start-error")).toHaveTextContent("请在设置中指定路径");
    expect(screen.getByTestId("record-start")).toHaveTextContent(zh("settings.record.start"));

    await act(async () => {
      harness.emitState({ status: "recording", elapsedMs: 4200, sourceLabel: "显示器 1" });
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(screen.getByTestId("record-start")).toHaveTextContent(zh("settings.record.stop"))
    );
    expect(screen.getByTestId("record-hero-state")).toHaveTextContent("录制中 · 00:00:04");

    fireEvent.click(screen.getByTestId("record-start"));
    await waitFor(() => expect(harness.api.stop).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("record-start")).toHaveTextContent(zh("settings.record.start"))
    );
    expect(lastRecordPatch(settingsApi)).toBeUndefined();
  });

  it("starts from a chosen window and a picked region, and validates missing sources inline", async () => {
    const { harness, settingsApi } = renderPanel({
      record: { sourceKind: "window", sourceId: "", sourceLabel: "", countdownSecs: 0 },
    });
    await screen.findByTestId("record-panel");
    expect(await screen.findByTestId("record-window-101")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("record-start"));
    expect(await screen.findByTestId("record-start-error")).toHaveTextContent(
      zh("settings.record.error.pickWindow")
    );
    expect(harness.api.start).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("record-window-101"));
    await waitRecordPatch(settingsApi, { sourceKind: "window", sourceId: "101" });
    vi.mocked(harness.api.start).mockResolvedValueOnce({ ok: true, sessionId: "win-session" });
    fireEvent.click(screen.getByTestId("record-start"));
    await waitFor(() => expect(harness.api.start).toHaveBeenCalledTimes(1));
    expect(vi.mocked(harness.api.start).mock.calls[0][0]).toEqual({
      sourceKind: "window",
      sourceId: "101",
      sourceLabel: "项目文档 - Visual Studio Code",
    });

    // Wait for the optimistic recording state, then switch to region.
    await waitFor(() =>
      expect(screen.getByTestId("record-start")).toHaveTextContent(zh("settings.record.stop"))
    );
    await act(async () => {
      harness.emitState({ status: "idle", elapsedMs: 0, sourceLabel: "" });
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(screen.getByTestId("record-start")).toHaveTextContent(zh("settings.record.start"))
    );
    fireEvent.click(screen.getByTestId("record-source-region"));
    await waitRecordPatch(settingsApi, { sourceKind: "region" });
    fireEvent.click(screen.getByTestId("record-start"));
    expect(await screen.findByTestId("record-start-error")).toHaveTextContent(
      zh("settings.record.error.pickRegion")
    );

    await act(async () => {
      harness.emitRegion({
        sourceId: "region:10,20,640,480",
        sourceLabel: "区域 640×480",
        x: 10,
        y: 20,
        width: 640,
        height: 480,
      });
      await flushMicrotasks();
    });
    await waitFor(() =>
      expect(screen.getByTestId("record-region-selection")).toHaveTextContent("区域 640×480")
    );
    fireEvent.click(screen.getByTestId("record-start"));
    await waitFor(() => expect(harness.api.start).toHaveBeenCalledTimes(2));
    expect(vi.mocked(harness.api.start).mock.calls[1][0]).toEqual({
      sourceKind: "region",
      sourceId: "region:10,20,640,480",
      sourceLabel: "区域 640×480",
    });
    expect(lastRecordPatch(settingsApi)?.sourceKind).toBe("region");
  });
});

describe("RecordPanel — hotkey and settings integration", () => {
  it("records a new shortcut through the panel recorder under unique DOM ids", async () => {
    const { settingsApi } = renderPanel();
    await screen.findByTestId("record-panel");
    const button = document.getElementById("record-panel-hotkey") as HTMLButtonElement;
    expect(button).toBeTruthy();
    expect(document.getElementById("record-panel-hotkey-restore")).toBeTruthy();
    expect(document.getElementById("record-panel-hotkey-error")).toBeTruthy();
    expect(button).toHaveTextContent("Alt + Shift + R");

    fireEvent.click(button);
    expect(button).toHaveAttribute("data-recording", "true");
    fireEvent.keyDown(window, {
      key: "k",
      code: "KeyK",
      ctrlKey: true,
      altKey: true,
      shiftKey: true,
    });
    await waitFor(() => expect(settingsApi.callsOf("record_set_hotkey")).toHaveLength(1));
    expect(settingsApi.callsOf("record_set_hotkey")[0].args).toEqual({
      shortcut: "Ctrl+Alt+Shift+K",
    });
    await waitFor(() => expect(button).toHaveTextContent("Ctrl + Alt + Shift + K"));
    expect(settingsApi.state.settings.record?.hotkey).toBe("Ctrl+Alt+Shift+K");
  });

  it("is wired into the settings navigation without duplicating recorder ids", async () => {
    const settingsApi = createFakeSettingsApi();
    render(<SettingsWindow api={settingsApi} initialLocale="zh" />);
    await screen.findByTestId("provider-online-panel");

    fireEvent.click(screen.getByTestId("nav-record"));
    expect(screen.getByTestId("record-panel")).not.toHaveAttribute("hidden");
    expect(screen.getByTestId("record-hero")).toBeInTheDocument();
    expect(screen.getByTestId("nav-record")).toHaveTextContent("录屏");
    expect(document.getElementById("workspace-title")).toHaveTextContent("录屏");

    for (const id of [
      "capture-hotkey",
      "quick-hotkey",
      "record-hotkey",
      "chat-hotkey",
      "record-panel-hotkey",
    ]) {
      expect(document.querySelectorAll(`#${id}`), id).toHaveLength(1);
    }
    expect(document.getElementById("record-hotkey")).toHaveTextContent("Alt + Shift + R");
    expect(document.getElementById("record-panel-hotkey")).toHaveTextContent("Alt + Shift + R");
  });
});
