/* Frameless-window bridge shared by the floating start capsule and preview.
 * Tauri grants these commands through capabilities/default.json. */
export interface RecordWindowControls {
  startDragging?: () => Promise<void> | void;
  minimize?: () => Promise<void> | void;
  toggleMaximize?: () => Promise<void> | void;
}

export function recordWindowControls(): RecordWindowControls | undefined {
  const globalWindow = window as unknown as {
    __TAURI__?: { window?: { getCurrentWindow?: () => RecordWindowControls } };
  };
  try {
    return globalWindow.__TAURI__?.window?.getCurrentWindow?.();
  } catch {
    return undefined;
  }
}

export function runRecordWindowAction(action: (() => Promise<void> | void) | undefined): void {
  try {
    void Promise.resolve(action?.()).catch(() => undefined);
  } catch {
    /* window controls are optional outside Tauri */
  }
}
