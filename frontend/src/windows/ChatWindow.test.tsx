import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  ChatApi,
  ChatSessionSummary,
  ChatStreamEvent,
  ChatWireMessage,
} from "@/lib/chat/api";
import { ChatWindow } from "./ChatWindow";

afterEach(cleanup);

function makeChatApi() {
  let streamListener: ((payload: ChatStreamEvent) => void) | null = null;
  let localeListener: ((locale: string) => void) | null = null;
  let showListener: (() => void) | null = null;
  let contextListener: ((text: string) => void) | null = null;
  let activeId = "session-1";
  let seq = 2;
  let sessions: ChatSessionSummary[] = [
    { id: activeId, title: "", preview: "", updatedAt: 1, messageCount: 0 },
  ];
  const stored = new Map<string, ChatWireMessage[]>([[activeId, []]]);
  const summaries = () => sessions.map((session) => ({ ...session }));
  const view = (extra: Record<string, unknown> = {}) => ({
    ok: true,
    activeId,
    sessions: summaries(),
    messages: [...(stored.get(activeId) ?? [])],
    ...extra,
  });
  const refreshSummary = (id: string, messages: ChatWireMessage[]) => {
    const firstUser = messages.find((message) => message.role === "user");
    const last = messages[messages.length - 1];
    sessions = sessions.map((session) =>
      session.id === id
        ? {
            ...session,
            title: session.title || firstUser?.content.slice(0, 36) || "",
            preview: last?.content.slice(0, 72) || "",
            updatedAt: session.updatedAt + 1,
            messageCount: messages.length,
          }
        : session
    );
  };

  const api: ChatApi = {
    ready: vi.fn(async () => ({
      ...view({ pendingContext: null }),
      settings: { enabled: true, hotkey: "Alt+Space", systemPrompt: "", pinned: true },
      locale: "zh",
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
    saveSession: vi.fn(async (sessionId: string | null, messages: ChatWireMessage[]) => {
      const id = sessionId || activeId;
      if (!stored.has(id)) {
        stored.set(id, []);
        sessions = [...sessions, { id, title: "", preview: "", updatedAt: 1, messageCount: 0 }];
      }
      stored.set(id, [...messages]);
      activeId = id;
      refreshSummary(id, messages);
      return view();
    }),
    clearSession: vi.fn(async () => {
      stored.set(activeId, []);
      refreshSummary(activeId, []);
      return view();
    }),
    newSession: vi.fn(async () => {
      const id = `session-${seq++}`;
      stored.set(id, []);
      sessions = [...sessions, { id, title: "", preview: "", updatedAt: seq, messageCount: 0 }];
      activeId = id;
      return view();
    }),
    selectSession: vi.fn(async (id: string) => {
      if (!stored.has(id)) return { ok: false, error: "对话不存在。" };
      activeId = id;
      return view();
    }),
    deleteSession: vi.fn(async (id: string) => {
      stored.delete(id);
      sessions = sessions.filter((session) => session.id !== id);
      if (!stored.has(activeId)) {
        activeId = sessions[0]?.id ?? "";
      }
      return view();
    }),
    openSettings: vi.fn(async () => ({ ok: true })),
    copy: vi.fn(async () => ({ ok: true })),
    attachLastSelection: vi.fn(async () => ({ ok: true })),
    clearContext: vi.fn(async () => ({ ok: true })),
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
    onContext: (callback) => {
      contextListener = callback;
      return () => {
        contextListener = null;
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
    emitContext: (text: string) => {
      act(() => {
        contextListener?.(text);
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

async function sendAndFinish(api: ChatApi, emit: (payload: ChatStreamEvent) => void, userText: string, answer: string) {
  fireEvent.change(textarea(), { target: { value: userText } });
  fireEvent.click(sendButton());
  await waitFor(() => expect(api.send).toHaveBeenCalled());
  const calls = (api.send as ReturnType<typeof vi.fn>).mock.calls;
  const [requestId] = calls[calls.length - 1] as [string, ChatWireMessage[]];
  emit({ requestId, type: "chunk", text: answer });
  emit({ requestId, type: "done", elapsedMs: 1234 });
  await waitFor(() => expect(sendButton()).toBeInTheDocument());
  await waitFor(() => expect(screen.getByTestId("chat-copy")).toBeInTheDocument());
  return requestId;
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
    await waitFor(() =>
      expect(api.saveSession).toHaveBeenCalledWith("session-1", [
        { role: "user", content: "你好" },
        { role: "assistant", content: "你好，**世界**。" },
      ])
    );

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
    await waitFor(() => expect(api.newSession).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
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
    await waitFor(() =>
      expect(api.saveSession).toHaveBeenCalledWith("session-1", [
        { role: "user", content: "长回答" },
        { role: "assistant", content: "已生成的部分" },
      ])
    );
  });

  it("lists, switches, creates and deletes conversations from the history drawer", async () => {
    const { api, emit } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    await sendAndFinish(api, emit, "第一段对话", "第一段回答");
    await waitFor(() =>
      expect(api.saveSession).toHaveBeenCalledWith("session-1", [
        { role: "user", content: "第一段对话" },
        { role: "assistant", content: "第一段回答" },
      ])
    );

    fireEvent.click(screen.getByTestId("chat-history-open"));
    await waitFor(() => expect(screen.getByTestId("chat-history")).toBeInTheDocument());
    const firstItem = screen.getAllByTestId("chat-history-item")[0];
    expect(firstItem).toHaveTextContent("第一段对话");
    expect(firstItem).toHaveTextContent("2 条消息");
    fireEvent.click(within(firstItem).getByRole("button", { name: /第一段对话/ }));
    await waitFor(() => expect(screen.queryByTestId("chat-history")).not.toBeInTheDocument());

    fireEvent.click(screen.getByTestId("chat-history-open"));
    fireEvent.click(screen.getByTestId("chat-history-new"));
    await waitFor(() => expect(api.newSession).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    expect(screen.queryByTestId("chat-history")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("chat-history-open"));
    await waitFor(() => expect(screen.getAllByTestId("chat-history-item")).toHaveLength(2));
    const items = screen.getAllByTestId("chat-history-item");
    const oldItem = items.find((item) => item.textContent?.includes("第一段对话"));
    expect(oldItem).toBeTruthy();
    fireEvent.click(within(oldItem as HTMLElement).getByRole("button", { name: /第一段对话/ }));
    await waitFor(() => expect(screen.getByTestId("chat-user-message")).toHaveTextContent("第一段对话"));
    expect(screen.getByTestId("chat-assistant-message")).toHaveTextContent("第一段回答");

    fireEvent.click(screen.getByTestId("chat-history-open"));
    const second = screen.getAllByTestId("chat-history-item");
    const emptyOld = second.find((item) => item.getAttribute("data-session-id") !== "session-1");
    expect(emptyOld).toBeTruthy();
    fireEvent.click(within(emptyOld as HTMLElement).getByTestId("chat-history-delete"));
    await waitFor(() => expect(api.deleteSession).toHaveBeenCalled());
    await waitFor(() => expect(screen.getAllByTestId("chat-history-item")).toHaveLength(1));
    expect(screen.getByTestId("chat-user-message")).toHaveTextContent("第一段对话");
  });

  it("attaches quoted context to the next user turn and clears it after sending", async () => {
    const { api, emitContext } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("chat-quote-last"));
    await waitFor(() => expect(api.attachLastSelection).toHaveBeenCalled());
    emitContext("用户选中的原文：\n被引用的文字");
    await waitFor(() => expect(screen.getByTestId("chat-context")).toHaveTextContent("被引用的文字"));

    fireEvent.change(textarea(), { target: { value: "请解释这句话" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const [, wire] = (api.send as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      ChatWireMessage[],
    ];
    expect(wire).toEqual([
      {
        role: "user",
        content: "请解释这句话",
        quote: "用户选中的原文：\n被引用的文字",
      },
    ]);
    expect(api.clearContext).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId("chat-context")).not.toBeInTheDocument());
    expect(screen.getByTestId("chat-message-quote")).toHaveTextContent("被引用的文字");

    // Cancelling an attached quote clears the pending context without sending.
    emitContext("另一段引用");
    await waitFor(() => expect(screen.getByTestId("chat-context")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("chat-context-clear"));
    await waitFor(() => expect(screen.queryByTestId("chat-context")).not.toBeInTheDocument());
    expect(api.clearContext).toHaveBeenCalledTimes(2);
  });
});
