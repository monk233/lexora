import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatApi, ChatStreamEvent } from "@/lib/chat/api";
import { ChatWindow } from "./ChatWindow";

afterEach(cleanup);

function makeChatApi() {
  let streamListener: ((payload: ChatStreamEvent) => void) | null = null;
  let localeListener: ((locale: string) => void) | null = null;
  let showListener: (() => void) | null = null;
  const api: ChatApi = {
    ready: vi.fn(async () => ({
      ok: true,
      settings: { enabled: true, hotkey: "Alt+Space", systemPrompt: "", pinned: true },
      locale: "zh",
      messages: [],
      provider: {
        mode: "online",
        label: "在线 · deepseek-chat",
        ready: true,
        localState: "stopped",
        hint: "",
        onlineConfigured: true,
      },
    })),
    open: vi.fn(async () => ({ ok: true })),
    hide: vi.fn(async () => ({ ok: true })),
    dragPanel: vi.fn(async () => ({ ok: true })),
    setPinned: vi.fn(async (pinned: boolean) => ({ ok: true, pinned })),
    send: vi.fn(async () => ({ ok: true })),
    abort: vi.fn(async () => ({ ok: true })),
    saveSession: vi.fn(async (messages) => ({ ok: true, messages })),
    clearSession: vi.fn(async () => ({ ok: true })),
    openSettings: vi.fn(async () => ({ ok: true })),
    copy: vi.fn(async () => ({ ok: true })),
    onStreamEvent: (callback) => {
      streamListener = callback;
      return () => {
        streamListener = null;
      };
    },
    onShow: (callback) => {
      showListener = callback;
      return () => {
        showListener = null;
      };
    },
    onLocale: (callback) => {
      localeListener = callback;
      return () => {
        localeListener = null;
      };
    },
  };
  return {
    api,
    emit: (payload: ChatStreamEvent) => {
      act(() => {
        streamListener?.(payload);
      });
    },
    emitLocale: (locale: string) => {
      act(() => {
        localeListener?.(locale);
      });
    },
    emitShow: () => {
      act(() => {
        showListener?.();
      });
    },
  };
}

function composer() {
  return screen.getByTestId("chat-composer");
}

function textarea() {
  const node = composer().querySelector("textarea");
  if (!node) throw new Error("textarea missing");
  return node as HTMLTextAreaElement;
}

function sendButton() {
  const node = composer().querySelector('button[aria-label="Send message"]');
  if (!node) throw new Error("send button missing");
  return node as HTMLButtonElement;
}

function stopButton() {
  return composer().querySelector('button[aria-label="Stop generating"]') as HTMLButtonElement | null;
}

