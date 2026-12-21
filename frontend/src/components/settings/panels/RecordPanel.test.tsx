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
  it("keeps only the slim hero/preferences/encoding cards and opens record-start via record_open_start", async () => {
    const { harness, settingsApi } = renderPanel();
    const panel = await screen.findByTestId("record-panel");
    expect(panel).toBeTruthy();
    await waitFor(() => expect(harness.api.status).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByTestId("record-ffmpeg-badge")).toHaveTextContent("FFmpeg 可用")
    );

    // The hero and kept hooks.
    expect(screen.getByTestId("record-hero")).toBeInTheDocument();
    expect(screen.getByTestId("record-start")).toHaveTextContent("开始录制");
    expect(screen.getByTestId("record-ffmpeg-badge")).toHaveTextContent("FFmpeg 可用");
    expect(screen.getByTestId("record-focus-card")).toBeInTheDocument();
    expect(screen.getByTestId("record-encoding-card")).toBeInTheDocument();
    expect(screen.getByTestId("record-output-dir")).toBeInTheDocument();
    expect(screen.getByTestId("record-choose-dir")).toBeInTheDocument();
    expect(screen.getByTestId("record-open-folder")).toBeInTheDocument();
    expect(screen.getByTestId("record-ffmpeg-path")).toBeInTheDocument();
    expect(screen.getByTestId("record-ffmpeg-check")).toBeInTheDocument();
    expect(screen.queryByTestId("record-ffmpeg-status")).not.toBeInTheDocument();

    // Shortcut controls live only on the keyboard-shortcuts settings page now.
    expect(screen.queryByTestId("record-hotkey-chip")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-hotkey-card")).not.toBeInTheDocument();
    expect(document.getElementById("record-panel-hotkey")).toBeNull();
    expect(document.getElementById("record-panel-hotkey-restore")).toBeNull();
    expect(panel).not.toHaveTextContent("Alt + Shift + R");
    expect(panel).not.toHaveTextContent("全局快捷键");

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
    const installedPath = "C:\\Users\\test\\AppData\\Roaming\\Lexora\\tools\\ffmpeg\\bin\\ffmpeg.exe";
    vi.mocked(harness.api.status)
      .mockResolvedValueOnce({
        ok: true,
        ffmpegAvailable: false,
        ffmpegPath: "ffmpeg",
        error: "未在 PATH 中找到 ffmpeg",
      })
      .mockResolvedValue({
        ok: true,
        ffmpegAvailable: true,
        ffmpegPath: installedPath,
        ffmpegVersion: "9.0.1",
      });
    const { settingsApi } = renderPanel({ harness });
    await screen.findByTestId("record-hero");
    await waitFor(() =>
      expect(screen.getByTestId("record-ffmpeg-badge")).toHaveTextContent("未检测到 FFmpeg")
    );
    expect(screen.getByTestId("record-ffmpeg-badge")).toHaveTextContent("未检测到 FFmpeg");
    expect(screen.queryByTestId("record-ffmpeg-status")).not.toBeInTheDocument();
    const missing = await screen.findByTestId("record-ffmpeg-missing");
    expect(missing).toHaveTextContent("点击「下载」自动安装并启用");
    const download = screen.getByTestId("record-ffmpeg-download");
    expect(download).toHaveTextContent("下载");
    fireEvent.click(download);
    await waitFor(() => expect(harness.api.installFfmpeg).toHaveBeenCalledTimes(1));
    await waitRecordPatch(settingsApi, { ffmpegPath: installedPath });
    await waitFor(() =>
      expect(screen.getByTestId("record-ffmpeg-badge")).toHaveTextContent("FFmpeg 可用")
    );
    expect(screen.getByTestId("record-ffmpeg-path")).toHaveTextContent(installedPath);
    expect(screen.queryByTestId("record-ffmpeg-missing")).not.toBeInTheDocument();
    expect(settingsApi.callsOf("open_external")).toHaveLength(0);
  });

  it("reports automatic FFmpeg install failures inline without saving a path", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.status).mockResolvedValue({
      ok: true,
      ffmpegAvailable: false,
      ffmpegPath: "ffmpeg",
    });
    vi.mocked(harness.api.installFfmpeg).mockResolvedValueOnce({
      ok: false,
      error: "无法下载 FFmpeg。",
      hint: "请检查网络连接后重试。",
    });
    const { settingsApi } = renderPanel({ harness });
    await screen.findByTestId("record-ffmpeg-download");
    fireEvent.click(screen.getByTestId("record-ffmpeg-download"));
    const error = await screen.findByTestId("record-ffmpeg-install-error");
    expect(error).toHaveTextContent("自动安装 FFmpeg 失败");
    expect(error).toHaveTextContent("无法下载 FFmpeg");
    expect(error).toHaveTextContent("请检查网络连接后重试");
    expect(settingsApi.callsOf("update_settings")).toHaveLength(0);
    expect(screen.getByTestId("record-ffmpeg-download")).not.toBeDisabled();
  });
});

