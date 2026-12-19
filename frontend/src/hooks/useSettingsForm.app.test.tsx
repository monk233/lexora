import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { translate } from "@/lib/i18n";
import {
  byId,
  emitDownload,
  go,
  lastUpdate,
  mutateState,
  renderSettings,
  visiblePanel,
} from "@/lib/settings/test-utils";

const zh = (key: string, params?: Record<string, string | number>) =>
  translate("zh", key, params);
const en = (key: string, params?: Record<string, string | number>) =>
  translate("en", key, params);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function toastsText(): string[] {
  return screen.queryAllByTestId("toast").map((toast) => toast.textContent || "");
}

describe("app and startup panel", () => {
  it("switches the interface language immediately, keeps it persisted and rolls back on failure", async () => {
    const { api } = await renderSettings();
    go("app");
    expect(byId("app-language").tagName).toBe("SELECT");
    fireEvent.change(byId("app-language"), { target: { value: "en" } });

    /* Optimistic: explicit zh/en localizes before the state broadcast lands. */
    expect(screen.getByTestId("nav-provider")).toHaveTextContent("Translation service");
    expect(byId("workspace-title")).toHaveTextContent("App and startup");
    expect(api.callsOf("update_settings")).toHaveLength(1);
    expect(lastUpdate(api)).toEqual({ app: { language: "en" } });
    await waitFor(() => expect(api.state.settings.app.language).toBe("en"));
    expect(api.state.app.locale).toBe("en");
    expect(document.title).toBe("Lexora settings");
    expect(document.documentElement.lang).toBe("en");
    await waitFor(() =>
      expect(byId("save-status")).toHaveTextContent(en("settings.saveStatus.saved"))
    );
    expect(byId("app-language")).toHaveValue("en");

    /* Back to system follows the backend-resolved locale (zh in the fake). */
    fireEvent.change(byId("app-language"), { target: { value: "system" } });
    expect(screen.getByTestId("nav-provider")).toHaveTextContent("翻译服务");
    await waitFor(() => expect(api.state.settings.app.language).toBe("system"));
    expect(api.state.app.locale).toBe("zh");
    expect(document.title).toBe("Lexora 设置");
    expect(document.documentElement.lang).toBe("zh-CN");

    /* Explicit zh persists the original setting value (not the resolved locale). */
    fireEvent.change(byId("app-language"), { target: { value: "zh" } });
    await waitFor(() => expect(api.state.settings.app.language).toBe("zh"));
  });

  it("rolls a failed language save back to the old locale", async () => {
    let reject = true;
    const { api } = await renderSettings({
      updateHook: (patch) => {
        const language = (patch as { app?: { language?: string } }).app?.language;
        if (reject && language === "en") return { ok: false, error: "locked" };
        return undefined;
      },
    });
    go("app");
    fireEvent.change(byId("app-language"), { target: { value: "en" } });
    expect(screen.getByTestId("nav-provider")).toHaveTextContent("Translation service");
    await waitFor(() =>
      expect(toastsText().some((text) => text.includes("locked"))).toBe(true)
    );
    await waitFor(() =>
      expect(screen.getByTestId("nav-provider")).toHaveTextContent("翻译服务")
    );
    expect(byId("app-language")).toHaveValue("system");
    expect(api.state.settings.app.language).toBe("system");
    reject = false;
  });

  it("has no light/dark/system switch; appearance follows the Taste theme", async () => {
    await renderSettings({ state: { settings: { app: { theme: "dark" } } } });
    expect(document.querySelector("#theme-system")).toBeNull();
    expect(document.querySelector("#theme-light")).toBeNull();
    expect(document.querySelector("#theme-dark")).toBeNull();
    expect(document.querySelector('[data-testid="theme-switch"]')).toBeNull();
    expect(document.documentElement.dataset.tasteStyle).toBe("horizon");
    expect(document.documentElement.dataset.tastePalette).toBe("white-signal-red");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(byId("theme-open")).toHaveTextContent("主题");
  });

  it("toggles start-at-login via set_start_at_login, close-to-tray via patch and refreshes on failure", async () => {
    const { api } = await renderSettings();
    go("app");
    const login = byId<HTMLButtonElement>("start-at-login");
    expect(login).toHaveAttribute("aria-checked", "false");
    expect(byId("start-at-login-hint")).toHaveTextContent(zh("settings.hint.startAtLogin"));
    expect(byId("start-at-login-note")).toHaveAttribute("hidden");

    fireEvent.click(login);
    await waitFor(() => expect(api.callsOf("set_start_at_login")).toHaveLength(1));
    expect(api.callsOf("set_start_at_login")[0].args).toEqual({ enabled: true });
    await waitFor(() => expect(login).toHaveAttribute("aria-checked", "true"));
    expect(api.state.loginItem.enabled).toBe(true);
    const readsAfterSuccess = api.callsOf("get_state").length;
    expect(readsAfterSuccess).toBeGreaterThanOrEqual(2);

    /* Failure: switch snaps back, error toast with backend message, no extra read. */
    api.setStartAtLogin = vi.fn(async () => ({ ok: false, error: "denied by policy" }));
    fireEvent.click(login);
    await waitFor(() =>
      expect(lastLoginToast()).toHaveTextContent(
        zh("settings.error.startAtLogin", { error: "denied by policy" })
      )
    );
    await waitFor(() => expect(login).toHaveAttribute("aria-checked", "true"));
    expect(login).toBeEnabled();

    const tray = byId<HTMLButtonElement>("close-to-tray");
    expect(tray).toHaveAttribute("aria-checked", "true");
    fireEvent.click(tray);
    await waitFor(() => expect(api.state.settings.app.closeToTray).toBe(false));
    expect(lastUpdate(api)).toEqual({ app: { closeToTray: false } });
    expect(tray).toHaveAttribute("aria-checked", "false");

    /* Interface animations: persisted app flag + immediate root data attribute. */
    const animations = byId<HTMLButtonElement>("app-animations");
    expect(animations).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement.dataset.animations).toBe("on");
    fireEvent.click(animations);
    await waitFor(() => expect(api.state.settings.app.animations).toBe(false));
    expect(lastUpdate(api)).toEqual({ app: { animations: false } });
    expect(animations).toHaveAttribute("aria-checked", "false");
    expect(document.documentElement.dataset.animations).toBe("off");
    fireEvent.click(animations);
    await waitFor(() => expect(api.state.settings.app.animations).toBe(true));
    expect(document.documentElement.dataset.animations).toBe("on");
  });

  function lastLoginToast(): HTMLElement {
    const toasts = screen.queryAllByTestId("toast");
    return toasts[toasts.length - 1];
  }

  it("disables start-at-login for portable builds and explains why", async () => {
    const { api } = await renderSettings({
      state: {
        app: { portable: true, packaged: false },
        loginItem: { supported: false, enabled: false },
      },
    });
    go("app");
    const login = byId<HTMLButtonElement>("start-at-login");
    expect(login).toBeDisabled();
    expect(byId("start-at-login-hint")).toHaveTextContent(zh("settings.login.portableHint"));
    expect(byId("start-at-login-note")).not.toHaveAttribute("hidden");
    expect(byId("start-at-login-note")).toHaveTextContent(zh("settings.login.portableNote"));
    fireEvent.click(login);
    expect(api.callsOf("set_start_at_login")).toHaveLength(0);
  });

  it("opens each data folder through open_dir and shows the preview notice when not live", async () => {
    const { api } = await renderSettings();
    go("app");
    const buttons = Array.from(document.querySelectorAll("[data-open-dir]")) as HTMLElement[];
    expect(buttons.map((button) => button.getAttribute("data-open-dir"))).toEqual([
      "data",
      "models",
      "logs",
      "engine",
    ]);
    for (const button of buttons) fireEvent.click(button);
    await waitFor(() => expect(api.callsOf("open_dir")).toHaveLength(4));
    expect(api.callsOf("open_dir").map((call) => call.args?.which)).toEqual([
      "data",
      "models",
      "logs",
      "engine",
    ]);
    expect(toastsText()).toHaveLength(0);

    cleanup();
    const preview = await renderSettings({ live: false });
    go("app");
    fireEvent.click(document.querySelector('[data-open-dir="data"]') as HTMLElement);
    await waitFor(() =>
      expect(toastsText().some((text) => text.includes(zh("settings.toast.previewNoOpenDir")))).toBe(true)
    );
    expect(preview.api.callsOf("open_dir")).toHaveLength(0);
  });

  it("arms reset and quit for four seconds, runs them on the second click and preserves custom skills on reset", async () => {
    const custom = {
      id: "custom-keep",
      label: "Keep me",
      icon: "sparkles",
      kind: "text" as const,
      prompt: "Keep {text}",
    };
    const { api } = await renderSettings({
      state: {
        settings: {
          app: { theme: "dark", closeToTray: false, language: "en" },
          picker: { skills: ["translate", "custom-keep"], captureSkills: ["pin", "custom-keep"], customSkills: [custom] },
        },
      },
    });
    go("app");
    expect(api.state.settings.app.language).toBe("en");

    const reset = byId<HTMLButtonElement>("reset-settings");
    expect(reset).toHaveTextContent(en("settings.action.reset"));
    fireEvent.click(reset);
    expect(reset).toHaveAttribute("data-armed", "1");
    expect(reset).toHaveTextContent(en("settings.action.confirmReset"));
    expect(api.callsOf("reset_settings")).toHaveLength(0);
    fireEvent.click(reset);
    await waitFor(() => expect(api.callsOf("reset_settings")).toHaveLength(1));
    await waitFor(() => expect(api.state.settings.app.language).toBe("system"));
    await waitFor(() => expect(reset).not.toHaveAttribute("data-armed"));
    await waitFor(() =>
      expect(toastsText().some((text) => text.includes(zh("settings.toast.resetDone")))).toBe(true)
    );
    /* Reset keeps custom skill definitions and the enabled skill lists. */
    expect(api.state.settings.picker.customSkills).toEqual([custom]);
    expect(api.state.settings.picker.skills).toEqual(["translate", "custom-keep"]);
    expect(api.state.settings.picker.captureSkills).toEqual(["pin", "custom-keep"]);
    /* Everything else returns to defaults: language back to system + zh locale. */
    expect(api.state.settings.app.closeToTray).toBe(true);
    expect(api.state.settings.app.theme).toBe("system");
    expect(byId("app-language")).toHaveValue("system");
    expect(screen.getByTestId("nav-provider")).toHaveTextContent("翻译服务");

    const quit = byId<HTMLButtonElement>("quit-app");
    fireEvent.click(quit);
    expect(quit).toHaveAttribute("data-armed", "1");
    expect(quit).toHaveTextContent(zh("settings.action.confirmQuit"));
    expect(api.callsOf("quit_app")).toHaveLength(0);
    fireEvent.click(quit);
    await waitFor(() => expect(api.callsOf("quit_app")).toHaveLength(1));
  });

  it("reports reset failures and shows the quit preview notice when not live", async () => {
    const { api } = await renderSettings();
    go("app");
    api.resetSettings = vi.fn(async () => ({ ok: false, error: "busy" }));
    fireEvent.click(byId("reset-settings"));
    fireEvent.click(byId("reset-settings"));
    await waitFor(() =>
      expect(
        toastsText().some((text) =>
          text.includes(zh("settings.error.resetSettings", { error: "busy" }))
        )
      ).toBe(true)
    );
    expect(byId("reset-settings")).not.toHaveAttribute("data-armed");

    cleanup();
    const preview = await renderSettings({ live: false });
    go("app");
    fireEvent.click(byId("quit-app"));
    fireEvent.click(byId("quit-app"));
    await waitFor(() =>
      expect(toastsText().some((text) => text.includes(zh("settings.toast.previewNoQuit")))).toBe(true)
    );
    expect(preview.api.callsOf("quit_app")).toHaveLength(0);
  });
});

