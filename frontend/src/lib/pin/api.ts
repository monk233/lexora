import { invokeSafe, subscribeWindowEvent } from "@/lib/tauri";

import type {
  PinApi,
  PinEditWindowResult,
  PinReadyResult,
  PinStatePayload,
} from "./model";

export const pinAPI: PinApi = {
  ready: (id) =>
    invokeSafe("pin_ready", { id: Number(id) || 0 }) as unknown as Promise<PinReadyResult>,
  drag: (id, dx, dy) =>
    invokeSafe("pin_drag", { id: Number(id) || 0, dx: Number(dx) || 0, dy: Number(dy) || 0 }),
  copy: (id) => invokeSafe("pin_copy", { id: Number(id) || 0 }),
  close: (id) => invokeSafe("pin_close", { id: Number(id) || 0 }),
  zoom: (id, zoom) =>
    invokeSafe("pin_zoom", { id: Number(id) || 0, zoom: Number(zoom) || 0 }) as unknown as Promise<PinReadyResult>,
  editWindow: (id, editing, toolbarHeight, toolbarWidth) =>
    invokeSafe("pin_edit_window", {
      id: Number(id) || 0,
      editing: editing === true,
      toolbarHeight: Number(toolbarHeight) || 0,
      toolbarWidth: Number(toolbarWidth) || 0,
    }) as unknown as Promise<PinEditWindowResult>,
  skill: (id, requestId, action, skillId, targetLang, annotations) =>
    invokeSafe("pin_skill", {
      id: Number(id) || 0,
      requestId: String(requestId == null ? "" : requestId),
      action: String(action == null ? "" : action),
      skillId: String(skillId == null ? "" : skillId),
      targetLang: String(targetLang == null ? "" : targetLang),
      annotations: annotations ? String(annotations) : "",
    }),
  exportAnnotations: (id, annotations, apply) =>
    invokeSafe("pin_export_annotations", {
      id: Number(id) || 0,
      annotations: annotations ? String(annotations) : "",
      apply: apply === true,
    }),
  onClose: (id, callback) =>
    subscribeWindowEvent<{ id?: number }>("pin-close", `pin-${id}`, (payload) => {
      if (payload && Number(payload.id) > 0 && Number(payload.id) !== id) return;
      callback(payload);
    }),
};

export async function readPinState(): Promise<PinStatePayload | null> {
  const result = await invokeSafe<PinStatePayload>("get_state");
  if (!result || result.ok === false) return null;
  return result as unknown as PinStatePayload;
}
