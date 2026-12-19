import { invokeSafe, subscribeQuickEvent } from "@/lib/tauri";
import type {
  QuickApi,
  QuickLocalePayload,
  QuickReadyResult,
  QuickResult,
  QuickStreamEvent,
} from "./model";

function call<T extends object = Record<string, unknown>>(
  command: string,
  args: Record<string, unknown> = {}
) {
  return invokeSafe<T>(command, args) as Promise<
    QuickResult & { ok: boolean; error?: string; hint?: string }
  >;
}

/**
 * Typed wrapper around the legacy `window.quickAPI` command/event surface.
 * Every command keeps its name, argument names, string coercion and resolved
 * `{ok}` shape from web/shared/tauri-api.js.
 */
export const quickAPI: QuickApi = {
  ready: () => call("quick_ready") as unknown as Promise<QuickReadyResult>,
  hide: () => call("quick_hide"),
  pin: (pinned) => call("quick_pin", { pinned: !!pinned }),
  setTargetLang: (targetLang) =>
    call("quick_set_target_lang", {
      targetLang: String(targetLang == null ? "" : targetLang),
    }),
  setSourceLang: (sourceLang) =>
    call("quick_set_source_lang", {
      sourceLang: String(sourceLang == null ? "auto" : sourceLang),
    }),
  translate: (requestId, text, targetLang, sourceLang) =>
    call("quick_translate", {
      requestId: String(requestId == null ? "" : requestId),
      text: String(text == null ? "" : text),
      targetLang: String(targetLang == null ? "" : targetLang),
      sourceLang: String(sourceLang == null ? "" : sourceLang),
    }),
  abortTranslate: (requestId) =>
    call("quick_abort_translate", {
      requestId: String(requestId == null ? "" : requestId),
    }),
  historyList: () => call("quick_history_list"),
  historyDelete: (id) => call("quick_history_delete", { id: String(id == null ? "" : id) }),
  historyClear: () => call("quick_history_clear"),
  copy: (text) => call("quick_copy", { text: String(text == null ? "" : text) }),
  resize: (width, height) =>
    call("quick_resize", {
      width: Math.round(Number(width) || 0),
      height: Math.round(Number(height) || 0),
    }),
  dragPanel: (dx, dy) =>
    call("quick_drag_panel", {
      dx: Number(dx) || 0,
      dy: Number(dy) || 0,
    }),
  onTranslateEvent: (callback) =>
    subscribeQuickEvent<QuickStreamEvent>("translate-event", (payload) => {
      if (!payload || typeof payload !== "object") return;
      callback(payload);
    }),
  onShow: (callback) =>
    subscribeQuickEvent<unknown>("quick-show", (payload) => callback(payload)),
  onLocale: (callback) =>
    subscribeQuickEvent<QuickLocalePayload | string>("quick-locale", (payload) => callback(payload)),
};
