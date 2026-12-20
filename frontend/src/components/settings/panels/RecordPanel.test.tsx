import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettingsFormProvider } from "@/hooks/useSettingsForm";
import { I18nProvider, translate } from "@/lib/i18n";
import { createFakeSettingsApi, type FakeSettingsApi } from "@/lib/settings/fake-api";
import type { RecordSettings } from "@/lib/settings/types";
import {
  createFakeRecordApi,
  flushMicrotasks,
  type FakeRecordHarness,
} from "@/test/record-test-utils";
import { SettingsWindow } from "@/windows/SettingsWindow";

import { RecordPanel } from "./RecordPanel";

const zh = (key: string, params?: Record<string, string | number>) =>
  translate("zh", key, params);

function renderPanel(
  options: { record?: Partial<RecordSettings>; harness?: FakeRecordHarness } = {}
) {
  const harness = options.harness ?? createFakeRecordApi();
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

async function emit(harness: FakeRecordHarness, state: Parameters<FakeRecordHarness["emitState"]>[0]) {
  await act(async () => {
    harness.emitState(state);
    await flushMicrotasks();
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("RecordPanel — slim hero and start-panel hand-off", () => {
  it("keeps only the slim hero/preferences/encoding/hotkey cards and opens record-start via record_open_start", async () => {
    const { harness, settingsApi } = renderPanel();
    const panel = await screen.findByTestId("record-panel");
    expect(panel).toBeTruthy();
    await waitFor(() => expect(harness.api.status).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("record-ffmpeg-status")).toHaveAttribute("data-state", "available")
    );

    // The hero and kept hooks.
    expect(screen.getByTestId("record-hero")).toBeInTheDocument();
    expect(screen.getByTestId("record-start")).toHaveTextContent("开始录制");
    expect(screen.getByTestId("record-ffmpeg-badge")).toHaveTextContent("FFmpeg 可用");
    expect(screen.getByTestId("record-hotkey-chip")).toHaveTextContent("Alt + Shift + R");
    expect(screen.getByTestId("record-focus-card")).toBeInTheDocument();
    expect(screen.getByTestId("record-encoding-card")).toBeInTheDocument();
    expect(screen.getByTestId("record-hotkey-card")).toBeInTheDocument();
    expect(screen.getByTestId("record-output-dir")).toBeInTheDocument();
    expect(screen.getByTestId("record-choose-dir")).toBeInTheDocument();
    expect(screen.getByTestId("record-open-folder")).toBeInTheDocument();
    expect(screen.getByTestId("record-ffmpeg-path")).toBeInTheDocument();
    expect(screen.getByTestId("record-ffmpeg-check")).toBeInTheDocument();

    // The source / quality / audio UI moved to record-start and is gone here.
    for (const old of [
      "record-source-monitor",
      "record-source-window",
      "record-source-region",
      "record-window-search",
      "record-pick-region",
      "record-resolution-720p",
      "record-fps-60",
      "record-quality-high",
      "record-countdown-5",
      "record-audio-system",
      "record-microphone-select",
    ]) {
      expect(screen.queryByTestId(old), old).not.toBeInTheDocument();
    }
    expect(harness.api.sources).not.toHaveBeenCalled();
    expect(harness.api.state).toHaveBeenCalledTimes(1);

    // Hero opens the dedicated start window; it never calls record_start itself.
    fireEvent.click(screen.getByTestId("record-start"));
    await waitFor(() => expect(harness.api.openStart).toHaveBeenCalledTimes(1));
    expect(harness.api.start).not.toHaveBeenCalled();
    expect(harness.api.openStart).toHaveBeenCalledWith();
    await waitFor(() =>
      expect(screen.getByTestId("record-start")).toHaveTextContent("开始录制")
    );
    // Opening the start window is a read of backend state, not a settings write.
    expect(settingsApi.callsOf("update_settings")).toHaveLength(0);

    // Failures surface inline and leave the hero usable for a retry.
    vi.mocked(harness.api.openStart).mockResolvedValueOnce({
      ok: false,
      error: "当前正在录制或处理中。",
      hint: "请先停止当前录制。",
    });
    fireEvent.click(screen.getByTestId("record-start"));
    const error = await screen.findByTestId("record-start-error");
    expect(error).toHaveAttribute("role", "alert");
    expect(error).toHaveTextContent("当前正在录制或处理中。");
    expect(error).toHaveTextContent("请先停止当前录制。");
    expect(screen.getByTestId("record-start")).not.toBeDisabled();
    expect(harness.api.openStart).toHaveBeenCalledTimes(2);
  });

  it("shows a compact live pill and disables the hero action while recording or processing", async () => {
    const { harness } = renderPanel();
    await screen.findByTestId("record-hero");
    expect(screen.queryByTestId("record-hero-state")).not.toBeInTheDocument();

    await emit(harness, { status: "recording", elapsedMs: 1200, sourceLabel: "显示器 1" });
    const pill = screen.getByTestId("record-hero-state");
    expect(pill).toHaveTextContent("录制中");
    expect(pill).toHaveAttribute("role", "status");
    expect(screen.getByTestId("record-start")).toBeDisabled();
    fireEvent.click(screen.getByTestId("record-start"));
    expect(harness.api.openStart).not.toHaveBeenCalled();

    await emit(harness, { status: "countdown", elapsedMs: 0, remainingMs: 1500, sourceLabel: "显示器 1" });
    expect(screen.getByTestId("record-hero-state")).toHaveTextContent("即将开始");
    expect(screen.getByTestId("record-start")).toBeDisabled();

    await emit(harness, { status: "processing", elapsedMs: 0, sourceLabel: "显示器 1" });
    expect(screen.getByTestId("record-hero-state")).toHaveTextContent("正在生成视频…");
    expect(screen.getByTestId("record-start")).toBeDisabled();

    await emit(harness, { status: "idle", elapsedMs: 0, sourceLabel: "" });
    expect(screen.queryByTestId("record-hero-state")).not.toBeInTheDocument();
    expect(screen.getByTestId("record-start")).not.toBeDisabled();
  });

  it("reports a missing FFmpeg with the existing badge/status hooks", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.status).mockResolvedValue({
      ok: true,
      ffmpegAvailable: false,
      ffmpegPath: "ffmpeg",
      error: "未在 PATH 中找到 ffmpeg",
    });
    renderPanel({ harness });
    await screen.findByTestId("record-hero");
    await waitFor(() =>
      expect(screen.getByTestId("record-ffmpeg-status")).toHaveAttribute("data-state", "missing")
    );
    expect(screen.getByTestId("record-ffmpeg-badge")).toHaveTextContent("未检测到 FFmpeg");
    expect(screen.getByTestId("record-ffmpeg-status")).toHaveTextContent("未检测到 FFmpeg");
  });
});

describe("RecordPanel — autosaved preferences and encoding", () => {
  it("saves focus preferences, output folder and FFmpeg path through update_settings", async () => {
    const { harness, settingsApi } = renderPanel();
    await screen.findByTestId("record-panel");
    await waitFor(() => expect(harness.api.status).toHaveBeenCalledTimes(1));

    // Rust + fake default: autoFocus true, showCursor true, focusStrength standard.
    const autoFocus = screen.getByTestId("record-auto-focus");
    expect(autoFocus).toHaveAttribute("aria-checked", "true");
    fireEvent.click(autoFocus);
    await waitRecordPatch(settingsApi, { autoFocus: false });
    expect(screen.getByTestId("record-auto-focus")).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByTestId("record-auto-focus"));
    await waitRecordPatch(settingsApi, { autoFocus: true });

    fireEvent.click(screen.getByTestId("record-focus-strength-strong"));
    await waitRecordPatch(settingsApi, { focusStrength: "strong" });
    expect(screen.getByTestId("record-focus-strength-strong")).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    fireEvent.click(screen.getByTestId("record-show-cursor"));
    await waitRecordPatch(settingsApi, { showCursor: false });
    expect(screen.getByTestId("record-show-cursor")).toHaveAttribute("aria-checked", "false");

    // FFmpeg path saves on blur/Enter, flushes and re-probes status.
    const ffmpeg = screen.getByTestId("record-ffmpeg-path") as HTMLInputElement;
    fireEvent.change(ffmpeg, { target: { value: "D:\\tools\\ffmpeg.exe" } });
    fireEvent.blur(ffmpeg);
    await waitRecordPatch(settingsApi, { ffmpegPath: "D:\\tools\\ffmpeg.exe" });
    await waitFor(() => expect(harness.api.status).toHaveBeenCalledTimes(2));

    // Explicit re-check also refreshes without saving when the draft is clean.
    fireEvent.click(screen.getByTestId("record-ffmpeg-check"));
    await waitFor(() => expect(harness.api.status).toHaveBeenCalledTimes(3));

    expect(screen.getByTestId("record-output-dir")).toHaveValue(
      "C:\\Users\\test\\Videos\\Lexora"
    );
    fireEvent.click(screen.getByTestId("record-choose-dir"));
    await waitFor(() =>
      expect(harness.api.chooseDir).toHaveBeenCalledWith("C:\\Users\\test\\Videos\\Lexora")
    );
    await waitRecordPatch(settingsApi, { outputDir: "D:\\Recordings" });
    await waitFor(() =>
      expect(screen.getByTestId("record-output-dir")).toHaveValue("D:\\Recordings")
    );
    fireEvent.click(screen.getByTestId("record-open-folder"));
    await waitFor(() => expect(harness.api.openFolder).toHaveBeenCalledWith("D:\\Recordings"));
  });

  it("shows folder chooser errors inline without saving", async () => {
    const { harness, settingsApi } = renderPanel();
    await screen.findByTestId("record-panel");
    vi.mocked(harness.api.chooseDir).mockResolvedValueOnce({
      ok: false,
      error: "对话框失败",
      hint: "请重试",
    });
    fireEvent.click(screen.getByTestId("record-choose-dir"));
    const error = await screen.findByTestId("record-output-error");
    expect(error).toHaveTextContent("无法选择文件夹");
    expect(error).toHaveTextContent("对话框失败");
    expect(error).toHaveTextContent("请重试");
    expect(settingsApi.callsOf("update_settings")).toHaveLength(0);
    expect(screen.getByTestId("record-choose-dir")).not.toBeDisabled();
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

  it("moves the record entry into the assistants group after quick chat and keeps recorder ids unique", async () => {
    const settingsApi = createFakeSettingsApi();
    render(<SettingsWindow api={settingsApi} initialLocale="zh" />);
    await screen.findByTestId("provider-online-panel");

    const order = Array.from(document.querySelectorAll<HTMLElement>(".st-nav-item")).map(
      (item) => item.getAttribute("data-nav")
    );
    expect(order).toEqual([
      "overview",
      "quick",
      "chat",
      "record",
      "picker",
      "provider",
      "tools",
      "hotkey",
      "app",
      "about",
    ]);

    const nav = screen.getByRole("navigation");
    const assistants = within(nav).getByText(zh("settings.nav.groupTranslate")).closest(
      ".st-nav-group"
    ) as HTMLElement;
    const recordItem = within(assistants).getByTestId("nav-record");
    expect(recordItem).toHaveTextContent("录屏");
    const labels = Array.from(assistants.querySelectorAll<HTMLElement>(".st-nav-item")).map(
      (item) => item.getAttribute("data-nav")
    );
    expect(labels).toEqual(["quick", "chat", "record"]);
    const appGroup = within(nav).getByText(zh("settings.nav.groupApp")).closest(
      ".st-nav-group"
    ) as HTMLElement;
    expect(within(appGroup).queryByTestId("nav-record")).toBeNull();
    for (const id of ["provider", "tools", "hotkey", "app", "about"]) {
      expect(within(appGroup).getByTestId(`nav-${id}`)).toBeInTheDocument();
    }

    fireEvent.click(screen.getByTestId("nav-record"));
    expect(screen.getByTestId("record-panel")).not.toHaveAttribute("hidden");
    expect(screen.getByTestId("record-hero")).toBeInTheDocument();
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
