import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  ChatApi,
  ChatProviderOption,
  ChatSessionSummary,
  ChatStreamEvent,
  ChatWireMessage,
} from "@/lib/chat/api";
import { ChatWindow } from "./ChatWindow";

vi.mock("@/lib/chat/images", () => ({
  MAX_CHAT_IMAGES: 4,
  prepareChatImages: vi.fn(async (files: File[]) =>
    files.map((file, index) => ({
      mime: "image/jpeg",
      data: `QUJD${index}-${file.name}`,
    }))
  ),
}));

afterEach(cleanup);

function installSpeechStub() {
  const speak = vi.fn();
  const cancel = vi.fn();
  const previousSynth = Object.getOwnPropertyDescriptor(window, "speechSynthesis");
  const previousUtterance = Object.getOwnPropertyDescriptor(window, "SpeechSynthesisUtterance");
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak, cancel } });
  Object.defineProperty(window, "SpeechSynthesisUtterance", {
    configurable: true,
    value: class {
      text: string;
      lang = "";
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    },
  });
  return {
    speak,
    cancel,
    restore() {
      if (previousSynth) Object.defineProperty(window, "speechSynthesis", previousSynth);
      else delete (window as unknown as { speechSynthesis?: unknown }).speechSynthesis;
      if (previousUtterance) Object.defineProperty(window, "SpeechSynthesisUtterance", previousUtterance);
      else delete (window as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
    },
  };
}

