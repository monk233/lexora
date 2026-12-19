import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettingsWindow } from "@/windows/SettingsWindow";
import {
  createFakeSettingsApi,
  type FakeSettingsApi,
  type FakeSettingsApiOptions,
} from "@/lib/settings/fake-api";
import { translate } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";

const zh = (key: string, params?: Record<string, string | number>) =>
  translate("zh", key, params);
const en = (key: string, params?: Record<string, string | number>) =>
  translate("en", key, params);

async function renderSettings(
  options: FakeSettingsApiOptions = {},
  initialLocale: Locale = "zh"
): Promise<{ api: FakeSettingsApi }> {
  const api = createFakeSettingsApi(options);
  render(<SettingsWindow api={api} initialLocale={initialLocale} />);
  /* The provider panel only mounts after the first state arrives. */
  await screen.findByTestId("provider-online-panel");
  return { api };
}

function go(section: string) {
  fireEvent.click(screen.getByTestId(`nav-${section}`));
}

function visiblePanel(id: string): HTMLElement {
  const panel = document.querySelector(`[data-panel="${id}"]`) as HTMLElement | null;
  if (!panel) throw new Error(`panel ${id} missing`);
  return panel;
}

function lastUpdate(api: FakeSettingsApi): Record<string, unknown> {
  const calls = api.callsOf("update_settings");
  if (!calls.length) throw new Error("no update_settings call");
  return calls[calls.length - 1].args?.patch as Record<string, unknown>;
}

function toggle(selector: string) {
  const node = document.querySelector(selector) as HTMLButtonElement | null;
  if (!node) throw new Error(`toggle ${selector} missing`);
  fireEvent.click(node);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("settings window: boot and shell", () => {
  it("loads state through get_state, lays out grouped navigation and opens on the overview", async () => {
    const { api } = await renderSettings();
    expect(api.callsOf("get_state")).toHaveLength(1);

    for (const section of ["overview", "provider", "picker", "quick", "hotkey", "app", "about"]) {
      expect(screen.getByTestId(`nav-${section}`)).toBeInTheDocument();
    }
    /* Navigation is grouped with visible labels. */
    const nav = screen.getByRole("navigation");
    expect(within(nav).getByText(zh("settings.nav.groupTranslate"))).toBeInTheDocument();
    expect(within(nav).getByText(zh("settings.nav.groupSelection"))).toBeInTheDocument();
    expect(within(nav).getByText(zh("settings.nav.groupApp"))).toBeInTheDocument();
    const groupFor = (label: string) =>
      within(nav).getByText(label).closest(".st-nav-group") as HTMLElement;
    const translateGroup = groupFor(zh("settings.nav.groupTranslate"));
    expect(within(translateGroup).getByTestId("nav-quick")).toBeInTheDocument();
    expect(within(translateGroup).queryByTestId("nav-provider")).toBeNull();
    const selectionGroup = groupFor(zh("settings.nav.groupSelection"));
    expect(within(selectionGroup).getByTestId("nav-picker")).toBeInTheDocument();
    expect(within(selectionGroup).queryByTestId("nav-hotkey")).toBeNull();
    const appGroup = groupFor(zh("settings.nav.groupApp"));
    for (const id of ["provider", "hotkey", "app", "about"]) {
      expect(within(appGroup).getByTestId(`nav-${id}`)).toBeInTheDocument();
    }
    expect(within(appGroup).getByTestId("nav-provider")).toHaveTextContent("模型服务");

    /* Only the active workspace panel is exposed; the rest stay mounted hidden. */
    expect(visiblePanel("overview")).not.toHaveAttribute("hidden");
    expect(visiblePanel("provider")).toHaveAttribute("hidden");
    expect(document.getElementById("workspace-title")).toHaveTextContent(zh("settings.windowTitle"));
    expect(screen.getByTestId("save-status")).toHaveAttribute("data-state", "idle");
    expect(screen.getByTestId("save-status")).toHaveTextContent(zh("settings.saveStatus.idle"));

    go("provider");
    expect(visiblePanel("provider")).not.toHaveAttribute("hidden");
    expect(visiblePanel("overview")).toHaveAttribute("hidden");
    expect(screen.getByTestId("provider-badge")).toHaveTextContent(zh("settings.provider.onlineReady"));
    expect(screen.getByTestId("provider-online-panel")).toBeInTheDocument();
    expect(api.callsOf("update_settings")).toHaveLength(0);
  });

  it("updates document.title and html lang with the effective locale", async () => {
    await renderSettings({ state: { settings: { app: { language: "en" } } } }, "zh");
    expect(document.title).toBe(en("settings.windowTitle"));
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByTestId("nav-provider")).toHaveTextContent("Model service");
    expect(screen.getByTestId("save-status")).toHaveTextContent(
      en("settings.saveStatus.idle")
    );
  });

  it("retries the transient 'state not managed' startup error and settles", async () => {
    const api = createFakeSettingsApi();
    const realGetState = api.getState;
    let attempts = 0;
    api.getState = vi.fn(async () => {
      attempts += 1;
      if (attempts <= 2) return { ok: false, error: "state not managed" };
      return realGetState();
    });
    render(<SettingsWindow api={api} initialLocale="zh" />);
    await screen.findByTestId("provider-online-panel");
    expect(attempts).toBe(3);
    expect(screen.queryByTestId("toast")).not.toBeInTheDocument();
  });

  it("shows the localized read error toast and loading fallback when get_state fails", async () => {
    const api = createFakeSettingsApi();
    api.getState = vi.fn(async () => ({ ok: false, error: "bridge down" }));
    render(<SettingsWindow api={api} initialLocale="zh" />);
    const toast = await screen.findByTestId("toast");
    expect(toast).toHaveTextContent(zh("settings.error.readSettings", { error: "bridge down" }));
    expect(toast).toHaveAttribute("data-tone", "error");
    expect(screen.getByTestId("settings-loading")).toHaveTextContent(
      zh("settings.error.readSettings", { error: "bridge down" })
    );
    /* The shell chrome exists, but no configuration panel was mounted. */
    expect(screen.queryByTestId("provider-online-panel")).not.toBeInTheDocument();
    expect(visiblePanel).toBeDefined();
  });

  it("switches sections through the nav buttons and overview shortcuts", async () => {
    await renderSettings();
    go("quick");
    expect(visiblePanel("quick")).not.toHaveAttribute("hidden");
    expect(screen.getByTestId("nav-quick")).toHaveAttribute("aria-current", "page");

    /* Overview shortcut opens the provider panel. */
    go("overview");
    const openButtons = screen.getAllByRole("button", { name: new RegExp(`^${zh("settings.action.open")}`) });
    expect(openButtons.length).toBeGreaterThanOrEqual(3);
    fireEvent.click(openButtons[0]);
    expect(visiblePanel("provider")).not.toHaveAttribute("hidden");
  });

  it("disposes event subscriptions and timers on unmount", async () => {
    const api = createFakeSettingsApi();
    const view = render(<SettingsWindow api={api} initialLocale="zh" />);
    await screen.findByTestId("nav-provider");
    expect(api.listeners.state.size).toBe(1);
    expect(api.listeners.download.size).toBe(1);
    expect(api.listeners.updateAvailable.size).toBe(1);
    expect(api.listeners.updateProgress.size).toBe(1);
    view.unmount();
    expect(api.listeners.state.size).toBe(0);
    expect(api.listeners.download.size).toBe(0);
    expect(api.listeners.updateAvailable.size).toBe(0);
    expect(api.listeners.updateProgress.size).toBe(0);
  });
});