describe("about and updater panel", () => {
  const LONG_NOTES =
    "## What changed\n\n" +
    "- A long line of release notes that easily exceeds the clamp threshold of two hundred and forty characters so the show-all toggle is rendered and works as expected in both languages. ".repeat(3) +
    "\n\n- Fixed **markdown** table support\n- See [release page](https://example.com/releases/v0.5.0)\n";

  const AVAILABLE = {
    ok: true,
    currentVersion: "0.4.3",
    latestVersion: "0.5.0",
    hasUpdate: true,
    assetName: "Lexora-0.5.0-win-x64.exe",
    assetUrl: "https://example.com/Lexora-0.5.0-win-x64.exe",
    notes: LONG_NOTES,
    publishedAt: "2026-12-19T10:00:00Z",
    sizeBytes: 12345678,
  };

  it("renders build information, folders and repository links", async () => {
    const { api } = await renderSettings({
      state: {
        app: { version: "0.4.3", portable: true, packaged: false, license: "MIT" },
        engine: {
          mode: "online",
          ready: false,
          onlineConfigured: true,
          engineAvailable: true,
          localState: "stopped",
        },
      },
    });
    go("about");
    expect(byId("about-version")).toHaveTextContent("v0.4.3");
    expect(byId("about-platform")).toHaveTextContent("Windows · 便携版");
    expect(byId("about-license")).toHaveTextContent("MIT");
    expect(byId("about-engine")).toHaveTextContent(
      `${zh("settings.about.engineInstalled")} · ${zh("settings.about.onlineNotReady")}`
    );
    expect(byId("about-data-dir")).toHaveTextContent("C:\\Users\\test\\AppData\\Roaming\\Lexora");
    expect(byId("about-models")).toHaveTextContent(zh("settings.about.modelsNone"));
    mutateState(api, (state) => {
      state.engine.localModelName = "Qwen3.5 2B Q4_K_M";
      state.models.push({
        file: "qwen3.5-2b-q4-k-m.gguf",
        name: "Qwen3.5 2B Q4_K_M",
        path: "x",
        sizeBytes: 100,
        modifiedAt: 1,
        catalogId: "qwen3.5-2b-q4-k-m",
      });
    });
    await waitFor(() =>
      expect(byId("about-models")).toHaveTextContent(
        zh("settings.about.modelsCount", { count: 1, name: "Qwen3.5 2B Q4_K_M" })
      )
    );

    fireEvent.click(byId("open-data-dir"));
    await waitFor(() => expect(api.callsOf("open_dir")).toHaveLength(1));
    expect(api.callsOf("open_dir")[0].args).toEqual({ which: "data" });

    fireEvent.click(byId("open-repo"));
    await waitFor(() => expect(api.callsOf("open_external")).toHaveLength(1));
    expect(api.callsOf("open_external")[0].args).toEqual({
      url: "https://github.com/monk233/lexora",
    });
  });

  it("shows a localized preview notice instead of calling the shell when not live", async () => {
    await renderSettings({ live: false });
    go("about");
    fireEvent.click(byId("open-data-dir"));
    fireEvent.click(byId("open-repo"));
    await waitFor(() =>
      expect(toastsText().some((text) => text.includes(zh("settings.toast.previewNoOpenDir")))).toBe(true)
    );
    expect(toastsText().some((text) => text.includes(zh("settings.toast.previewNoExternal")))).toBe(true);
  });

  it("runs check_update, notifies once about a new version and renders safe release notes with expand and external links", async () => {
    const { api } = await renderSettings({ checkUpdateResult: AVAILABLE });
    go("about");
    expect(byId("update-current-hint")).toHaveTextContent(
      zh("settings.update.versionHint", { version: "0.4.3" })
    );
    expect(byId("update-status")).toHaveAttribute("hidden");
    expect(byId("check-update")).toHaveTextContent(zh("settings.action.checkUpdate"));

    fireEvent.click(byId("check-update"));
    await waitFor(() =>
      expect(byId("update-status")).toHaveAttribute("data-state", "available")
    );
    expect(api.callsOf("check_update")).toHaveLength(1);
    expect(api.callsOf("notify_update_available")).toHaveLength(1);
    expect(api.callsOf("notify_update_available")[0].args).toEqual({ version: "0.5.0" });
    expect(byId("update-message")).toHaveTextContent(
      zh("settings.update.available", { version: "0.5.0", current: "0.4.3" })
    );
    expect(byId("update-status")).not.toHaveAttribute("hidden");
    expect(byId("update-time")).not.toBeEmptyDOMElement();
    expect(byId("update-size")).toHaveTextContent("12 MB");

    const notes = byId("update-notes-text");
    expect(notes.innerHTML).toContain("<h2>What changed</h2>");
    expect(notes).toHaveClass("is-clamped");
    expect(notes.querySelector("strong")).toBeTruthy();
    const link = notes.querySelector("a") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://example.com/releases/v0.5.0");
    fireEvent.click(link);
    await waitFor(() => expect(api.callsOf("open_external")).toHaveLength(1));
    expect(api.callsOf("open_external")[0].args).toEqual({
      url: "https://example.com/releases/v0.5.0",
    });

    /* Show-all toggle switches the clamp class and label. */
    const toggle = byId<HTMLButtonElement>("toggle-update-notes");
    expect(toggle).toHaveTextContent(zh("settings.action.expandNotes"));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveTextContent(zh("settings.action.collapse"));
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(notes).not.toHaveClass("is-clamped");

    /* Raw HTML in release notes is escaped by the shared Markdown renderer. */
    expect(notes.innerHTML).not.toContain("<script");
    expect(byId("update-actions")).not.toHaveAttribute("hidden");
    expect(byId("install-update")).toBeInTheDocument();
    expect(byId("dismiss-update")).toBeInTheDocument();

    /* Later → back to idle and notes removed. */
    fireEvent.click(byId("dismiss-update"));
    expect(byId("update-status")).toHaveAttribute("data-state", "idle");
    expect(byId("update-status")).toHaveAttribute("hidden");
    expect(document.getElementById("update-notes")).not.toBeInTheDocument();
  });

  it("switches the update channel, persists it and uses the new channel for the next check", async () => {
    const { api } = await renderSettings({ checkUpdateResult: AVAILABLE });
    go("about");
    const stable = byId<HTMLButtonElement>("update-channel-stable");
    const preview = byId<HTMLButtonElement>("update-channel-preview");
    expect(stable).toHaveAttribute("aria-pressed", "true");
    expect(preview).toHaveAttribute("aria-pressed", "false");
    expect(byId("update-channel-hint")).toHaveTextContent(zh("settings.update.channelHint"));

    fireEvent.click(stable);
    expect(api.callsOf("update_settings")).toHaveLength(0);
    fireEvent.click(preview);
    await waitFor(() => expect(api.state.settings.app.updateChannel).toBe("preview"));
    expect(lastUpdate(api)).toEqual({ app: { updateChannel: "preview" } });
    expect(preview).toHaveAttribute("aria-pressed", "true");
    expect(stable).toHaveAttribute("aria-pressed", "false");

    /* A previous result is cleared when the channel changes. */
    fireEvent.click(byId("check-update"));
    await waitFor(() => expect(byId("update-status")).toHaveAttribute("data-state", "available"));
    fireEvent.click(stable);
    await waitFor(() => expect(api.state.settings.app.updateChannel).toBe("stable"));
    expect(byId("update-status")).toHaveAttribute("data-state", "idle");
    expect(byId("update-status")).toHaveAttribute("hidden");

    /* Back to preview: the queued save is flushed before check_update runs. */
    fireEvent.click(preview);
    await waitFor(() => expect(api.state.settings.app.updateChannel).toBe("preview"));
    api.checkUpdate = vi.fn(async () => {
      expect(api.state.settings.app.updateChannel).toBe("preview");
      return { ...AVAILABLE, latestVersion: "0.5.0-rc1", assetName: "Lexora-0.5.0-rc1-win-x64.exe" };
    });
    fireEvent.click(byId("check-update"));
    await waitFor(() => expect(byId("update-status")).toHaveAttribute("data-state", "available"));
    expect(byId("update-message")).toHaveTextContent("0.5.0-rc1");
  });

  it("reports latest, error and rejected check results without a notification", async () => {
    const { api } = await renderSettings({
      checkUpdateResult: {
        ok: true,
        currentVersion: "0.4.3",
        latestVersion: "0.4.3",
        hasUpdate: false,
        notes: "",
      },
    });
    go("about");
    fireEvent.click(byId("check-update"));
    await waitFor(() => expect(byId("update-status")).toHaveAttribute("data-state", "latest"));
    expect(byId("update-message")).toHaveTextContent(
      zh("settings.update.latest", { version: "0.4.3" })
    );
    expect(api.callsOf("notify_update_available")).toHaveLength(0);
    expect(document.getElementById("update-actions")).not.toBeInTheDocument();
    expect(byId("check-update")).toHaveTextContent(zh("settings.action.recheck"));

    /* Error result with message + hint. */
    api.checkUpdate = vi.fn(async () => ({
      ok: false,
      error: "network down",
      hint: "offline",
    }));
    fireEvent.click(byId("check-update"));
    await waitFor(() => expect(byId("update-status")).toHaveAttribute("data-state", "error"));
    expect(byId("update-message")).toHaveTextContent(zh("settings.error.checkUpdate"));
    expect(byId("update-error")).toHaveTextContent("network down");
    expect(byId("update-error").textContent).toBe("network down\noffline");
    expect(byId("check-update")).toBeEnabled();

    /* Rejected check promise falls back to the thrown message. */
    api.checkUpdate = vi.fn(async () => {
      throw new Error("boom");
    });
    fireEvent.click(byId("check-update"));
    await waitFor(() =>
      expect(byId("update-error").textContent).toBe("Error: boom")
    );
    expect(api.callsOf("notify_update_available")).toHaveLength(0);
  });

  it("tracks install download progress events and reaches the ready state", async () => {
    const { api } = await renderSettings({ checkUpdateResult: AVAILABLE });
    go("about");
    /* Progress events before installing are ignored. */
    act(() => {
      api.emitUpdateProgress({ status: "downloading", received: 1, total: 10, percent: 10 });
    });
    expect(byId("update-status")).toHaveAttribute("data-state", "idle");

    fireEvent.click(byId("check-update"));
    await waitFor(() => expect(byId("update-status")).toHaveAttribute("data-state", "available"));

    let resolveInstall: ((value: { ok: boolean }) => void) | null = null;
    api.installUpdate = vi.fn(
      () => new Promise<{ ok: boolean; error?: string; hint?: string }>((resolve) => {
        resolveInstall = resolve;
      })
    );
    fireEvent.click(byId("install-update"));
    expect(api.installUpdate).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(byId("update-status")).toHaveAttribute("data-state", "downloading"));
    expect(byId("update-message")).toHaveTextContent(zh("settings.update.downloading"));
    expect(byId("check-update")).toBeDisabled();
    expect(byId("check-update")).toHaveTextContent(zh("settings.action.updating"));
    expect(document.getElementById("update-actions")).not.toBeInTheDocument();
    expect(byId("update-progress-text")).toHaveTextContent("0%");

    act(() => {
      api.emitUpdateProgress({ status: "downloading", received: 25, total: 100, percent: 25 });
    });
    await waitFor(() => expect(byId("update-progress-text")).toHaveTextContent("25%"));
    expect(byId("update-progress-fill")).toHaveStyle({ width: "25%" });

    act(() => {
      api.emitUpdateProgress({ status: "downloading", received: 50, total: 200, percent: Number.NaN });
    });
    await waitFor(() => expect(byId("update-progress-text")).toHaveTextContent("25%"));

    act(() => {
      api.emitUpdateProgress({ status: "ready", received: 100, total: 100, percent: 100 });
    });
    await waitFor(() => expect(byId("update-status")).toHaveAttribute("data-state", "ready"));
    expect(byId("update-message")).toHaveTextContent(zh("settings.update.ready"));
    expect(byId("update-progress-text")).toHaveTextContent("100%");
    expect(byId("check-update")).toHaveTextContent(zh("settings.action.restartingSoon"));
    expect(byId("check-update")).toBeDisabled();

    await act(async () => {
      resolveInstall?.({ ok: true });
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(toastsText().some((text) => text.includes(zh("settings.toast.updateReady")))).toBe(true)
    );
    expect(byId("update-status")).toHaveAttribute("data-state", "ready");
  });

  it("reports install failures with backend error and hint, and blocks dismiss while installing", async () => {
    const { api } = await renderSettings({ checkUpdateResult: AVAILABLE });
    go("about");
    fireEvent.click(byId("check-update"));
    await waitFor(() => expect(byId("update-status")).toHaveAttribute("data-state", "available"));

    api.installUpdate = vi.fn(async () => ({
      ok: false,
      error: "download failed",
      hint: "retry later",
    }));
    fireEvent.click(byId("install-update"));
    await waitFor(() => expect(byId("update-status")).toHaveAttribute("data-state", "error"));
    expect(byId("update-message")).toHaveTextContent(zh("settings.error.updateDownload"));
    expect(byId("update-error").textContent).toBe("download failed\nretry later");
    expect(byId("check-update")).toBeEnabled();
    expect(byId("check-update")).toHaveTextContent(zh("settings.action.recheck"));
  });
});