describe("ChatWindow", () => {
  it("loads the provider, streams Markdown, saves the turn and starts a new chat", async () => {
    const { api, emit } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    expect(screen.getByTestId("chat-provider")).toHaveTextContent("在线 · deepseek-chat");
    expect(screen.getByTestId("chat-hotkey")).toHaveTextContent("Alt + Space");
    expect(screen.getByTestId("chat-pin")).toHaveAttribute("aria-pressed", "true");

    fireEvent.change(textarea(), { target: { value: "你好" } });
    fireEvent.keyDown(textarea(), { key: "Enter", code: "Enter" });
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const [requestId, history] = (api.send as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      Array<{ role: string; content: string }>,
    ];
    expect(history).toEqual([{ role: "user", content: "你好" }]);
    expect(textarea().value).toBe("");
    await waitFor(() => expect(screen.getByTestId("chat-user-message")).toHaveTextContent("你好"));
    expect(stopButton()).not.toBeNull();

    emit({ requestId, type: "chunk", text: "你好，**世界**。" });
    await waitFor(() =>
      expect(screen.getByTestId("chat-assistant-message")).toHaveTextContent("你好，世界。")
    );
    expect(screen.getByTestId("chat-assistant-text").querySelector("strong")).toHaveTextContent("世界");
    expect(stopButton()).not.toBeNull();

    emit({ requestId, type: "done", elapsedMs: 1234 });
    await waitFor(() => expect(screen.getByTestId("chat-copy")).toBeInTheDocument());
    expect(stopButton()).toBeNull();
    expect(sendButton()).toBeInTheDocument();
    expect(screen.getByTestId("chat-assistant-message")).toHaveTextContent("用时 1.2 秒");
    expect(screen.getByTestId("chat-speak")).toBeInTheDocument();
    expect(api.saveSession).toHaveBeenCalledWith([
      { role: "user", content: "你好" },
      { role: "assistant", content: "你好，**世界**。" },
    ]);

    fireEvent.click(screen.getByTestId("chat-copy"));
    await waitFor(() => expect(api.copy).toHaveBeenCalledWith("你好，**世界**。"));
    await waitFor(() =>
      expect(screen.getByTestId("chat-copy")).toHaveAttribute("aria-label", "已复制")
    );

    // Second turn includes the full history and can be stopped mid-stream.
    fireEvent.change(textarea(), { target: { value: "继续" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    const [secondId, secondHistory] = (api.send as ReturnType<typeof vi.fn>).mock.calls[1] as [
      string,
      Array<{ role: string; content: string }>,
    ];
    expect(secondHistory).toEqual([
      { role: "user", content: "你好" },
      { role: "assistant", content: "你好，**世界**。" },
      { role: "user", content: "继续" },
    ]);
    emit({ requestId: secondId, type: "chunk", text: "部分回答" });
    await waitFor(() => expect(screen.getAllByTestId("chat-assistant-message")).toHaveLength(2));
    const stop = stopButton();
    expect(stop).not.toBeNull();
    fireEvent.click(stop as HTMLButtonElement);
    await waitFor(() => expect(api.abort).toHaveBeenCalledWith(secondId));
    expect(screen.getAllByTestId("chat-assistant-message")[1]).toHaveTextContent("已停止生成");
    expect(sendButton()).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("chat-new"));
    await waitFor(() => expect(api.clearSession).toHaveBeenCalled());
    expect(screen.getByTestId("chat-empty")).toBeInTheDocument();
  });

  it("switches locale, toggles pin, closes with Escape and opens settings from the provider chip", async () => {
    const { api, emitLocale } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("chat-pin"));
    await waitFor(() => expect(api.setPinned).toHaveBeenCalledWith(false));
    await waitFor(() => expect(screen.getByTestId("chat-pin")).toHaveAttribute("aria-pressed", "false"));
    emitLocale("en");
    await waitFor(() => expect(screen.getByTestId("chat-new")).toHaveAttribute("aria-label", "New chat"));
    expect(screen.getByTestId("chat-pin")).toHaveAttribute("aria-label", "Pin on top");
    fireEvent.click(screen.getByTestId("chat-provider"));
    await waitFor(() => expect(api.hide).toHaveBeenCalledTimes(1));
    expect(api.openSettings).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(api.hide).toHaveBeenCalledTimes(2));
  });

  it("renders provider errors inline and keeps a failed turn visible", async () => {
    const { api, emit } = makeChatApi();
    (api.send as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: true });
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    fireEvent.change(textarea(), { target: { value: "会失败" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const requestId = (api.send as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    emit({ requestId, type: "error", message: "服务未配置", hint: "请填写模型服务" });
    await waitFor(() => expect(screen.getByTestId("chat-message-error")).toHaveTextContent("服务未配置"));
    expect(screen.getByTestId("chat-message-error")).toHaveTextContent("请填写模型服务");
    expect(sendButton()).toBeInTheDocument();
  });

  it("settles an interrupted stream when the window is shown again", async () => {
    const { api, emit, emitShow } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    fireEvent.change(textarea(), { target: { value: "长回答" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const requestId = (api.send as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    emit({ requestId, type: "chunk", text: "已生成的部分" });
    expect(stopButton()).not.toBeNull();
    emitShow();
    await waitFor(() => expect(sendButton()).toBeInTheDocument());
    expect(screen.getByTestId("chat-assistant-message")).toHaveTextContent("已停止生成");
    expect(api.saveSession).toHaveBeenCalledWith([
      { role: "user", content: "长回答" },
      { role: "assistant", content: "已生成的部分" },
    ]);
  });
});
