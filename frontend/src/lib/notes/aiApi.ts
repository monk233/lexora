import { invokeSafe, subscribeQuickEvent } from "@/lib/tauri";
import type { ChatWireMessage } from "@/lib/chat/api";

export interface NotesAiEvent {
  requestId: string;
  type: "chunk" | "status" | "done" | "error";
  text?: string;
  message?: string;
  hint?: string;
  elapsedMs?: number;
  state?: string;
  detail?: string;
}

export interface NotesAiCommandResult {
  ok: boolean;
  error?: string;
  hint?: string;
}

export interface NotesAiApi {
  send(requestId: string, messages: ChatWireMessage[]): Promise<NotesAiCommandResult>;
  abort(requestId: string): Promise<NotesAiCommandResult>;
  onStreamEvent(callback: (payload: NotesAiEvent) => void): () => void;
}

/**
 * In-note AI transport. Uses the same Rust EngineService/chat model channel as
 * the chat window, but its own task slot and events are addressed to `notes`.
 */
export const notesAiAPI: NotesAiApi = {
  send: (requestId, messages) =>
    invokeSafe<NotesAiCommandResult & Record<string, unknown>>("notes_ai_send", {
      requestId: String(requestId ?? ""),
      messages: messages.map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.images?.length
          ? { images: message.images.map((image) => ({ mime: image.mime, data: image.data })) }
          : {}),
        ...(message.webContext ? { webContext: message.webContext } : {}),
        ...(message.webAccess ? { webAccess: true } : {}),
      })),
    }) as unknown as Promise<NotesAiCommandResult>,
  abort: (requestId) =>
    invokeSafe<NotesAiCommandResult & Record<string, unknown>>("notes_ai_abort", {
      requestId: String(requestId ?? ""),
    }) as unknown as Promise<NotesAiCommandResult>,
  onStreamEvent: (callback) =>
    subscribeQuickEvent<NotesAiEvent>("notes-ai-event", (payload) => {
      if (!payload || typeof payload !== "object") return;
      callback(payload);
    }, "notes"),
};