describe("RecordPanel — autosaved preferences and encoding", () => {
  it("saves focus preferences, output folder and FFmpeg path through update_settings", async () => {
    const { harness, settingsApi } = renderPanel();
    await screen.findByTestId("record-panel");
    await waitFor(() => expect(harness.api.status).toHaveBeenCalledTimes(1));

    // Defaults: autoFocus standard, pointer visible, frame/capsule both enabled.
    expect(screen.getByTestId("record-focus-strength-standard")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("record-show-frame")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("record-show-capsule")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("record-click-effects")).toHaveAttribute("aria-checked", "true");
    // The merged focus option is the single-row final preference (no old Switch/pair).
    expect(screen.queryByTestId("record-auto-focus")).not.toBeInTheDocument();
    const focusCard = screen.getByTestId("record-focus-card");
    const focusButtons = ["off", "subtle", "standard", "strong"].map((value) =>
      screen.getByTestId(`record-focus-strength-${value}`)
    );
    expect(focusButtons.map((button) => button.textContent)).toEqual(["关闭", "轻微", "标准", "较强"]);
    expect(focusCard.lastElementChild).toContainElement(focusButtons[2]);

    fireEvent.click(screen.getByTestId("record-click-effects"));
    await waitRecordPatch(settingsApi, { clickEffects: false });
    expect(screen.getByTestId("record-click-effects")).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByTestId("record-click-effects"));
    await waitRecordPatch(settingsApi, { clickEffects: true });

    fireEvent.click(screen.getByTestId("record-focus-strength-off"));
    await waitRecordPatch(settingsApi, { autoFocus: false });
    expect(screen.getByTestId("record-focus-strength-off")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("record-focus-strength-subtle"));
    await waitRecordPatch(settingsApi, { autoFocus: true, focusStrength: "subtle" });
    expect(screen.getByTestId("record-focus-strength-subtle")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("record-focus-strength-strong"));
    await waitRecordPatch(settingsApi, { focusStrength: "strong" });
    expect(screen.getByTestId("record-focus-strength-strong")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByTestId("record-show-cursor"));
    await waitRecordPatch(settingsApi, { showCursor: false });
    expect(screen.getByTestId("record-show-cursor")).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByTestId("record-show-frame"));
    await waitRecordPatch(settingsApi, { showRecordingFrame: false });
    expect(screen.getByTestId("record-show-frame")).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByTestId("record-show-capsule"));
    await waitRecordPatch(settingsApi, { showStatusCapsule: false });
    expect(screen.getByTestId("record-show-capsule")).toHaveAttribute("aria-checked", "false");

    // The FFmpeg configuration is a read-only display of the executable in use;
    // re-check refreshes status without saving anything.
    const ffmpegDisplay = screen.getByTestId("record-ffmpeg-path");
    expect(ffmpegDisplay.tagName).not.toBe("INPUT");
    expect(ffmpegDisplay).toHaveTextContent("C:\\tools\\ffmpeg\\bin\\ffmpeg.exe");
    fireEvent.click(screen.getByTestId("record-ffmpeg-check"));
    await waitFor(() => expect(harness.api.status).toHaveBeenCalledTimes(2));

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

describe("RecordPanel — settings integration", () => {
  it("moves the record entry into the assistants group after quick chat and leaves shortcuts on the hotkey page", async () => {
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
      "notes",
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
    expect(recordItem).toHaveTextContent("快捷录屏");
    const labels = Array.from(assistants.querySelectorAll<HTMLElement>(".st-nav-item")).map(
      (item) => item.getAttribute("data-nav")
    );
    expect(labels).toEqual(["quick", "chat", "record", "notes"]);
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
    expect(document.getElementById("workspace-title")).toHaveTextContent("快捷录屏");

    for (const id of ["capture-hotkey", "quick-hotkey", "record-hotkey", "chat-hotkey", "notes-hotkey"]) {
      expect(document.querySelectorAll(`#${id}`), id).toHaveLength(1);
    }
    expect(document.getElementById("record-hotkey")).toHaveTextContent("Alt + Q");
    expect(document.getElementById("record-panel-hotkey")).toBeNull();
    expect(screen.queryByTestId("record-hotkey-chip")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-hotkey-card")).not.toBeInTheDocument();
  });
});
