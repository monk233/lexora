import { invokeSafe, subscribeQuickEvent } from "@/lib/tauri";

export type ChatRole = "user" | "assistant";

/** Wire message sent to / loaded from the backend (role + content only). */
export interface ChatWireMessage {
  role: ChatRole;
  content: string;
  quote?: string;
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  preview: string;
  updatedAt: number;
  messageCount: number;
}

export interface ChatProviderInfo {
  mode: string;
  label: string;
  ready: boolean;
  localState: string;
  hint: string;
  onlineConfigured: boolean;
}

export interface ChatReadyResult {
  ok: boolean;
  error?: string;
  settings?: { enabled: boolean; hotkey: string; systemPrompt: string; pinned?: boolean };
  locale?: string;
  messages?: ChatWireMessage[];
  activeId?: string;
  sessions?: ChatSessionSummary[];
  pendingContext?: string | null;
  provider?: ChatProviderInfo;
}

export interface ChatStreamEvent {
  requestId: string;
  type: "chunk" | "done" | "error";
  text?: string;
  message?: string;
  hint?: string;
  elapsedMs?: number;
}

export interface ChatCommandResult {
  ok: boolean;
  error?: string;
  hint?: string;
}

export interface ChatSessionResult extends ChatCommandResult {
  messages?: ChatWireMessage[];
  activeId?: string;
  sessions?: ChatSessionSummary[];
}

export interface ChatApi {
  ready(): Promise<ChatReadyResult>;
  open(): Promise<ChatCommandResult>;
  hide(): Promise<ChatCommandResult>;
  dragPanel(dx: number, dy: number): Promise<ChatCommandResult>;
  setPinned(pinned: boolean): Promise<ChatCommandResult & { pinned?: boolean }>;
  send(requestId: string, messages: ChatWireMessage[]): Promise<ChatCommandResult>;
  abort(requestId: string): Promise<ChatCommandResult>;
  saveSession(sessionId: string | null, messages: ChatWireMessage[]): Promise<ChatSessionResult>;
  clearSession(): Promise<ChatCommandResult>;
  newSession(): Promise<ChatSessionResult>;
  selectSession(id: string): Promise<ChatSessionResult>;
  deleteSession(id: string): Promise<ChatSessionResult>;
  openSettings(): Promise<ChatCommandResult>;
  copy(text: string): Promise<ChatCommandResult>;
  attachLastSelection(): Promise<ChatCommandResult>;
  clearContext(): Promise<ChatCommandResult>;
  onStreamEvent(callback: (payload: ChatStreamEvent) => void): () => void;
  onShow(callback: () => void): () => void;
  onLocale(callback: (locale: string) => void): () => void;
  onContext(callback: (text: string) => void): () => void;
}

function call<T extends ChatCommandResult = ChatCommandResult>(
  command: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  return invokeSafe<T & Record<string, unknown>>(command, args) as unknown as Promise<T>;
}

export const chatAPI: ChatApi = {
  ready: () => call<ChatReadyResult>("chat_ready"),
  open: () => call("chat_open"),
  hide: () => call("chat_hide"),
  dragPanel: (dx, dy) =>
    call("chat_drag_panel", { dx: Number(dx) || 0, dy: Number(dy) || 0 }),
  setPinned: (pinned) => call("chat_set_pinned", { pinned: !!pinned }),
  send: (requestId, messages) =>
    call("chat_send", {
      requestId: String(requestId ?? ""),
      messages: messages.map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.quote ? { quote: message.quote } : {}),
      })),
    }),
  abort: (requestId) =>
    call("chat_abort", { requestId: String(requestId ?? "") }),
  saveSession: (sessionId, messages) =>
    call<ChatSessionResult>("chat_save_session", {
      sessionId: sessionId ?? null,
      messages: messages.map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.quote ? { quote: message.quote } : {}),
      })),
    }),
  clearSession: () => call("chat_clear_session"),
  newSession: () => call<ChatSessionResult>("chat_new_session"),
  selectSession: (id) => call<ChatSessionResult>("chat_select_session", { id: String(id ?? "") }),
  deleteSession: (id) => call<ChatSessionResult>("chat_delete_session", { id: String(id ?? "") }),
  openSettings: () => call("chat_open_settings"),
  copy: (text) => call("chat_copy", { text: String(text ?? "") }),
  attachLastSelection: () => call("chat_attach_last_selection"),
  clearContext: () => call("chat_clear_context"),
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
  onContext: (callback) =>
    subscribeQuickEvent<{ text?: string }>(
      "chat-context",
      (payload) => {
        const text = payload && typeof payload === "object" ? payload.text : "";
        if (typeof text === "string" && text.trim()) callback(text);
      },
      "chat"
    ),
};
