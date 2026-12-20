/* Real Tauri adapter for the picker windows (R2 P3).
 *
 * Mirrors the legacy `window.pickerAPI` surface from web/shared/tauri-api.js:
 * same command names and argument names, every command resolves through
 * invokeSafe, and every event subscription is pinned to this window's label
 * (contract §4.3: never listen with the default `Any` target).
 */
import { invokeSafe, subscribeWindowEvent } from "@/lib/tauri";

import type {
  PickerApi,
  PickerDataPayload,
  PickerFollowupHistoryEntry,
  PickerImagePayload,
  PickerResult,
  PickerStreamEvent,
  PickerSurface,
} from "./model";

const TOOLBAR_SURFACE_PATTERN = /(?:^|[?&])surface=toolbar(?:&|$)/;

/** Same surface detection as the legacy pickerAPI (`?surface=toolbar`). */
export function detectPickerSurface(search?: string): PickerSurface {
  const query = search === undefined ? String(window.location?.search || "") : String(search);
  return TOOLBAR_SURFACE_PATTERN.test(query) ? "toolbar" : "panel";
}

/**
 * Events are addressed to the current Tauri window label. When the global
 * bridge is unavailable (unit tests / plain browser preview) we fall back to
 * the deterministic label for the surface.
 */
export function resolvePickerLabel(surface: PickerSurface, view: Window = window): string {
  try {
    const tauri = (view as unknown as { __TAURI__?: { window?: { getCurrentWindow?: () => { label?: unknown } } } })
      .__TAURI__;
    const label = tauri?.window?.getCurrentWindow?.()?.label;
    if (typeof label === "string" && label) return label;
  } catch {
    /* fall through to the deterministic label */
  }
  return surface === "toolbar" ? "picker-toolbar" : "picker";
}

function call(
  command: string,
  args: Record<string, unknown> = {}
): Promise<PickerResult> {
  return invokeSafe<Record<string, unknown>>(command, args) as unknown as Promise<PickerResult>;
}

function stringArg(value: unknown): string {
  return String(value == null ? "" : value);
}

function historyArg(value: unknown): PickerFollowupHistoryEntry[] {
  return Array.isArray(value) ? (value as PickerFollowupHistoryEntry[]) : [];
}

/** Builds the bridge for a surface/label pair (exported for tests). */
export function createPickerApi(
  surface: PickerSurface = detectPickerSurface(),
  label: string = resolvePickerLabel(surface)
): PickerApi {
  const dataEvent = surface === "toolbar" ? "picker-toolbar-data" : "picker-data";
  const hiddenEvent = surface === "toolbar" ? "picker-toolbar-hidden" : "picker-hidden";

  return {
    surface,
    live: typeof window !== "undefined" && !!window.__TAURI__,

    ready: () => call("picker_ready", { surface }),
    onData: (callback) =>
      subscribeWindowEvent<PickerDataPayload>(dataEvent, label, (payload) => callback(payload)),
    onHidden: (callback) => subscribeWindowEvent<unknown>(hiddenEvent, label, () => callback()),
    onRunSkill: (callback) =>
      subscribeWindowEvent<{ skill?: unknown } | null>("picker-run-skill", label, (payload) =>
        callback(payload)
      ),
    onImage: (callback) =>
      subscribeWindowEvent<PickerImagePayload>("picker-image", label, (payload) => callback(payload)),
    onTranslateEvent: (callback) =>
      subscribeWindowEvent<PickerStreamEvent>("translate-event", label, (payload) => callback(payload)),

    close: () => call("picker_close", { surface }),
    pin: (pinned, remember) =>
      call("picker_pin", { pinned: !!pinned, remember: remember === true }),
    panelState: (open) => call("picker_panel_state", { open: !!open }),
    activate: (active) => call("picker_activate", { active: !!active }),
    resize: (width, height) =>
      call("picker_resize", { width: Number(width), height: Number(height), surface }),
    runToolbarSkill: (skill) =>
      call("picker_toolbar_run_skill", { skill: stringArg(skill) }),
    copy: (text) => call("picker_copy", { text: stringArg(text) }),
    sendToChat: (text) => call("chat_attach_context", { text: stringArg(text) }),
    openSettings: () => call("picker_open_settings", {}),
    translate: (requestId, text, targetLang) =>
      call("picker_translate", {
        requestId: stringArg(requestId),
        text: stringArg(text),
        targetLang: stringArg(targetLang),
      }),
    abortTranslate: (requestId) =>
      call("picker_abort_translate", { requestId: stringArg(requestId) }),
    assist: (requestId, action, text) =>
      call("picker_assist", {
        requestId: stringArg(requestId),
        action: stringArg(action),
        text: stringArg(text),
      }),
    customSkill: (requestId, skillId, text, programName) =>
      call("picker_custom_skill", {
        requestId: stringArg(requestId),
        skillId: stringArg(skillId),
        text: stringArg(text),
        programName: stringArg(programName),
      }),
    polish: (requestId, text) =>
      call("picker_polish", { requestId: stringArg(requestId), text: stringArg(text) }),
    followup: (requestId, text, previousAnswer, question, history) =>
      call("picker_followup", {
        requestId: stringArg(requestId),
        text: stringArg(text),
        previousAnswer: stringArg(previousAnswer),
        question: stringArg(question),
        history: historyArg(history),
      }),
  captureRetry: (requestId, targetLang) =>
    call("capture_retry", {
      requestId: stringArg(requestId),
      targetLang: stringArg(targetLang),
    }),
  captureSwitchSkill: (requestId, action, skillId, targetLang) =>
    call("capture_switch_skill", {
      requestId: stringArg(requestId),
      action: stringArg(action),
      skillId: stringArg(skillId),
      targetLang: stringArg(targetLang),
    }),
    captureFollowup: (requestId, question, previousAnswer, history) =>
      call("capture_followup", {
        requestId: stringArg(requestId),
        question: stringArg(question),
        previousAnswer: stringArg(previousAnswer),
        history: historyArg(history),
      }),
    openExternal: (url) => call("open_external", { url: stringArg(url) }),
    cancelFollowups: (requestId) =>
      call("cancel_followups", { requestId: stringArg(requestId) }),
    generateFollowups: (requestId, skill, source, initialAnswer, history) =>
      call("generate_followups", {
        requestId: stringArg(requestId),
        skill: stringArg(skill),
        source: stringArg(source),
        initialAnswer: stringArg(initialAnswer),
        history: historyArg(history),
      }),
    dragPanel: (dx, dy) =>
      call("picker_drag_panel", { dx: Number(dx) || 0, dy: Number(dy) || 0 }),
    disableInApp: (programName) =>
      call("picker_disable_in_app", { programName: stringArg(programName) }),
    disableTool: () => call("picker_disable_tool", {}),
    startCapture: (presetSkillId) =>
      call("start_capture", { presetSkillId: stringArg(presetSkillId) }),
    updateSettings: (patch) => call("update_settings", { patch: patch || {} }),
  };
}

export const pickerSurface: PickerSurface = detectPickerSurface();
export const pickerLabel: string = resolvePickerLabel(pickerSurface);
export const pickerAPI: PickerApi = createPickerApi(pickerSurface, pickerLabel);