function makeChatApi() {
  let streamListener: ((payload: ChatStreamEvent) => void) | null = null;
  let localeListener: ((locale: string) => void) | null = null;
  let showListener: (() => void) | null = null;
  let activeId = "session-1";
  let seq = 2;
  let sessions: ChatSessionSummary[] = [
    { id: activeId, title: "", preview: "", updatedAt: 1, messageCount: 0 },
  ];
  const stored = new Map<string, ChatWireMessage[]>([[activeId, []]]);
  let providers: ChatProviderOption[] = [
    { id: "local", kind: "local", preset: "local", detail: "Qwen3.5-2B-Q4_K_M", configured: true, current: false },
    { id: "deepseek", kind: "online", preset: "deepseek", detail: "deepseek-chat", configured: true, current: true },
  ];
  let provider = {
    mode: "online",
    label: "在线 · deepseek-chat",
    ready: true,
    localState: "stopped",
    hint: "",
    onlineConfigured: true,
  };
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
      ...view(),
      settings: { enabled: true, hotkey: "Alt+Space", systemPrompt: "", pinned: true },
      locale: "zh",
      tools: {
        webEnabled: true,
        webReady: true,
        keyReady: true,
        tts: { enabled: false, ready: false, voiceId: "stella" },
      },
      providers: providers.map((option) => ({ ...option })),
      instructions: [
        { id: "translate", name: "", prompt: "", builtin: true, enabled: true },
        { id: "polish", name: "", prompt: "", builtin: true, enabled: false },
        { id: "summarize", name: "", prompt: "", builtin: true, enabled: true },
        { id: "explain", name: "", prompt: "", builtin: true, enabled: true },
        { id: "code", name: "", prompt: "", builtin: true, enabled: true },
        { id: "custom-test", name: "测试指令", prompt: "这是测试指令：\n", builtin: false, enabled: true },
      ],
      provider: { ...provider },
    })),
    open: vi.fn(async () => ({ ok: true })),
    hide: vi.fn(async () => ({ ok: true })),
    dragPanel: vi.fn(async () => ({ ok: true })),
    setPinned: vi.fn(async (pinned: boolean) => ({ ok: true, pinned })),
    selectProvider: vi.fn(async (id: string) => {
      providers = providers.map((option) => ({ ...option, current: option.id === id }));
      provider =
        id === "local"
          ? { ...provider, mode: "local", label: "本地 · Qwen3.5-2B-Q4_K_M", ready: true }
          : { ...provider, mode: "online", label: "在线 · deepseek-chat", ready: true };
      return { ok: true, id };
    }),
    send: vi.fn(async () => ({ ok: true })),
    abort: vi.fn(async () => ({ ok: true })),
    saveSession: vi.fn(async (sessionId: string | null, messages: ChatWireMessage[]) => {
      const id = sessionId || activeId;
      if (!stored.has(id)) {
        stored.set(id, []);
        sessions = [...sessions, { id, title: "", preview: "", updatedAt: 1, messageCount: 0 }];
      }
      stored.set(id, messages.map((message) => ({ ...message })));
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
    branchSession: vi.fn(async (messageIndex: number) => {
      const copied = (stored.get(activeId) ?? [])
        .slice(0, messageIndex + 1)
        .map((message) => ({
          ...message,
          ...(message.images ? { images: message.images.map((image) => ({ ...image })) } : {}),
          ...(message.instruction ? { instruction: { ...message.instruction } } : {}),
        }));
      const id = `session-${seq++}`;
      stored.set(id, copied);
      sessions = [
        ...sessions,
        { id, title: "", preview: "", updatedAt: seq, messageCount: copied.length },
      ];
      activeId = id;
      refreshSummary(id, copied);
      return view();
    }),
    selectSession: vi.fn(async (id: string) => {
      if (!stored.has(id)) return { ok: false, error: "对话不存在。" };
      activeId = id;
      return view();
    }),
    renameSession: vi.fn(async (id: string, title: string) => {
      const next = title.trim().replace(/\s+/g, " ");
      if (!next) return { ok: false, error: "对话名称不能为空。" };
      if (!stored.has(id)) return { ok: false, error: "对话不存在。" };
      sessions = sessions.map((session) =>
        session.id === id ? { ...session, title: next } : session
      );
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
    webSearch: vi.fn(async () => ({
      ok: true,
      context: "[1] Mars water evidence\nURL: https://example.com/mars-water\nSummary: water evidence",
      sources: [],
    })),
    tts: vi.fn(async () => ({ ok: false, error: "tts not configured" })),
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

function textarea() {
  return screen.getByTestId("chat-input") as HTMLTextAreaElement;
}

function sendButton() {
  return screen.getByTestId("chat-send") as HTMLButtonElement;
}

async function sendAndFinish(
  api: ChatApi,
  emit: (payload: ChatStreamEvent) => void,
  userText: string,
  answer: string
) {
  fireEvent.change(textarea(), { target: { value: userText } });
  fireEvent.click(sendButton());
  await waitFor(() => expect(api.send).toHaveBeenCalled());
  const calls = (api.send as ReturnType<typeof vi.fn>).mock.calls;
  const [requestId] = calls[calls.length - 1] as [string, ChatWireMessage[]];
  emit({ requestId, type: "chunk", text: answer });
  emit({ requestId, type: "done", elapsedMs: 1234 });
  await waitFor(() => expect(sendButton()).toHaveAttribute("data-state", "send"));
  await waitFor(() => expect(screen.getByTestId("chat-copy")).toBeInTheDocument());
  return requestId;
}

describe("ChatWindow", () => {
  it("shows no starter recommendations or shortcut hint, and keeps Pin first in the header", async () => {
    const { api } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    expect(screen.queryByText("把这段话翻译得更自然：")).not.toBeInTheDocument();
    expect(screen.queryByText(/使用当前模型服务开始对话/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Enter 发送/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("chat-hotkey")).not.toBeInTheDocument();
    const actions = screen.getByTestId("chat-header").querySelector(".cx-header-actions");
    expect(actions?.querySelector("button")?.getAttribute("data-testid")).toBe("chat-pin");
    expect(screen.getByTestId("chat-pin")).toHaveAttribute("aria-pressed", "true");
  });

  it("expands the provider dropdown, switches model services and keeps settings as an explicit action", async () => {
    const { api } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    expect(screen.getByTestId("chat-provider")).toHaveTextContent("在线 · deepseek-chat");

    fireEvent.click(screen.getByTestId("chat-provider"));
    expect(screen.getByTestId("chat-provider-menu")).toBeInTheDocument();
    expect(screen.getAllByTestId(/^chat-provider-option-/).map((node) => node.getAttribute("data-testid"))).toEqual([
      "chat-provider-option-local",
      "chat-provider-option-deepseek",
    ]);
    expect(screen.getByTestId("chat-provider-option-local")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("chat-provider-option-deepseek")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("chat-provider-option-deepseek")).toHaveTextContent("deepseek-chat");
    expect(api.openSettings).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("chat-provider-option-local"));
    await waitFor(() => expect(api.selectProvider).toHaveBeenCalledWith("local"));
    await waitFor(() => expect(screen.getByTestId("chat-provider")).toHaveTextContent("本地 · Qwen3.5-2B-Q4_K_M"));
    expect(screen.queryByTestId("chat-provider-menu")).not.toBeInTheDocument();
    expect(api.openSettings).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("chat-provider"));
    fireEvent.click(screen.getByTestId("chat-provider-option-deepseek"));
    await waitFor(() => expect(api.selectProvider).toHaveBeenCalledWith("deepseek"));
    await waitFor(() => expect(screen.getByTestId("chat-provider")).toHaveTextContent("在线 · deepseek-chat"));

    fireEvent.click(screen.getByTestId("chat-provider"));
    fireEvent.click(screen.getByTestId("chat-provider-settings"));
    await waitFor(() => expect(api.hide).toHaveBeenCalledTimes(1));
    expect(api.openSettings).toHaveBeenCalledTimes(1);
  });

  it("loads the provider, streams Markdown, saves the turn and starts a new chat", async () => {
    const { api, emit } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());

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
    const userMessage = screen.getByTestId("chat-user-message");
    const userCopy = within(userMessage).getByTestId("chat-user-copy");
    const userSpeak = within(userMessage).getByTestId("chat-user-speak");
    expect(userCopy).toHaveAttribute("aria-label", "复制消息");
    expect(userSpeak).toHaveAttribute("aria-label", "朗读消息");
    expect(within(userMessage).queryByTestId("chat-regenerate")).not.toBeInTheDocument();
    expect(within(userMessage).queryByTestId("chat-branch")).not.toBeInTheDocument();
    fireEvent.click(userCopy);
    await waitFor(() => expect(api.copy).toHaveBeenCalledWith("你好"));
    await waitFor(() => expect(userCopy).toHaveAttribute("aria-label", "已复制"));
    const speech = installSpeechStub();
    try {
      fireEvent.click(userSpeak);
      await waitFor(() => expect(speech.speak).toHaveBeenCalledTimes(1));
      expect(userSpeak).toHaveAttribute("aria-pressed", "true");
      expect(userSpeak).toHaveAttribute("aria-label", "停止朗读");
      expect(speech.speak.mock.calls[0][0]).toMatchObject({ text: "你好", lang: "zh-CN" });
      fireEvent.click(userSpeak);
      await waitFor(() => expect(speech.cancel).toHaveBeenCalled());
      expect(userSpeak).toHaveAttribute("aria-pressed", "false");
    } finally {
      speech.restore();
    }
    expect(sendButton()).toHaveAttribute("data-state", "stop");
    expect(screen.getByTestId("chat-messages")).not.toHaveClass("scrollbar-themed");
    expect(screen.getByTestId("chat-map")).toBeInTheDocument();

    emit({ requestId, type: "chunk", text: "你好，**世界**。" });
    await waitFor(
      () =>
        expect(screen.getByTestId("chat-assistant-message")).toHaveTextContent("你好，世界。"),
      { timeout: 4000 }
    );
    expect(screen.getByTestId("chat-assistant-text").querySelector("strong")).toHaveTextContent("世界");
    expect(sendButton()).toHaveAttribute("data-state", "stop");

    emit({ requestId, type: "done", elapsedMs: 1234 });
    await waitFor(() => expect(screen.getByTestId("chat-copy")).toBeInTheDocument());
    expect(sendButton()).toHaveAttribute("data-state", "send");
    expect(screen.getByTestId("chat-status")).toHaveAttribute("data-state", "done");
    expect(screen.getByTestId("chat-status")).toHaveTextContent("已完成 · 1s");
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
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.abort).toHaveBeenCalledWith(secondId));
    expect(screen.getAllByTestId("chat-assistant-message")[1]).toHaveTextContent("已停止生成");
    expect(sendButton()).toHaveAttribute("data-state", "send");

    fireEvent.click(screen.getByTestId("chat-new"));
    await waitFor(() => expect(api.newSession).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
  });

  it("regenerates an assistant reply in place and forks the conversation at that reply", async () => {
    const { api, emit } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());

    let sendCount = 0;
    const startTurn = async (text: string, answer: string) => {
      sendCount += 1;
      fireEvent.change(textarea(), { target: { value: text } });
      fireEvent.click(sendButton());
      await waitFor(() => expect(api.send).toHaveBeenCalledTimes(sendCount));
      const calls = (api.send as ReturnType<typeof vi.fn>).mock.calls;
      const [requestId] = calls[calls.length - 1] as [string, ChatWireMessage[]];
      emit({ requestId, type: "chunk", text: answer });
      emit({ requestId, type: "done", elapsedMs: 120 });
      await waitFor(() => expect(sendButton()).toHaveAttribute("data-state", "send"));
    };

    await startTurn("第一问", "旧回答一");
    await waitFor(() => expect(screen.getByTestId("chat-regenerate")).toBeInTheDocument());
    await startTurn("第二问", "旧回答二");
    await waitFor(() => expect(screen.getAllByTestId("chat-regenerate")).toHaveLength(2));
    expect(screen.getAllByTestId("chat-regenerate")[0]).not.toHaveAttribute("title");
    expect(screen.getAllByTestId("chat-branch")[0]).not.toHaveAttribute("title");
    await waitFor(() =>
      expect(
        (api.saveSession as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[1]
      ).toHaveLength(4)
    );

    const regenerateButtons = screen.getAllByTestId("chat-regenerate");
    fireEvent.click(regenerateButtons[regenerateButtons.length - 1]);
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(3));
    const [thirdId, thirdHistory] = (api.send as ReturnType<typeof vi.fn>).mock.calls[2] as [
      string,
      ChatWireMessage[],
    ];
    expect(thirdHistory).toEqual([
      { role: "user", content: "第一问" },
      { role: "assistant", content: "旧回答一" },
      { role: "user", content: "第二问" },
    ]);
    emit({ requestId: thirdId, type: "chunk", text: "新的第二回答" });
    await waitFor(
      () =>
        expect(screen.getAllByTestId("chat-assistant-text").at(-1)).toHaveTextContent("新的第二回答"),
      { timeout: 4000 }
    );
    emit({ requestId: thirdId, type: "done", elapsedMs: 90 });
    await waitFor(() => expect(sendButton()).toHaveAttribute("data-state", "send"));
    expect(screen.getAllByTestId("chat-assistant-message")).toHaveLength(2);
    expect(screen.getAllByTestId("chat-assistant-message")[1]).not.toHaveTextContent("旧回答二");
    await waitFor(() =>
      expect(
        (api.saveSession as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[1]
      ).toEqual([
        { role: "user", content: "第一问" },
        { role: "assistant", content: "旧回答一" },
        { role: "user", content: "第二问" },
        { role: "assistant", content: "新的第二回答" },
      ])
    );

    const branchButtons = screen.getAllByTestId("chat-branch");
    fireEvent.click(branchButtons[branchButtons.length - 1]);
    await waitFor(() => expect(api.branchSession).toHaveBeenCalledWith(3));
    expect(screen.queryByTestId("chat-empty")).not.toBeInTheDocument();
    expect(screen.getAllByTestId("chat-user-message")).toHaveLength(2);
    expect(screen.getAllByTestId("chat-assistant-message")).toHaveLength(2);
    expect(screen.getAllByTestId("chat-assistant-message")[1]).toHaveTextContent("新的第二回答");
  });

  it("supports image attachments, image-only turns and removing a pending image", async () => {
    const { api, emit } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());

    const fileInput = screen.getByTestId("chat-image-input") as HTMLInputElement;
    const file = new File(["fake-png"], "shot.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByTestId("chat-attachments")).toBeInTheDocument());
    expect(screen.getByTestId("chat-attachments").querySelector("img")).toHaveAttribute(
      "src",
      "data:image/jpeg;base64,QUJD0-shot.png"
    );

    // Remove and re-add the image before sending.
    fireEvent.click(screen.getByTestId("chat-image-remove"));
    await waitFor(() => expect(screen.queryByTestId("chat-attachments")).not.toBeInTheDocument());
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByTestId("chat-attachments")).toBeInTheDocument());

    // Image-only messages can be sent without text.
    expect(sendButton()).not.toBeDisabled();
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const [requestId, wire] = (api.send as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      ChatWireMessage[],
    ];
    expect(wire).toEqual([
      {
        role: "user",
        content: "",
        images: [{ mime: "image/jpeg", data: "QUJD0-shot.png" }],
      },
    ]);
    await waitFor(() => expect(screen.getByTestId("chat-message-images")).toBeInTheDocument());
    expect(screen.getByTestId("chat-message-images").querySelector("img")).toHaveAttribute(
      "src",
      "data:image/jpeg;base64,QUJD0-shot.png"
    );
    expect(screen.queryByTestId("chat-attachments")).not.toBeInTheDocument();

    // The saved user turn keeps its image payload; a finished turn persists it.
    emit({ requestId, type: "chunk", text: "我看到了图片" });
    emit({ requestId, type: "done", elapsedMs: 500 });
    await waitFor(() =>
      expect(api.saveSession).toHaveBeenCalledWith("session-1", [
        {
          role: "user",
          content: "",
          images: [{ mime: "image/jpeg", data: "QUJD0-shot.png" }],
        },
        { role: "assistant", content: "我看到了图片" },
      ])
    );
    expect(textarea().value).toBe("");

    // Text + image together also works.
    fireEvent.change(textarea(), { target: { value: "描述这张图" } });
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByTestId("chat-attachments")).toBeInTheDocument());
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    const [, secondWire] = (api.send as ReturnType<typeof vi.fn>).mock.calls[1] as [
      string,
      ChatWireMessage[],
    ];
    expect(secondWire[secondWire.length - 1]).toEqual({
      role: "user",
      content: "描述这张图",
      images: [{ mime: "image/jpeg", data: "QUJD0-shot.png" }],
    });
  });

  it("switches locale, toggles pin, closes menus with Escape and hides on the next Escape", async () => {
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
    expect(screen.getByTestId("chat-provider-menu")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("chat-provider-menu")).not.toBeInTheDocument();
    expect(api.hide).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(api.hide).toHaveBeenCalledTimes(1));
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
    expect(sendButton()).toHaveAttribute("data-state", "send");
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
    expect(sendButton()).toHaveAttribute("data-state", "stop");
    emitShow();
    await waitFor(() => expect(sendButton()).toHaveAttribute("data-state", "send"));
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

  it("keeps composer tool buttons icon-only and injects web search context without changing the user message", async () => {
    const { api, emit } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    expect(screen.getByTestId("chat-attach-image")).toHaveTextContent("");
    expect(screen.getByTestId("chat-web-search")).toHaveTextContent("");
    expect(screen.getByTestId("chat-web-search")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("chat-attach-image")).toHaveAttribute("data-tip");
    expect(screen.getByTestId("chat-web-search")).toHaveAttribute("data-tip");

    fireEvent.click(screen.getByTestId("chat-web-search"));
    expect(screen.getByTestId("chat-web-search")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("chat-web-search")).toHaveClass("is-active");
    fireEvent.change(textarea(), { target: { value: "火星上有水吗" } });
    fireEvent.click(sendButton());
    expect(api.webSearch).not.toHaveBeenCalled();
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const [requestId, wire] = (api.send as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      ChatWireMessage[],
    ];
    expect(wire[0].content).toBe("火星上有水吗");
    expect(wire[0].webAccess).toBe(true);
    expect(wire[0].webContext).toBeUndefined();
    expect(screen.getByTestId("chat-status")).toHaveAttribute("data-state", "thinking");
    emit({ requestId, type: "status", state: "researching", detail: "火星 水" });
    await waitFor(() =>
      expect(screen.getByTestId("chat-status")).toHaveAttribute("data-state", "researching")
    );
    expect(screen.getByTestId("chat-status")).toHaveTextContent("火星 水");
    emit({ requestId, type: "status", state: "analyzing", detail: "https://example.com/mars" });
    await waitFor(() =>
      expect(screen.getByTestId("chat-status")).toHaveAttribute("data-state", "analyzing")
    );
    expect(screen.getByTestId("chat-status")).toHaveTextContent("https://example.com/mars");
    emit({ requestId, type: "status", state: "writing" });
    await waitFor(() =>
      expect(screen.getByTestId("chat-status")).toHaveAttribute("data-state", "writing")
    );
    emit({ requestId, type: "chunk", text: "有证据支持。" });
    emit({ requestId, type: "done", elapsedMs: 80 });
    await waitFor(() => expect(sendButton()).toHaveAttribute("data-state", "send"));
    expect(screen.getByTestId("chat-status")).toHaveAttribute("data-state", "done");
    fireEvent.click(screen.getByTestId("chat-web-search"));
    expect(screen.getByTestId("chat-web-search")).toHaveAttribute("aria-pressed", "false");
  });

  it("opens slash instructions anywhere, shows the chosen command icon and sends its prompt separately", async () => {
    const { api } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());

    fireEvent.change(textarea(), { target: { value: "/" } });
    textarea().setSelectionRange(1, 1);
    fireEvent.select(textarea());
    await waitFor(() => expect(screen.getByTestId("chat-slash-menu")).toBeInTheDocument());
    const ids = screen
      .getAllByRole("option")
      .map((node) => node.getAttribute("data-testid"));
    expect(ids).toEqual([
      "chat-slash-option-translate",
      "chat-slash-option-summarize",
      "chat-slash-option-explain",
      "chat-slash-option-code",
      "chat-slash-option-custom-test",
    ]);
    expect(screen.queryByTestId("chat-slash-option-polish")).not.toBeInTheDocument();
    expect(screen.getByTestId("chat-slash-option-custom-test")).toHaveTextContent("/测试指令");

    // Enter selects the highlighted command: the token disappears, the icon
    // stays in the input and no prompt text is inserted into the message.
    fireEvent.keyDown(textarea(), { key: "Enter", code: "Enter" });
    await waitFor(() => expect(textarea().value).toBe(""));
    expect(screen.getByTestId("chat-active-instruction")).toHaveAttribute(
      "data-instruction-id",
      "translate"
    );
    expect(api.send).not.toHaveBeenCalled();
    expect(screen.queryByTestId("chat-slash-menu")).not.toBeInTheDocument();
    fireEvent.keyDown(textarea(), { key: "Backspace", code: "Backspace" });
    await waitFor(() => expect(screen.queryByTestId("chat-active-instruction")).not.toBeInTheDocument());
    expect(textarea().value).toBe("");

    fireEvent.change(textarea(), { target: { value: "/" } });
    textarea().setSelectionRange(1, 1);
    fireEvent.select(textarea());
    await waitFor(() => expect(screen.getByTestId("chat-slash-option-translate")).toBeInTheDocument());
    fireEvent.keyDown(textarea(), { key: "Enter", code: "Enter" });
    await waitFor(() => expect(screen.getByTestId("chat-active-instruction")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("chat-clear-instruction"));
    expect(screen.queryByTestId("chat-active-instruction")).not.toBeInTheDocument();

    // Commands can be invoked in the middle of an existing draft.
    fireEvent.change(textarea(), { target: { value: "请帮我 /测试" } });
    textarea().setSelectionRange("请帮我 /测试".length, "请帮我 /测试".length);
    fireEvent.select(textarea());
    await waitFor(() => expect(screen.getByTestId("chat-slash-option-custom-test")).toBeInTheDocument());
    expect(screen.queryByTestId("chat-slash-option-translate")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("chat-slash-option-custom-test"));
    await waitFor(() => expect(textarea().value).toBe("请帮我 "));
    expect(screen.getByTestId("chat-active-instruction")).toHaveAttribute(
      "data-instruction-id",
      "custom-test"
    );
    fireEvent.change(textarea(), { target: { value: "请帮我 看一下" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const [, wire] = (api.send as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      ChatWireMessage[],
    ];
    expect(wire[0]).toEqual({
      role: "user",
      content: "请帮我 看一下",
      instruction: { id: "custom-test", name: "测试指令", prompt: "这是测试指令：" },
    });
    await waitFor(() => expect(screen.getByTestId("chat-message-instruction")).toHaveTextContent("测试指令"));
    expect(screen.queryByTestId("chat-active-instruction")).not.toBeInTheDocument();
  });

  it("persists a failed assistant turn and restores it when reopening the window", async () => {
    const { api, emit } = makeChatApi();
    const first = render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    fireEvent.change(textarea(), { target: { value: "触发失败" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const [requestId] = (api.send as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      ChatWireMessage[],
    ];
    emit({
      requestId,
      type: "error",
      message: "在线模型只返回了推理内容，没有生成正文。",
      hint: "请提高最大输出 token。",
    });
    await waitFor(() =>
      expect(screen.getByTestId("chat-message-error")).toHaveTextContent("只返回了推理内容")
    );
    await waitFor(() => {
      const calls = (api.saveSession as ReturnType<typeof vi.fn>).mock.calls;
      const lastWire = calls.at(-1)?.[1] as ChatWireMessage[];
      expect(lastWire.at(-1)).toMatchObject({
        role: "assistant",
        content: "",
        error: {
          message: "在线模型只返回了推理内容，没有生成正文。",
          hint: "请提高最大输出 token。",
        },
      });
    });

    first.unmount();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() =>
      expect(screen.getByTestId("chat-message-error")).toHaveTextContent("只返回了推理内容")
    );
    expect(screen.getByTestId("chat-status")).toHaveAttribute("data-state", "error");
  });

  it("renames a conversation from the history drawer with Enter and keeps it after reload", async () => {
    const { api, emit } = makeChatApi();
    render(<ChatWindow api={api} initialLocale="zh" />);
    await waitFor(() => expect(screen.getByTestId("chat-empty")).toBeInTheDocument());
    fireEvent.change(textarea(), { target: { value: "原对话" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    const [requestId] = (api.send as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      ChatWireMessage[],
    ];
    emit({ requestId, type: "chunk", text: "回答" });
    emit({ requestId, type: "done", elapsedMs: 20 });
    await waitFor(() => expect(sendButton()).toHaveAttribute("data-state", "send"));

    fireEvent.click(screen.getByTestId("chat-history-open"));
    await waitFor(() => expect(screen.getByTestId("chat-history")).toBeInTheDocument());
    expect(screen.getByTestId("chat-history-rename")).toBeInTheDocument();
    expect(screen.getByTestId("chat-history-delete")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("chat-history-rename"));
    const renameInput = await screen.findByTestId("chat-history-rename-input");
    expect(renameInput).toHaveValue("原对话");
    fireEvent.change(renameInput, { target: { value: "  新名字  " } });
    fireEvent.keyDown(renameInput, { key: "Enter", code: "Enter" });
    await waitFor(() =>
      expect(api.renameSession).toHaveBeenCalledWith("session-1", "新名字")
    );
    await waitFor(() => expect(screen.getByTestId("chat-history")).toHaveTextContent("新名字"));
    expect(screen.queryByTestId("chat-history-rename-input")).not.toBeInTheDocument();
  });
});
