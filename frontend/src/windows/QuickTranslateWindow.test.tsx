import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  QuickApi,
  QuickConfig,
  QuickHistoryEntry,
  QuickLocalePayload,
  QuickReadyResult,
  QuickResult,
  QuickStreamEvent,
} from "@/lib/quick/model";
import { DEFAULT_QUICK_CONFIG } from "@/lib/quick/model";

import { QuickTranslateWindow } from "./QuickTranslateWindow";

function createHarness(options: {
  quick?: Partial<QuickConfig>;
  locale?: string;
  history?: QuickHistoryEntry[];
} = {}) {
  const translateListeners = new Set<(event: QuickStreamEvent) => void>();
  const showListeners = new Set<(payload: unknown) => void>();
  const localeListeners = new Set<(payload: QuickLocalePayload | string) => void>();
  const readyResult: QuickReadyResult = {
    ok: true,
    locale: options.locale ?? "zh",
    quick: { ...DEFAULT_QUICK_CONFIG, ...options.quick },
  };
  const ready = vi.fn(async (): Promise<QuickReadyResult> => readyResult);
  const hide = vi.fn(async (): Promise<QuickResult> => ({ ok: true }));
  const pin = vi.fn(async (pinned: boolean): Promise<QuickResult> => ({ ok: true, pinned }));
  const setTargetLang = vi.fn(async (targetLang: string): Promise<QuickResult> => ({
    ok: true,
    targetLang,
  }));
  const setSourceLang = vi.fn(async (sourceLang: string): Promise<QuickResult> => ({
    ok: true,
    sourceLang,
  }));
  const translate = vi.fn(
    async (_id: string, _text: string, _target: string, _source: string): Promise<QuickResult> => ({
      ok: true,
    })
  );
  const abortTranslate = vi.fn(async (_id: string): Promise<QuickResult> => ({ ok: true }));
  const historyList = vi.fn(async (): Promise<QuickResult> => ({
    ok: true,
    entries: options.history ?? [],
  }));
  const historyDelete = vi.fn(async (_id: string): Promise<QuickResult> => ({ ok: true }));
  const historyClear = vi.fn(async (): Promise<QuickResult> => ({ ok: true }));
  const copy = vi.fn(async (_text: string): Promise<QuickResult> => ({ ok: true }));
  const resize = vi.fn(async (_width: number, _height: number): Promise<QuickResult> => ({
    ok: true,
  }));
  const dragPanel = vi.fn(async (_dx: number, _dy: number): Promise<QuickResult> => ({ ok: true }));
  const api: QuickApi = {
    ready,
    hide,
    pin,
    setTargetLang,
    setSourceLang,
    translate,
    abortTranslate,
    historyList,
    historyDelete,
    historyClear,
    copy,
    resize,
    dragPanel,
    onTranslateEvent: (callback) => {
      translateListeners.add(callback);
      return () => translateListeners.delete(callback);
    },
    onShow: (callback) => {
      showListeners.add(callback);
      return () => showListeners.delete(callback);
    },
    onLocale: (callback) => {
      localeListeners.add(callback);
      return () => localeListeners.delete(callback);
    },
  };
  return {
    api,
    ready,
    hide,
    pin,
    setTargetLang,
    setSourceLang,
    translate,
    abortTranslate,
    historyList,
    historyDelete,
    historyClear,
    copy,
    resize,
    dragPanel,
    emitTranslate: (event: QuickStreamEvent) => {
      for (const listener of Array.from(translateListeners)) listener(event);
    },
    emitShow: () => {
      for (const listener of Array.from(showListeners)) listener({});
    },
    emitLocale: (locale: string) => {
      for (const listener of Array.from(localeListeners)) listener({ locale });
    },
  };
}

function renderWindow(harness: ReturnType<typeof createHarness>) {
  return render(<QuickTranslateWindow api={harness.api} initialLocale="zh" />);
}

async function startTranslation(text = "Hello world") {
  const input = screen.getByTestId("quick-source");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.click(screen.getByTestId("quick-translate"));
  await waitFor(() => expect(screen.getByTestId("quick-translate")).toHaveTextContent("停止"));
}

afterEach(() => {
  document.documentElement.lang = "zh-CN";
});

