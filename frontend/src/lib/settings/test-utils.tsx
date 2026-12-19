import { act, fireEvent, render, screen } from "@testing-library/react";
import { SettingsWindow } from "@/windows/SettingsWindow";
import type { Locale } from "@/lib/i18n";

/* jsdom does not implement DragEvent: without a MouseEvent-backed polyfill,
 * fireEvent.dragOver drops clientY/dataTransfer and the "drop after" half of a
 * row can never be exercised. Real WebView2 always has the native class. */
if (typeof window !== "undefined" && typeof window.DragEvent !== "function") {
  class DragEventPolyfill extends MouseEvent {
    dataTransfer: unknown;
    constructor(type: string, init: Record<string, unknown> = {}) {
      super(type, init);
      this.dataTransfer = init.dataTransfer ?? null;
    }
  }
  Object.defineProperty(window, "DragEvent", {
    configurable: true,
    writable: true,
    value: DragEventPolyfill,
  });
}

import {
  createFakeSettingsApi,
  type FakeSettingsApi,
  type FakeSettingsApiOptions,
} from "./fake-api";

export async function renderSettings(
  options: FakeSettingsApiOptions = {},
  initialLocale: Locale = "zh"
): Promise<{ api: FakeSettingsApi }> {
  const api = createFakeSettingsApi(options);
  render(<SettingsWindow api={api} initialLocale={initialLocale} />);
  await screen.findByTestId("provider-online-panel");
  return { api };
}

export function go(section: string) {
  fireEvent.click(screen.getByTestId(`nav-${section}`));
}

export function visiblePanel(id: string): HTMLElement {
  const panel = document.querySelector(`[data-panel="${id}"]`) as HTMLElement | null;
  if (!panel) throw new Error(`panel ${id} missing`);
  return panel;
}

export function lastUpdate(api: FakeSettingsApi): Record<string, unknown> {
  const calls = api.callsOf("update_settings");
  if (!calls.length) throw new Error("no update_settings call");
  return calls[calls.length - 1].args?.patch as Record<string, unknown>;
}

export function updatePatches(api: FakeSettingsApi): Array<Record<string, unknown>> {
  return api
    .callsOf("update_settings")
    .map((call) => call.args?.patch as Record<string, unknown>);
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`#${id} missing`);
  return node as T;
}

export function toggle(selector: string) {
  const node = document.querySelector(selector) as HTMLButtonElement | null;
  if (!node) throw new Error(`toggle ${selector} missing`);
  fireEvent.click(node);
}

export function mutateState(api: FakeSettingsApi, mutate: (state: FakeSettingsApi["state"]) => void) {
  act(() => {
    mutate(api.state);
    api.emitState();
  });
}

export function emitDownload(
  api: FakeSettingsApi,
  progress: Partial<import("./types").DownloadProgress> & { kind: "engine" | "model"; id: string }
) {
  act(() => {
    api.emitDownload({
      filename: "demo.gguf",
      received: 50,
      total: 100,
      percent: 50,
      status: "downloading",
      error: "",
      ...progress,
    });
  });
}
