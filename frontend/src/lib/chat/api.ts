import { invokeSafe, subscribeQuickEvent } from "@/lib/tauri";

export type ChatRole = "user" | "assistant";

export interface ChatImage {
  mime: string;
  /** Base64 payload without a `data:` URL prefix. */
  data: string;
}

/** Wire message sent to / loaded from the backend. */
export interface ChatWireMessage {
  role: ChatRole;
  content: string;
  images?: ChatImage[];
  instruction?: ChatInstructionUse;
  webContext?: string;
  webAccess?: boolean;
  /** Persisted generation failure; shown in history, dropped from model context. */
  error?: { message: string; hint?: string };
}

export interface ChatToolsInfo {
  webEnabled: boolean;
  webReady: boolean;
  keyReady: boolean;
  tts: { enabled: boolean; ready: boolean; voiceId: string };
}

export interface ChatWebSource {
  title: string;
  url: string;
  snippet: string;
  summary?: string;
  content?: string;
  origin?: string;
  error?: string;
}

export interface ToolSearchResult extends ChatCommandResult {
  context?: string;
  sources?: ChatWebSource[];
  query?: string;
}

export interface ToolTtsResult extends ChatCommandResult {
  audioBase64?: string;
  mime?: string;
  voiceId?: string;
}

export interface ChatInstructionUse {
  id: string;
  name: string;
  prompt: string;
}

export interface ChatProviderInfo {
  mode: string;
  label: string;
  ready: boolean;
  localState: string;
  hint: string;
  onlineConfigured: boolean;
}

export interface ChatProviderOption {
  id: string;
  kind: "local" | "online";
  preset: string;
  detail: string;
  configured: boolean;
  current: boolean;
}

export interface ChatInstruction {
  id: string;
  name: string;
  prompt: string;
  builtin: boolean;
  enabled: boolean;
}

export interface ChatReadyResult {
  ok: boolean;
  error?: string;
  settings?: { enabled: boolean; hotkey: string; systemPrompt: string; pinned?: boolean };
  locale?: string;
  messages?: ChatWireMessage[];
  activeId?: string;
  sessions?: ChatSessionSummary[];
  providers?: ChatProviderOption[];
  instructions?: ChatInstruction[];
  tools?: ChatToolsInfo;
  provider?: ChatProviderInfo;
}

export interface ChatStreamEvent {
  requestId: string;
  type: "chunk" | "status" | "done" | "error";
  text?: string;
  message?: string;
  hint?: string;
  elapsedMs?: number;
  state?: string;
  detail?: string;
}

export interface ChatCommandResult {
  ok: boolean;
  error?: string;
  hint?: string;
  pinned?: boolean;
  id?: string;
}

export interface ChatSessionResult extends ChatCommandResult {
  messages?: ChatWireMessage[];
  activeId?: string;
  sessions?: ChatSessionSummary[];
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  preview: string;
  updatedAt: number;
  messageCount: number;
}

export interface ChatApi {
  ready(): Promise<ChatReadyResult>;
  open(): Promise<ChatCommandResult>;
  hide(): Promise<ChatCommandResult>;
  dragPanel(dx: number, dy: number): Promise<ChatCommandResult>;
  setPinned(pinned: boolean): Promise<ChatCommandResult>;
  selectProvider(id: string): Promise<ChatCommandResult>;
  send(requestId: string, messages: ChatWireMessage[]): Promise<ChatCommandResult>;
  abort(requestId: string): Promise<ChatCommandResult>;
  saveSession(sessionId: string | null, messages: ChatWireMessage[]): Promise<ChatSessionResult>;
  clearSession(): Promise<ChatCommandResult>;
  newSession(): Promise<ChatSessionResult>;
  branchSession(messageIndex: number): Promise<ChatSessionResult>;
  selectSession(id: string): Promise<ChatSessionResult>;
  deleteSession(id: string): Promise<ChatSessionResult>;
  renameSession(id: string, title: string): Promise<ChatSessionResult>;
  openSettings(): Promise<ChatCommandResult>;
  copy(text: string): Promise<ChatCommandResult>;
  webSearch(query: string): Promise<ToolSearchResult>;
  tts(text: string, voiceId?: string): Promise<ToolTtsResult>;
  onStreamEvent(callback: (payload: ChatStreamEvent) => void): () => void;
  onShow(callback: () => void): () => void;
  onLocale(callback: (locale: string) => void): () => void;
}

