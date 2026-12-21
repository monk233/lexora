import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TEST_SESSION,
  createFakeRecordApi,
  flushMicrotasks,
  type FakeRecordHarness,
} from "@/test/record-test-utils";

import { RecordPreviewWindow } from "./RecordPreviewWindow";

const ASSET_PREFIX = "asset://localhost/";
const windowControls = {
  startDragging: vi.fn(async () => undefined),
  minimize: vi.fn(async () => undefined),
  toggleMaximize: vi.fn(async () => undefined),
};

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
      window: { getCurrentWindow: () => windowControls },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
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
  it("loads the last session as a quiet playback-only preview with no editing controls", async () => {
    const harness = createFakeRecordApi();
    const { api } = harness;
    await mount(harness);

    const video = (await screen.findByTestId("record-video")) as HTMLVideoElement;
    expect(api.lastSession).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("Lexora 录制预览");
    expect(screen.getByTestId("record-preview-filename")).toHaveTextContent("recording-1.mp4");
    expect(screen.getByTestId("record-meta-resolution")).toHaveTextContent("1920 × 1080");
    expect(screen.getByTestId("record-meta-duration")).toHaveTextContent("0:10");
    expect(screen.getByTestId("record-meta-size")).toHaveTextContent("12 MB");
    expect(screen.getByTestId("record-meta-fps")).toHaveTextContent("30 fps");
    expect(screen.getByTestId("record-meta-source")).toHaveTextContent("显示器 1");
    expect(video).toHaveAttribute("src", `${ASSET_PREFIX}${TEST_SESSION.path}`);
    expect(video).toHaveAttribute("preload", "metadata");
    expect(video).toHaveAccessibleName("录制视频预览");
    expect(screen.getByTestId("record-video-time")).toHaveTextContent("0:00 / 0:10");

    // Playback-only surface: no trim / mute / export controls or copy survive.
    expect(screen.queryByTestId("record-export")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-trim-panel")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-mute")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-trim-start")).not.toBeInTheDocument();
    expect(screen.queryByText("简单剪辑")).not.toBeInTheDocument();
    expect(screen.queryByText("导出剪辑")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("record-open-folder"));
    await waitFor(() => expect(api.openFolder).toHaveBeenCalledWith(TEST_SESSION.path));
    fireEvent.click(screen.getByTestId("record-preview-close"));
    await waitFor(() => expect(api.previewClose).toHaveBeenCalledTimes(1));
  });

  it("plays, pauses, seeks and restarts a finished recording from the beginning", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await screen.findByTestId("record-video");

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

    video.currentTime = 4;
    await act(async () => {
      fireEvent.timeUpdate(video);
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-video-time")).toHaveTextContent("0:04 / 0:10");

    // Clicking pause pauses playback.
    await act(async () => {
      fireEvent.click(play);
      await flushMicrotasks();
    });
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    await waitFor(() => expect(play).toHaveAttribute("aria-pressed", "false"));

    // The scrubber seeks anywhere in the clip, not inside a trim range.
    fireEvent.change(screen.getByTestId("record-scrub"), { target: { value: "7.5" } });
    expect(video.currentTime).toBe(7.5);
    expect(screen.getByTestId("record-video-time")).toHaveTextContent("0:07 / 0:10");

    // Reaching the end keeps the last frame and pauses.
    video.currentTime = 10;
    await act(async () => {
      fireEvent.timeUpdate(video);
      fireEvent.ended(video);
      await flushMicrotasks();
    });
    expect(play).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("record-video-time")).toHaveTextContent("0:10 / 0:10");

    // Pressing play after the end restarts from zero.
    await act(async () => {
      fireEvent.click(play);
      await flushMicrotasks();
    });
    expect(video.currentTime).toBe(0);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("record-video-time")).toHaveTextContent("0:00 / 0:10");
  });

  it("supports keyboard playback and seeking on the stage", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    const stage = await screen.findByTestId("record-stage");
    const video = screen.getByTestId("record-video") as HTMLVideoElement;

    await act(async () => {
      fireEvent.keyDown(stage, { key: " " });
      await flushMicrotasks();
    });
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(stage, { key: "ArrowRight" });
    expect(video.currentTime).toBe(1);
    fireEvent.keyDown(stage, { key: "ArrowRight", shiftKey: true });
    expect(video.currentTime).toBe(6);
    fireEvent.keyDown(stage, { key: "ArrowLeft" });
    expect(video.currentTime).toBe(5);
  });

  it("drags from the header and drives the frameless window buttons", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await screen.findByTestId("record-video");

    fireEvent.mouseDown(screen.getByTestId("record-preview-filename"), { button: 0 });
    expect(windowControls.startDragging).toHaveBeenCalledTimes(1);

    fireEvent.mouseDown(screen.getByTestId("record-preview-close"), { button: 0 });
    expect(windowControls.startDragging).toHaveBeenCalledTimes(1);

    fireEvent.doubleClick(screen.getByTestId("record-preview-filename"));
    expect(windowControls.toggleMaximize).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("record-preview-minimize"));
    expect(windowControls.minimize).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("record-preview-maximize")).not.toBeInTheDocument();
  });

  it("surfaces a show-in-folder error without leaving the preview", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.openFolder).mockResolvedValueOnce({
      ok: false,
      error: "资源管理器不可用",
      hint: "请稍后再试",
    });
    await mount(harness);
    await screen.findByTestId("record-video");

    await act(async () => {
      fireEvent.click(screen.getByTestId("record-open-folder"));
      await flushMicrotasks();
    });
    const error = await screen.findByTestId("record-action-error");
    expect(error).toHaveTextContent("无法打开文件夹");
    expect(error).toHaveTextContent("资源管理器不可用");
    expect(error).toHaveTextContent("请稍后再试");
    expect(screen.getByTestId("record-preview-filename")).toHaveTextContent(TEST_SESSION.name);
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
    };
    await act(async () => {
      harness.emitSession(next);
      await flushMicrotasks();
    });
    const video = (await screen.findByTestId("record-video")) as HTMLVideoElement;
    expect(video).toHaveAttribute("src", `${ASSET_PREFIX}${next.path}`);
    expect(screen.getByTestId("record-preview-filename")).toHaveTextContent("recording-2.mp4");
    expect(screen.getByTestId("record-video-time")).toHaveTextContent("0:00 / 0:06");

    await act(async () => {
      harness.emitState({ status: "recording", elapsedMs: 0, sourceLabel: "新录制" });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-preview-state")).toHaveTextContent("正在录制…");
    await act(async () => {
      harness.emitState({ status: "processing", elapsedMs: 0, sourceLabel: "新录制" });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-preview-state")).toHaveTextContent("正在生成视频…");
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

  it("keeps recording-delivery warnings out of the preview", async () => {
    const harness = createFakeRecordApi();
    vi.mocked(harness.api.lastSession).mockResolvedValueOnce({
      ok: true,
      session: {
        ...TEST_SESSION,
        error: "系统声音未采集到有效音频数据，已继续保留视频。",
      },
    });
    await mount(harness);

    expect(await screen.findByTestId("record-video")).toBeInTheDocument();
    expect(screen.getByTestId("record-preview-window")).not.toHaveTextContent("系统声音未采集");
    expect(screen.getByTestId("record-preview-window")).not.toHaveTextContent("已继续保留视频");
    expect(screen.queryByTestId("record-action-error")).not.toBeInTheDocument();
  });

  it("shows rendering progress inside the preview while processing and then plays the finished clip", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await screen.findByTestId("record-video");

    await act(async () => {
      harness.emitState({ status: "processing", elapsedMs: 1200, progress: 37, sourceLabel: "显示器 1" });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-preview-processing")).toHaveTextContent("正在生成视频…");
    expect(screen.getByTestId("record-preview-progress")).toHaveTextContent("37%");
    expect(screen.getByRole("progressbar", { name: "生成进度" })).toHaveAttribute("aria-valuenow", "37");
    expect(screen.queryByTestId("record-video")).not.toBeInTheDocument();
    expect(screen.queryByTestId("record-preview-filename")).not.toBeInTheDocument();

    await act(async () => {
      harness.emitState({ status: "processing", elapsedMs: 1500, progress: 68, sourceLabel: "显示器 1" });
      await flushMicrotasks();
    });
    expect(screen.getByTestId("record-preview-progress")).toHaveTextContent("68%");

    const next = { ...TEST_SESSION, id: "session-rendered", name: "rendered.mp4", path: "C:\\Videos\\rendered.mp4" };
    await act(async () => {
      harness.emitSession(next);
      harness.emitState({ status: "finished", elapsedMs: 3000, outputPath: next.path });
      await flushMicrotasks();
    });
    expect(screen.queryByTestId("record-preview-processing")).not.toBeInTheDocument();
    expect(screen.getByTestId("record-video")).toHaveAttribute("src", `${ASSET_PREFIX}${next.path}`);
    expect(screen.getByTestId("record-preview-filename")).toHaveTextContent("rendered.mp4");
  });

  it("places the delete button before Show in folder and deletes only after inline confirmation", async () => {
    const harness = createFakeRecordApi();
    await mount(harness);
    await screen.findByTestId("record-video");
    const del = screen.getByTestId("record-delete");
    const open = screen.getByTestId("record-open-folder");
    expect(del.textContent).toBe("删除");
    expect(del.compareDocumentPosition(open) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(del);
    expect(harness.api.deleteSession).not.toHaveBeenCalled();
    expect(del).toHaveTextContent("确认删除");
    expect(del).toHaveClass("is-confirming");

    fireEvent.click(del);
    await waitFor(() => expect(harness.api.deleteSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(harness.api.previewClose).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("record-preview-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("record-video")).not.toBeInTheDocument();

    cleanup();
    const failing = createFakeRecordApi();
    vi.mocked(failing.api.deleteSession).mockResolvedValueOnce({
      ok: false,
      error: "文件正在被占用",
    });
    await mount(failing);
    await screen.findByTestId("record-video");
    fireEvent.click(screen.getByTestId("record-delete"));
    fireEvent.click(screen.getByTestId("record-delete"));
    const error = await screen.findByTestId("record-action-error");
    expect(error).toHaveTextContent("无法删除录制文件");
    expect(error).toHaveTextContent("文件正在被占用");
    expect(await screen.findByTestId("record-video")).toHaveAttribute(
      "src",
      `${ASSET_PREFIX}${TEST_SESSION.path}`
    );
  });
});