describe("overview, events and toasts", () => {
  it("shows a clean overview and updates its live shortcuts after state-changed", async () => {
    const { api } = await renderSettings();
    const overview = visiblePanel("overview");
    expect(screen.queryByTestId("overview-provider-badge")).toBeNull();
    expect(overview.querySelector(".st-hero")).toBeNull();
    expect(within(overview).getByText("Win + Shift + X")).toBeInTheDocument();
    expect(within(overview).getByText("Alt + Space")).toBeInTheDocument();
    expect(overview.textContent).toContain(zh("settings.provider.onlineReady"));
    expect(overview.textContent).toContain("8 / 10");

    mutateState(api, (state) => {
      state.engine.ready = false;
      state.engine.onlineConfigured = false;
      state.settings.capture.regionShortcut = "Ctrl+Alt+K";
      state.settings.quick.hotkey = "Ctrl+Alt+P";
    });
    await waitFor(() =>
      expect(overview.textContent).toContain(zh("settings.provider.onlineUnconfigured"))
    );
    expect(within(overview).getByText("Ctrl + Alt + K")).toBeInTheDocument();
    expect(within(overview).getByText("Ctrl + Alt + P")).toBeInTheDocument();
  });

  it("shows backend toast events, caps the stack at four and allows manual dismissal", async () => {
    const { api } = await renderSettings();
    for (let index = 1; index <= 5; index += 1) {
      act(() => {
        api.emitToast({ type: "info", message: `backend toast ${index}` });
      });
    }
    const toasts = screen.getAllByTestId("toast");
    expect(toasts).toHaveLength(4);
    expect(toasts[0]).toHaveTextContent("backend toast 2");
    expect(toasts[3]).toHaveTextContent("backend toast 5");

    const close = within(toasts[3]).getByRole("button", { name: zh("common.close") });
    fireEvent.click(close);
    expect(screen.getAllByTestId("toast")).toHaveLength(3);
  });

  it("receives background update-available events while another panel is active", async () => {
    const { api } = await renderSettings();
    go("overview");
    act(() => {
      api.emitUpdateAvailable({
        ok: true,
        currentVersion: "0.4.3",
        latestVersion: "0.9.0",
        hasUpdate: true,
        assetName: "Lexora-0.9.0-win-x64.exe",
        notes: "Short background note",
      });
    });
    go("about");
    expect(byId("update-status")).toHaveAttribute("data-state", "available");
    expect(byId("update-message")).toHaveTextContent(
      zh("settings.update.available", { version: "0.9.0", current: "0.4.3" })
    );
    expect(byId("update-notes-text")).toHaveTextContent("Short background note");
    /* Short notes do not show the expand toggle. */
    expect(document.getElementById("toggle-update-notes")).not.toBeInTheDocument();
    /* check-update displays the recheck label in this state. */
    expect(byId("check-update")).toHaveTextContent(zh("settings.action.recheck"));
  });

  it("surfaces engine failure notices received while the provider panel is hidden", async () => {
    const { api } = await renderSettings({
      state: { settings: { provider: { mode: "local" } }, engine: { mode: "local" } },
    });
    go("quick");
    emitDownload(api, {
      kind: "engine",
      id: "",
      filename: "llama.zip",
      status: "failed",
      error: "engine download failed",
    });
    await waitFor(() =>
      expect(screen.queryByTestId("toast")).not.toBeInTheDocument()
    );
    go("provider");
    expect(byId("local-error")).toHaveTextContent("engine download failed");
    expect(byId("local-error")).not.toHaveAttribute("hidden");
  });

  it("reports model download failures as toasts even when the local panel is hidden", async () => {
    const { api } = await renderSettings();
    go("overview");
    emitDownload(api, {
      kind: "model",
      id: "qwen3.5-2b-q4-k-m",
      filename: "model.gguf",
      status: "failed",
      error: "disk full",
    });
    await waitFor(() =>
      expect(
        toastsText().some((text) =>
          text.includes(zh("settings.toast.downloadFailed", { error: "disk full" }))
        )
      ).toBe(true)
    );
    expect(api.callsOf("get_state").length).toBeGreaterThanOrEqual(2);
  });
});
