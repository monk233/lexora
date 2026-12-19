/* Global UI-motion preference.
 *
 * The persisted value lives in settings (`app.animations`) and is mirrored to
 * localStorage so every Lexora window can apply it immediately at bootstrap.
 * A BroadcastChannel keeps already-open windows (picker, capture, pin, quick,
 * long-shot) in sync with the settings window without extra Tauri commands.
 */

export const ANIMATION_STORAGE_KEY = "lexora.animations";
export const ANIMATION_CHANNEL_NAME = "lexora-animations";

const ROOT_ATTR = "animations";
let initialized = false;
let channel: BroadcastChannel | null = null;

function safeStorageGet(): string | null {
  try {
    return window.localStorage.getItem(ANIMATION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function safeStorageSet(enabled: boolean): void {
  try {
    window.localStorage.setItem(ANIMATION_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    /* private mode / disabled storage: the DOM attribute still works */
  }
}

export function animationsEnabled(): boolean {
  return safeStorageGet() !== "0";
}

function applyAttribute(enabled: boolean): void {
  document.documentElement.dataset[ROOT_ATTR] = enabled ? "on" : "off";
}

/** Applies a preference to this window and broadcasts it to all other windows. */
export function setAnimationsEnabled(enabled: boolean): void {
  const next = enabled !== false;
  const serialized = next ? "1" : "0";
  if (
    safeStorageGet() === serialized &&
    document.documentElement.dataset[ROOT_ATTR] === (next ? "on" : "off")
  ) {
    return;
  }
  safeStorageSet(next);
  applyAttribute(next);
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel ??= new BroadcastChannel(ANIMATION_CHANNEL_NAME);
      channel.postMessage({ animations: next });
    }
  } catch {
    /* BroadcastChannel unavailable: other windows follow on next bootstrap */
  }
}

/** Called once from every window bootstrap. */
export function initAnimationPreference(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  applyAttribute(animationsEnabled());

  window.addEventListener("storage", (event) => {
    if (event.key !== ANIMATION_STORAGE_KEY) return;
    applyAttribute(event.newValue !== "0");
  });
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(ANIMATION_CHANNEL_NAME);
      channel.addEventListener("message", (event: MessageEvent) => {
        const value = event.data && typeof event.data === "object" ? event.data.animations : undefined;
        if (typeof value === "boolean") {
          safeStorageSet(value);
          applyAttribute(value);
        }
      });
    }
  } catch {
    /* optional cross-window channel */
  }
  // Tauri event bus is the authoritative cross-window channel (BroadcastChannel
  // depends on the WebView storage partition being shared and can be absent).
  try {
    const eventApi = (window as unknown as { __TAURI__?: { event?: { listen?: Function } } })
      .__TAURI__?.event;
    if (typeof eventApi?.listen === "function") {
      void Promise.resolve(
        eventApi.listen("app-animations-changed", (event: { payload?: { animations?: unknown } }) => {
          const payload = event && typeof event === "object" && "payload" in event ? event.payload : event;
          const value = payload && typeof payload === "object" ? (payload as { animations?: unknown }).animations : undefined;
          if (typeof value === "boolean") {
            safeStorageSet(value);
            applyAttribute(value);
          }
        })
      ).catch(() => undefined);
    }
  } catch {
    /* browser/test environment without Tauri events */
  }
}