function call<T extends ChatCommandResult = ChatCommandResult>(
  command: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  return invokeSafe<T & Record<string, unknown>>(command, args) as unknown as Promise<T>;
}

function wire(messages: ChatWireMessage[]): ChatWireMessage[] {
  return messages.map((message) => ({
    role: message.role,
    content: message.content,
    ...(message.images && message.images.length > 0
      ? { images: message.images.map((image) => ({ mime: image.mime, data: image.data })) }
      : {}),
    ...(message.instruction
      ? {
          instruction: {
            id: message.instruction.id,
            name: message.instruction.name,
            prompt: message.instruction.prompt,
          },
        }
      : {}),
    ...(message.webContext ? { webContext: message.webContext } : {}),
    ...(message.webAccess ? { webAccess: true } : {}),
    ...(message.error
      ? { error: { message: message.error.message, ...(message.error.hint ? { hint: message.error.hint } : {}) } }
      : {}),
  }));
}

export const chatAPI: ChatApi = {
  ready: () => call<ChatReadyResult>("chat_ready"),
  open: () => call("chat_open"),
  hide: () => call("chat_hide"),
  dragPanel: (dx, dy) =>
    call("chat_drag_panel", { dx: Number(dx) || 0, dy: Number(dy) || 0 }),
  setPinned: (pinned) => call("chat_set_pinned", { pinned: !!pinned }),
  selectProvider: (id) => call("chat_select_provider", { id: String(id ?? "") }),
  send: (requestId, messages) =>
    call("chat_send", {
      requestId: String(requestId ?? ""),
      messages: wire(messages),
    }),
  abort: (requestId) =>
    call("chat_abort", { requestId: String(requestId ?? "") }),
  saveSession: (sessionId, messages) =>
    call<ChatSessionResult>("chat_save_session", {
      sessionId: sessionId ?? null,
      messages: wire(messages),
    }),
  clearSession: () => call("chat_clear_session"),
  newSession: () => call<ChatSessionResult>("chat_new_session"),
  branchSession: (messageIndex) =>
    call<ChatSessionResult>("chat_branch_session", {
      messageIndex: Math.max(0, Math.floor(Number(messageIndex) || 0)),
    }),
  selectSession: (id) => call<ChatSessionResult>("chat_select_session", { id: String(id ?? "") }),
  deleteSession: (id) => call<ChatSessionResult>("chat_delete_session", { id: String(id ?? "") }),
  renameSession: (id, title) =>
    call<ChatSessionResult>("chat_rename_session", {
      id: String(id ?? ""),
      title: String(title ?? ""),
    }),
  openSettings: () => call("chat_open_settings"),
  copy: (text) => call("chat_copy", { text: String(text ?? "") }),
  webSearch: (query) => call<ToolSearchResult>("tools_web_search", { query: String(query ?? "") }),
  tts: (text, voiceId) =>
    call<ToolTtsResult>("tools_tts", {
      text: String(text ?? ""),
      ...(voiceId ? { voiceId } : {}),
    }),
  onStreamEvent: (callback) =>
    subscribeQuickEvent<ChatStreamEvent>(
      "chat-event",
      (payload) => {
        if (!payload || typeof payload !== "object") return;
        callback(payload);
      },
      "chat"
    ),
  onShow: (callback) =>
    subscribeQuickEvent<unknown>("chat-show", () => callback(), "chat"),
  onLocale: (callback) =>
    subscribeQuickEvent<{ locale?: string } | string>(
      "chat-locale",
      (payload) => {
        const locale =
          typeof payload === "string"
            ? payload
            : payload && typeof payload === "object"
              ? payload.locale
              : "";
        if (typeof locale === "string" && locale) callback(locale);
      },
      "chat"
    ),
};