describe("settings window: save state machine", () => {
  it("applies optimistic switches immediately, shows saving/saved and settles to idle", async () => {
    const { api } = await renderSettings();
    go("picker");

    const compact = document.getElementById("picker-compact") as HTMLButtonElement;
    expect(compact).toHaveAttribute("aria-checked", "true");
    fireEvent.click(compact);

    /* Optimistic update is visible before the IPC answer. */
    expect(compact).toHaveAttribute("aria-checked", "false");
    await waitFor(() => expect(api.callsOf("update_settings")).toHaveLength(1));
    expect(lastUpdate(api)).toEqual({ picker: { compact: false } });
    expect(api.state.settings.picker.compact).toBe(false);

    await waitFor(() =>
      expect(screen.getByTestId("save-status")).toHaveAttribute("data-state", "saved")
    );
    expect(screen.getByTestId("save-status")).toHaveTextContent(zh("settings.saveStatus.saved"));
  });

  it("rolls back a failed save, reports the error toast and keeps draining later patches", async () => {
    let fail = true;
    const { api } = await renderSettings({
      updateHook: (patch) => {
        if (fail && (patch as { picker?: { compact?: boolean } }).picker?.compact === false) {
          return { ok: false, error: "disk full" };
        }
        return undefined;
      },
    });
    go("picker");
    const compact = document.getElementById("picker-compact") as HTMLButtonElement;
    fireEvent.click(compact);

    const toast = await screen.findByTestId("toast");
    expect(toast).toHaveTextContent(zh("settings.error.saveFailed", { error: "disk full" }));
    await waitFor(() => expect(screen.getByTestId("save-status")).toHaveAttribute("data-state", "error"));
    /* State was refreshed from the backend: compact is true again. */
    await waitFor(() => expect(compact).toHaveAttribute("aria-checked", "true"));
    expect(api.state.settings.picker.compact).toBe(true);
    expect(api.callsOf("get_state").length).toBeGreaterThanOrEqual(2);

    /* A later, successful save clears the error state. */
    fail = false;
    fireEvent.click(compact);
    await waitFor(() =>
      expect(screen.getByTestId("save-status")).toHaveAttribute("data-state", "saved")
    );
    expect(api.state.settings.picker.compact).toBe(false);
  });

  it("serializes saves and shows a single saved status after a burst of switches", async () => {
    const { api } = await renderSettings();
    go("picker");
    toggle("#picker-clipboard-fallback");
    toggle("#picker-compact");
    toggle("#picker-enabled");
    await waitFor(() => expect(api.callsOf("update_settings").length).toBeGreaterThanOrEqual(1));
    await waitFor(() =>
      expect(screen.getByTestId("save-status")).toHaveAttribute("data-state", "saved")
    );
    expect(api.state.settings.picker.clipboardFallback).toBe(false);
    expect(api.state.settings.picker.compact).toBe(false);
    expect(api.state.settings.picker.enabled).toBe(false);
  });

  it("debounces text fields for 500ms, flushes on blur/Enter and trims the patch value", async () => {
    vi.useFakeTimers();
    const api = createFakeSettingsApi();
    render(<SettingsWindow api={api} initialLocale="zh" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByTestId("nav-provider"));

    const baseUrl = document.getElementById("online-base-url") as HTMLInputElement;
    fireEvent.focus(baseUrl);
    fireEvent.change(baseUrl, { target: { value: "  https://example.com/v1  " } });
    expect(api.callsOf("update_settings")).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(499);
    });
    expect(api.callsOf("update_settings")).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(api.callsOf("update_settings")).toHaveLength(1);
    expect(lastUpdate(api)).toEqual({ provider: { online: { baseUrl: "https://example.com/v1" } } });
    expect(api.state.settings.provider.online.baseUrl).toBe("https://example.com/v1");

    /* Blur flushes a pending draft immediately (API key keeps raw whitespace). */
    const apiKey = document.getElementById("online-api-key") as HTMLInputElement;
    fireEvent.focus(apiKey);
    fireEvent.change(apiKey, { target: { value: " sk-abc " } });
    expect(api.callsOf("update_settings")).toHaveLength(1);
    fireEvent.blur(apiKey);
    expect(api.callsOf("update_settings")).toHaveLength(2);
    expect(lastUpdate(api)).toEqual({ provider: { online: { apiKey: " sk-abc " } } });

    /* Enter flushes single-line inputs. */
    const latestBaseUrl = document.getElementById("online-base-url") as HTMLInputElement;
    fireEvent.focus(latestBaseUrl);
    fireEvent.change(latestBaseUrl, { target: { value: "https://second.example/v1" } });
    fireEvent.keyDown(latestBaseUrl, { key: "Enter" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.callsOf("update_settings")).toHaveLength(3);
    expect(api.state.settings.provider.online.baseUrl).toBe("https://second.example/v1");
  });

  it("preserves typed drafts across state-changed refreshes and rolls back on a failed flush", async () => {
    let rejectKey = true;
    const api = createFakeSettingsApi({
      updateHook: (patch) => {
        const online = (patch as { provider?: { online?: { apiKey?: string } } }).provider?.online;
        if (rejectKey && online && online.apiKey === "sk-bad") {
          return { ok: false, error: "rejected key" };
        }
        return undefined;
      },
    });
    render(<SettingsWindow api={api} initialLocale="zh" />);
    await screen.findByTestId("provider-online-panel");
    fireEvent.click(screen.getByTestId("nav-provider"));
    const apiKey = document.getElementById("online-api-key") as HTMLInputElement;
    fireEvent.focus(apiKey);
    fireEvent.change(apiKey, { target: { value: "sk-draft" } });

    /* Backend state broadcasts must not wipe an uncommitted focused draft. */
    await act(async () => {
      api.emitState();
      await Promise.resolve();
    });
    expect(apiKey.value).toBe("sk-draft");

    /* A failed flush rolls the field back to the server value and removes the draft. */
    fireEvent.change(apiKey, { target: { value: "sk-bad" } });
    fireEvent.blur(apiKey);
    await waitFor(() => expect((document.getElementById("online-api-key") as HTMLInputElement).value).toBe(""));
    const toasts = await screen.findAllByTestId("toast");
    expect(toasts[toasts.length - 1]).toHaveTextContent(
      zh("settings.error.saveFailed", { error: "rejected key" })
    );

    /* Later valid input still saves. */
    rejectKey = false;
    const apiKey2 = document.getElementById("online-api-key") as HTMLInputElement;
    fireEvent.focus(apiKey2);
    fireEvent.change(apiKey2, { target: { value: "sk-good" } });
    fireEvent.blur(apiKey2);
    await waitFor(() => expect(api.state.settings.provider.online.apiKey).toBe("sk-good"));
  });

  it("flushes every pending draft on window blur", async () => {
    vi.useFakeTimers();
    const api = createFakeSettingsApi();
    render(<SettingsWindow api={api} initialLocale="zh" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    fireEvent.click(screen.getByTestId("nav-provider"));
    const baseUrl = document.getElementById("online-base-url") as HTMLInputElement;
    fireEvent.focus(baseUrl);
    fireEvent.change(baseUrl, { target: { value: "https://flush.example/v1" } });
    expect(api.callsOf("update_settings")).toHaveLength(0);
    fireEvent.blur(window);
    expect(api.callsOf("update_settings")).toHaveLength(1);
    expect(api.state.settings.provider.online.baseUrl).toBe("https://flush.example/v1");
  });
});
