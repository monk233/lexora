import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EDITED_SESSION,
  TEST_SESSION,
  createFakeRecordApi,
  flushMicrotasks,
  type FakeRecordHarness,
} from "@/test/record-test-utils";

import { RecordPreviewWindow } from "./RecordPreviewWindow";

const ASSET_PREFIX = "asset://localhost/";

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  Object.defineProperty(window, "__TAURI__", {
    configurable: true,
    writable: true,
    value: {
      core: {
        invoke: vi.fn(async () => ({ ok: true })),
        convertFileSrc: (path: string) => `${ASSET_PREFIX}${path}`,
      },
      event: { listen: vi.fn(async () => () => undefined) },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete window.__TAURI__;
});

async function mount(harness: FakeRecordHarness) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(<RecordPreviewWindow api={harness.api} initialLocale="zh" />);
    await flushMicrotasks();
  });
  return result;
}

describe("RecordPreviewWindow", () => {
  it("loads the last session, renders metadata and exports a muted trimmed clip", async () => {
    const harness = createFakeRecordApi();
    const { api } = harness;
    await mount(harness);

    const video = (await screen.findByTestId("record-video")) as HTMLVideoElement;
    expect(api.lastSession).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("Lexora 录制预览");
    expect(screen.getByTestId("record-preview-filename")).toHaveTextContent("recording-1.mp4");
    expect(screen.getByTestId("record-meta-resolution")).toHaveTextContent("1920 × 1080");
    expect(screen.getByTestId("record-meta-duration")).toHaveTextContent("0:10.0");
    expect(screen.getByTestId("record-meta-size")).toHaveTextContent("12 MB");
    expect(screen.getByTestId("record-meta-fps")).toHaveTextContent("30 fps");
    expect(screen.getByTestId("record-meta-source")).toHaveTextContent("显示器 1");
    expect(video).toHaveAttribute("src", `${ASSET_PREFIX}${TEST_SESSION.path}`);
    expect(video).toHaveAttribute("preload", "metadata");
    expect(screen.getByTestId("record-video")).toHaveAccessibleName("录制视频预览");

    const start = screen.getByTestId("record-trim-start") as HTMLInputElement;
    const end = screen.getByTestId("record-trim-end") as HTMLInputElement;
    expect(start.value).toBe("0");
    expect(end.value).toBe("10");
    expect(screen.getByTestId("record-trim-duration")).toHaveTextContent("选区 0:10.0");
    expect(screen.getByTestId("record-export")).toHaveTextContent("导出剪辑");
    expect(screen.getByTestId("record-export")).not.toBeDisabled();
    expect(screen.getByTestId("record-trim-handle-start")).toHaveAttribute("aria-valuenow", "0");
    expect(screen.getByTestId("record-trim-handle-end")).toHaveAttribute("aria-valuenow", "10");

    fireEvent.change(start, { target: { value: "2" } });
    fireEvent.change(end, { target: { value: "5.5" } });
    expect(screen.getByTestId("record-trim-duration")).toHaveTextContent("选区 0:03.5");
    expect(screen.getByTestId("record-export-summary")).toHaveTextContent("0:03.5 · 保留音轨");

    fireEvent.click(screen.getByTestId("record-mute"));
    await waitFor(() =>
      expect(screen.getByTestId("record-export-summary")).toHaveTextContent("无音轨")
    );

    // Real backend flow: record_edit emits record-session-ready for the edited
    // session before the command resolves. That echo must not wipe the banner.
    vi.mocked(api.edit).mockImplementationOnce(async () => {
      harness.emitSession({ ...EDITED_SESSION });
      return { ok: true, session: { ...EDITED_SESSION } };
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("record-export"));
      await flushMicrotasks();
    });
    expect(api.edit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.edit).mock.calls[0][0]).toEqual({
      sessionId: "session-1",
      startMs: 2000,
      endMs: 5500,
      mute: true,
    });

    const result = await screen.findByTestId("record-export-result");
    expect(result).toHaveTextContent(EDITED_SESSION.name);
    expect(result).toHaveTextContent(EDITED_SESSION.path);
    expect(result).toHaveAttribute("role", "status");
    expect(result).toHaveTextContent("新剪辑已载入");
    expect(screen.getByTestId("record-preview-filename")).toHaveTextContent(EDITED_SESSION.name);
    expect(screen.getByTestId("record-meta-edited")).toHaveTextContent("已剪辑");
    expect(screen.getByTestId("record-edited-note")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("record-video")).toHaveAttribute(
        "src",
        `${ASSET_PREFIX}${EDITED_SESSION.path}`
      )
    );
    expect(screen.getByTestId("record-trim-end")).toHaveValue(3.5);
    expect(screen.getByTestId("record-export")).toHaveTextContent("导出剪辑");
    expect(screen.getByTestId("record-export")).not.toBeDisabled();

    fireEvent.click(screen.getByTestId("record-open-folder"));
    await waitFor(() => expect(api.openFolder).toHaveBeenCalledWith(EDITED_SESSION.path));
    fireEvent.click(screen.getByTestId("record-preview-close"));
    await waitFor(() => expect(api.previewClose).toHaveBeenCalledTimes(1));
  });

  it("bounds playback to the trim range and rewinds to the selection start at the trim end", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await screen.findByTestId("record-video");

    fireEvent.change(screen.getByTestId("record-trim-start"), { target: { value: "2" } });
    fireEvent.change(screen.getByTestId("record-trim-end"), { target: { value: "5" } });
    const video = screen.getByTestId("record-video") as HTMLVideoElement;
    const play = screen.getByTestId("record-play");
    expect(play).toHaveAttribute("aria-label", "播放");
    expect(play).toHaveAttribute("aria-pressed", "false");

    await act(async () => {
      fireEvent.click(play);
      await flushMicrotasks();
    });
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(play).toHaveAttribute("aria-pressed", "true"));
    expect(play).toHaveAttribute("aria-label", "暂停");

    // A time update before the trim end keeps playing.
    video.currentTime = 4;
    await act(async () => {
      fireEvent.timeUpdate(video);
      await flushMicrotasks();
    });
    expect(play).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("record-video-time")).toHaveTextContent("0:04 / 0:10");

    // Reaching the trim end pauses and jumps back to the selection start.
    video.currentTime = 5.01;
    await act(async () => {
      fireEvent.timeUpdate(video);
      await flushMicrotasks();
    });
    expect(video.currentTime).toBe(2);
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    await waitFor(() => expect(play).toHaveAttribute("aria-pressed", "false"));
    expect(screen.getByTestId("record-video-time")).toHaveTextContent("0:02 / 0:10");
    expect(screen.getByTestId("record-big-play")).toBeInTheDocument();
  });

  it("shows an inline export error and keeps the source session when record_edit fails", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.edit).mockResolvedValueOnce({
      ok: false,
      error: "编码失败",
      hint: "检查磁盘空间",
    });
    await mount(harness);
    await screen.findByTestId("record-video");

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-export"));
      await flushMicrotasks();
    });
    const error = await screen.findByTestId("record-export-error");
    expect(error).toHaveTextContent("导出失败");
    expect(error).toHaveTextContent("编码失败");
    expect(error).toHaveTextContent("检查磁盘空间");
    expect(screen.queryByTestId("record-export-result")).not.toBeInTheDocument();
    expect(screen.getByTestId("record-preview-filename")).toHaveTextContent(TEST_SESSION.name);
    expect(screen.getByTestId("record-export")).not.toBeDisabled();
    expect(screen.getByTestId("record-export")).toHaveTextContent("导出剪辑");
  });

  it("renders the empty state and then adopts record-session-ready and record-state events", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.lastSession).mockResolvedValueOnce({ ok: true, session: null });
    await mount(harness);

    expect(await screen.findByTestId("record-preview-empty")).toHaveTextContent(
      "还没有可预览的录制"
    );
    expect(screen.queryByTestId("record-video")).not.toBeInTheDocument();
    expect(screen.getByTestId("record-preview-close")).toBeInTheDocument();

    const next = {
      ...TEST_SESSION,
      id: "session-2",
      name: "recording-2.mp4",
      path: "C:\\Videos\\recording-2.mp4",
      durationMs: 6000,
      editedFrom: undefined,
    };
    await act(async () => {
      harness.emitSession(next);
      await flushMicrotasks();
    });
    const video = (await screen.findByTestId("record-video")) as HTMLVideoElement;
    expect(video).toHaveAttribute("src", `${ASSET_PREFIX}${next.path}`);
    expect(screen.getByTestId("record-preview-filename")).toHaveTextContent("recording-2.mp4");
    expect(screen.getByTestId("record-trim-end")).toHaveValue(6);
    expect(screen.getByTestId("record-export")).toBeInTheDocument();

    await act(async () => {
      harness.emitState({ status: "recording", elapsedMs: 0, sourceLabel: "新录制" });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-preview-state")).toHaveTextContent("正在录制新内容…");
    await act(async () => {
      harness.emitState({ status: "processing", elapsedMs: 0, sourceLabel: "新录制" });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-preview-state")).toHaveTextContent("正在生成新录制…");
    await act(async () => {
      harness.emitState({ status: "idle", elapsedMs: 0, sourceLabel: "" });
      await flushMicrotasks();
    });
    expect(screen.queryByTestId("record-preview-state")).not.toBeInTheDocument();
  });

  it("shows a load error with a retry that recovers", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.lastSession)
      .mockResolvedValueOnce({ ok: false, error: "磁盘读取失败" })
      .mockResolvedValueOnce({ ok: true, session: { ...TEST_SESSION } });
    await mount(harness);

    const error = await screen.findByTestId("record-preview-error");
    expect(error).toHaveAttribute("role", "alert");
    expect(error).toHaveTextContent("无法读取录制：磁盘读取失败");
    expect(harness.api.lastSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-preview-retry"));
      await flushMicrotasks();
    });
    expect(await screen.findByTestId("record-video")).toBeInTheDocument();
    expect(screen.queryByTestId("record-preview-error")).not.toBeInTheDocument();
    expect(harness.api.lastSession).toHaveBeenCalledTimes(2);
  });
});