describe("QuickTranslateWindow", () => {
  it("hydrates config, builds localized selectors and reports adaptive size", async () => {
    const harness = createHarness({
      locale: "zh",
      quick: { sourceLang: "auto", targetLang: "ja", pinned: true },
    });
    const { unmount } = renderWindow(harness);

    await waitFor(() => expect(harness.ready).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("quick-source-lang")).toHaveValue("auto");
    await waitFor(() => expect(screen.getByTestId("quick-target-lang")).toHaveValue("ja"));
    expect(within(screen.getByTestId("quick-source-lang")).getAllByRole("option")).toHaveLength(67);
    expect(within(screen.getByTestId("quick-target-lang")).getAllByRole("option")).toHaveLength(39);
    expect(screen.getByTestId("quick-pin")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("quick-swap")).toBeDisabled();
    expect(screen.getByTestId("quick-result")).toHaveAttribute("data-state", "empty");
    expect(screen.queryByTestId("quick-source-count")).toBeNull();
    await waitFor(() => expect(harness.resize).toHaveBeenCalled());
    const [width, height] = harness.resize.mock.calls[0];
    expect(width).toBe(900);
    expect(height).toBeGreaterThanOrEqual(420);
    expect(height).toBeLessThanOrEqual(760);
    expect(document.title).toBe("Lexora 快捷翻译");
    unmount();
  });

  it("rejects empty input with a toast instead of calling the backend", async () => {
    const harness = createHarness();
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId("quick-translate"));
    expect(harness.translate).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent("请先输入要翻译的内容");
    expect(screen.getByTestId("quick-source")).toHaveFocus();
  });

  it("streams chunks with request guard, finishes, copies and refreshes history", async () => {
    const harness = createHarness();
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    await startTranslation();
    const [requestId, text, targetLang, sourceLang] = harness.translate.mock.calls[0];
    expect(requestId).toMatch(/^quick-/);
    expect(text).toBe("Hello world");
    expect(targetLang).toBe("auto");
    expect(sourceLang).toBe("auto");
    expect(screen.getByTestId("quick-source")).toHaveAttribute("readonly");
    expect(screen.getByTestId("quick-source-clear")).toBeDisabled();
    expect(screen.queryByTestId("quick-source-count")).toBeNull();
    expect(screen.getByTestId("quick-result")).toHaveAttribute("data-state", "loading");

    act(() => harness.emitTranslate({ requestId, type: "chunk", text: "**你好**" }));
    expect(screen.getByTestId("quick-result")).toHaveAttribute("data-state", "ready");
    expect(screen.getByTestId("quick-result").querySelector("strong")?.textContent).toBe("你好");
    expect(screen.queryByTestId("quick-result-count")).toBeNull();

    act(() => harness.emitTranslate({ requestId, type: "done", elapsedMs: 1100 }));
    expect(screen.getByTestId("quick-translate")).toHaveTextContent("翻译");
    expect(screen.getByTestId("quick-elapsed")).toHaveTextContent("耗时 1.1 秒");
    expect(screen.getByTestId("quick-source")).toHaveFocus();
    await waitFor(() => expect(harness.historyList).toHaveBeenCalled());

    fireEvent.click(screen.getByTestId("quick-copy"));
    await waitFor(() => expect(harness.copy).toHaveBeenCalledWith("**你好**"));
    expect(await screen.findByText("已复制译文")).toBeInTheDocument();
  });

  it("stops, aborts and ignores every late event from the old request", async () => {
    const harness = createHarness();
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    await startTranslation();
    const requestId = harness.translate.mock.calls[0][0];
    act(() => harness.emitTranslate({ requestId, type: "chunk", text: "部分译文" }));

    fireEvent.click(screen.getByTestId("quick-translate"));
    await waitFor(() => expect(harness.abortTranslate).toHaveBeenCalledWith(requestId));
    expect(screen.getByTestId("quick-translate")).toHaveTextContent("翻译");
    expect(screen.getByTestId("quick-result")).toHaveTextContent("部分译文");
    expect(screen.getByTestId("quick-elapsed")).toHaveTextContent("—");
    expect(await screen.findByText("已停止翻译")).toBeInTheDocument();

    act(() => harness.emitTranslate({ requestId, type: "chunk", text: "迟到" }));
    act(() => harness.emitTranslate({ requestId, type: "done", elapsedMs: 100 }));
    expect(screen.getByTestId("quick-result")).toHaveTextContent("部分译文");
    expect(screen.getByTestId("quick-result")).not.toHaveTextContent("迟到");
    expect(screen.getByTestId("quick-elapsed")).toHaveTextContent("—");
    expect(screen.getByTestId("quick-translate")).toHaveTextContent("翻译");
  });

  it("shows stream errors inline, retries with a new id and drops stale events", async () => {
    const harness = createHarness();
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    await startTranslation();
    const firstId = harness.translate.mock.calls[0][0];
    act(() => harness.emitTranslate({ requestId: firstId, type: "chunk", text: "保留" }));
    act(() =>
      harness.emitTranslate({
        requestId: firstId,
        type: "error",
        message: "网络出错",
        hint: "检查连接",
      })
    );
    const errorBox = screen.getByTestId("quick-error");
    expect(errorBox).toHaveTextContent("网络出错");
    expect(errorBox).toHaveTextContent("检查连接");
    expect(screen.getByTestId("quick-result")).toHaveTextContent("保留");
    expect(screen.getByTestId("quick-translate")).toHaveTextContent("翻译");
    expect(screen.getByTestId("quick-elapsed")).toHaveTextContent("—");

    fireEvent.click(screen.getByTestId("quick-retry"));
    await waitFor(() => expect(harness.translate).toHaveBeenCalledTimes(2));
    const secondId = harness.translate.mock.calls[1][0];
    expect(secondId).not.toBe(firstId);
    expect(screen.getByTestId("quick-result")).toHaveAttribute("data-state", "loading");
    expect(screen.queryByTestId("quick-error")).not.toBeInTheDocument();
    act(() => harness.emitTranslate({ requestId: firstId, type: "chunk", text: "旧请求" }));
    act(() => harness.emitTranslate({ requestId: secondId, type: "chunk", text: "新译文" }));
    expect(screen.getByTestId("quick-result")).not.toHaveTextContent("旧请求");
    expect(screen.getByTestId("quick-result")).toHaveTextContent("新译文");
    act(() => harness.emitTranslate({ requestId: secondId, type: "done", elapsedMs: 500 }));
    expect(screen.getByTestId("quick-translate")).toHaveTextContent("翻译");
  });

  it("treats a rejected translate command as an inline error", async () => {
    const harness = createHarness();
    harness.translate.mockRejectedValueOnce(new Error("bridge unavailable"));
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    await startTranslation("Hello");
    await waitFor(() => expect(screen.getByTestId("quick-error")).toHaveTextContent("bridge unavailable"));
    expect(screen.getByTestId("quick-translate")).toHaveTextContent("翻译");
  });

  it("switches every chrome string on quick-locale without losing content", async () => {
    const harness = createHarness();
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    await startTranslation();
    const requestId = harness.translate.mock.calls[0][0];
    act(() => harness.emitTranslate({ requestId, type: "chunk", text: "你好" }));
    act(() => harness.emitLocale("en"));
    await waitFor(() => expect(screen.getByTestId("quick-translate")).toHaveTextContent("Stop"));
    expect(screen.getByLabelText("Source text")).toHaveValue("Hello world");
    expect(screen.getByTestId("quick-result")).toHaveTextContent("你好");
    expect(screen.getByTestId("quick-copy")).toHaveAttribute("aria-label", "Copy");
    expect(screen.getByTestId("quick-history-toggle")).toHaveTextContent("History");
    expect(screen.queryByTestId("quick-source-count")).toBeNull();
    expect(document.documentElement.lang).toBe("en");
    expect(document.title).toBe("Lexora Quick Translate");

    // In-flight stream continues across the locale switch.
    act(() => harness.emitTranslate({ requestId, type: "done", elapsedMs: 1100 }));
    expect(screen.getByTestId("quick-elapsed")).toHaveTextContent("Took 1.1s");
    expect(screen.getByTestId("quick-translate")).toHaveTextContent("Translate");
  });

  it("persists target/source language choices and swaps only a pinned source", async () => {
    const harness = createHarness();
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    const target = screen.getByTestId("quick-target-lang");
    const source = screen.getByTestId("quick-source-lang");
    const swap = screen.getByTestId("quick-swap");

    expect(swap).toBeDisabled();
    fireEvent.change(target, { target: { value: "en" } });
    await waitFor(() => expect(harness.setTargetLang).toHaveBeenCalledWith("en"));
    fireEvent.change(source, { target: { value: "de" } });
    await waitFor(() => expect(harness.setSourceLang).toHaveBeenCalledWith("de"));
    await waitFor(() => expect(source).toHaveValue("de"));
    await waitFor(() => expect(swap).toBeEnabled());

    fireEvent.click(swap);
    await waitFor(() => expect(target).toHaveValue("de"));
    await waitFor(() => expect(source).toHaveValue("en"));
    expect(harness.setTargetLang).toHaveBeenCalledWith("de");
    expect(harness.setSourceLang).toHaveBeenCalledWith("en");
  });

  it("rolls back a language change when persistence fails", async () => {
    const harness = createHarness();
    harness.setTargetLang.mockResolvedValueOnce({ ok: false, error: "写入失败" });
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    const target = screen.getByTestId("quick-target-lang");
    fireEvent.change(target, { target: { value: "en" } });
    await waitFor(() => expect(screen.getByText("写入失败")).toBeInTheDocument());
    expect(target).toHaveValue("auto");
  });

  it("toggles pin optimistically, hides and responds to Escape", async () => {
    const harness = createHarness();
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    const pin = screen.getByTestId("quick-pin");
    expect(pin).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pin);
    await waitFor(() => expect(harness.pin).toHaveBeenCalledWith(true));
    expect(pin).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("已置顶显示")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("quick-close"));
    await waitFor(() => expect(harness.hide).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(harness.hide).toHaveBeenCalledTimes(2));
  });

  it("hides the quick panel on window blur unless it is pinned", async () => {
    const harness = createHarness();
    const first = renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    fireEvent.blur(window);
    await waitFor(() => expect(harness.hide).toHaveBeenCalledTimes(1));
    first.unmount();

    const pinned = createHarness({ quick: { pinned: true } });
    renderWindow(pinned);
    await waitFor(() => expect(pinned.ready).toHaveBeenCalled());
    fireEvent.blur(window);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(pinned.hide).not.toHaveBeenCalled();
  });

  it("opens history, filters, backfills and persists the restored languages", async () => {
    const stamp = new Date(2026, 10, 2, 10, 15, 0).getTime();
    const history: QuickHistoryEntry[] = [
      {
        id: "h1",
        source: "Hello world",
        target: "你好世界",
        sourceLang: "sv",
        targetLang: "en",
        createdAt: stamp,
        elapsedMs: 900,
      },
      {
        id: "h2",
        source: "Hej",
        target: "嗨",
        sourceLang: "sv",
        targetLang: "zh",
        createdAt: stamp + 1000,
        elapsedMs: 500,
      },
    ];
    const harness = createHarness({ history });
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    const toggle = screen.getByTestId("quick-history-toggle");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const drawer = await screen.findByTestId("quick-history-drawer");
    expect(drawer).toHaveAttribute("role", "dialog");
    await waitFor(() => expect(within(drawer).getAllByTestId("quick-history-item")).toHaveLength(2));
    expect(harness.historyList).toHaveBeenCalled();
    expect(drawer).toHaveTextContent("2026/11/02 10:15 · 瑞典语 → 英语");
    expect(drawer).toHaveTextContent("共 2 条");
    const search = within(drawer).getByTestId("quick-history-search");
    fireEvent.change(search, { target: { value: "你好" } });
    expect(within(drawer).getAllByTestId("quick-history-item")).toHaveLength(1);
    expect(drawer).toHaveTextContent("共 2 条，匹配 1 条");
    fireEvent.change(search, { target: { value: "no-such-thing" } });
    expect(drawer).toHaveTextContent("没有匹配的记录");
    fireEvent.change(search, { target: { value: "" } });
    const first = within(drawer).getAllByTestId("quick-history-open")[0];
    fireEvent.click(first);
    expect(screen.queryByTestId("quick-history-drawer")).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("quick-source")).toHaveValue("Hello world");
    expect(screen.getByTestId("quick-result")).toHaveTextContent("你好世界");
    expect(screen.getByTestId("quick-elapsed")).toHaveTextContent("耗时 0.9 秒");
    await waitFor(() => expect(harness.setTargetLang).toHaveBeenCalledWith("en"));
    await waitFor(() => expect(harness.setSourceLang).toHaveBeenCalledWith("sv"));
  });

  it("deletes one entry and requires a second click to clear history", async () => {
    const history: QuickHistoryEntry[] = [
      { id: "h1", source: "One", target: "一", sourceLang: "en", targetLang: "zh", createdAt: 1 },
      { id: "h2", source: "Two", target: "二", sourceLang: "en", targetLang: "zh", createdAt: 2 },
    ];
    const harness = createHarness({ history });
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId("quick-history-toggle"));
    const drawer = await screen.findByTestId("quick-history-drawer");
    await waitFor(() => expect(within(drawer).getAllByTestId("quick-history-item")).toHaveLength(2));
    fireEvent.click(within(drawer).getAllByTestId("quick-history-delete")[0]);
    await waitFor(() => expect(harness.historyDelete).toHaveBeenCalledWith("h1"));
    await waitFor(() => expect(within(drawer).getAllByTestId("quick-history-item")).toHaveLength(1));
    expect(await screen.findByText("已删除这条历史")).toBeInTheDocument();

    const clear = within(drawer).getByTestId("quick-history-clear");
    fireEvent.click(clear);
    expect(harness.historyClear).not.toHaveBeenCalled();
    expect(clear).toHaveTextContent("确认清空");
    fireEvent.click(clear);
    await waitFor(() => expect(harness.historyClear).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(drawer).queryAllByTestId("quick-history-item")).toHaveLength(0));
    expect(drawer).toHaveTextContent("暂无翻译历史");
    expect(clear).toBeDisabled();
    expect(await screen.findByText("历史已清空")).toBeInTheDocument();
  });

  it("Escape closes an open history drawer before hiding the window", async () => {
    const harness = createHarness({
      history: [{ id: "h1", source: "One", target: "一", sourceLang: "en", targetLang: "zh" }],
    });
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId("quick-history-toggle"));
    await screen.findByTestId("quick-history-drawer");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("quick-history-drawer")).not.toBeInTheDocument();
    expect(harness.hide).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("quick-source")).toHaveFocus());
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(harness.hide).toHaveBeenCalledTimes(1));
  });

  it("drags only from non-interactive top-bar areas", async () => {
    const harness = createHarness();
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    const topbar = screen.getByTestId("quick-topbar");
    fireEvent.mouseDown(topbar, { button: 0, screenX: 100, screenY: 100 });
    fireEvent.mouseMove(document, { buttons: 1, screenX: 135, screenY: 118 });
    fireEvent.mouseUp(document);
    await waitFor(() => expect(harness.dragPanel).toHaveBeenCalledWith(35, 18));

    harness.dragPanel.mockClear();
    fireEvent.mouseDown(screen.getByTestId("quick-translate"), {
      button: 0,
      screenX: 100,
      screenY: 100,
    });
    fireEvent.mouseMove(document, { buttons: 1, screenX: 150, screenY: 150 });
    fireEvent.mouseUp(document);
    expect(harness.dragPanel).not.toHaveBeenCalled();
  });

  it("clears translation and stops speaking when clearing", async () => {
    const harness = createHarness();
    const cancel = vi.fn();
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: { cancel, getVoices: () => [], speak: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    renderWindow(harness);
    await waitFor(() => expect(harness.ready).toHaveBeenCalled());
    await startTranslation();
    const requestId = harness.translate.mock.calls[0][0];
    act(() => harness.emitTranslate({ requestId, type: "chunk", text: "内容" }));
    expect(screen.getByTestId("quick-source-clear")).toBeDisabled();
    fireEvent.click(screen.getByTestId("quick-translate"));
    await waitFor(() => expect(harness.abortTranslate).toHaveBeenCalledWith(requestId));
    fireEvent.click(screen.getByTestId("quick-source-clear"));
    expect(screen.getByTestId("quick-source")).toHaveValue("");
    expect(screen.getByTestId("quick-result")).toHaveAttribute("data-state", "empty");
    expect(screen.getByTestId("quick-elapsed")).toHaveTextContent("—");
    await waitFor(() => expect(screen.getByTestId("quick-source")).toHaveFocus());
  });
});
