import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { translate } from "@/lib/i18n";
import { formatBytes } from "@/lib/settings/format";
import { providerBadge } from "@/components/settings/panels/ProviderPanel";
import {
  byId,
  emitDownload,
  go,
  lastUpdate,
  mutateState,
  renderSettings,
} from "@/lib/settings/test-utils";
import type { ApiResult, EngineStatus } from "@/lib/settings/types";

const zh = (key: string, params?: Record<string, string | number>) =>
  translate("zh", key, params);

function pickOption(id: string, value: string) {
  fireEvent.click(byId(id));
  const option = document.querySelector<HTMLElement>(
    `[data-testid="${id}-option"][data-value="${value}"]`
  );
  if (!option) throw new Error(`option ${value} not found in ${id}`);
  fireEvent.click(option);
}

function openOptions(id: string): string[] {
  fireEvent.click(byId(id));
  return Array.from(
    document.querySelectorAll<HTMLElement>(`[data-testid="${id}-option"]`)
  ).map((element) => element.getAttribute("data-value") ?? "");
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function engine(partial: Partial<EngineStatus>): EngineStatus {
  return {
    mode: "online",
    ready: true,
    hint: "",
    providerLabel: "在线 · deepseek-chat",
    onlineConfigured: true,
    localState: "stopped",
    localModelFile: "",
    localModelName: "",
    localError: "",
    engineAvailable: false,
    engineOutdated: false,
    ...partial,
  };
}

const MODELS = [
  {
    file: "qwen3.5-2b-q4-k-m.gguf",
    name: "Qwen3.5 2B Q4_K_M",
    path: "C:\\models\\qwen3.5-2b-q4-k-m.gguf",
    sizeBytes: 1395864371,
    modifiedAt: 1,
    catalogId: "qwen3.5-2b-q4-k-m",
  },
  {
    file: "legacy.gguf",
    name: "Legacy GGUF",
    path: "C:\\models\\legacy.gguf",
    sizeBytes: 500000,
    modifiedAt: 1,
    catalogId: "",
  },
];

const LOCAL_STATE = {
  settings: {
    provider: {
      mode: "local" as const,
      local: { selectedModel: "", keepRunning: false },
    },
  },
  engine: {
    mode: "local",
    ready: false,
    engineAvailable: false,
    localState: "stopped",
    localError: "",
    onlineConfigured: true,
  },
  models: MODELS,
};

describe("provider badge mapping", () => {
  it("follows the legacy branch order for every engine state", () => {
    expect(providerBadge(engine({ mode: "online", ready: true }))).toEqual({
      tone: "ok",
      key: "settings.provider.onlineReady",
    });
    expect(providerBadge(engine({ mode: "online", ready: false, onlineConfigured: true }))).toEqual({
      tone: "warn",
      key: "settings.provider.onlineUnverified",
    });
    expect(providerBadge(engine({ mode: "online", ready: false, onlineConfigured: false }))).toEqual({
      tone: "warn",
      key: "settings.provider.onlineUnconfigured",
    });
    expect(providerBadge(engine({ mode: "local", localState: "ready" }))).toEqual({
      tone: "ok",
      key: "settings.provider.localRunning",
    });
    expect(providerBadge(engine({ mode: "local", localState: "starting" }))).toEqual({
      tone: "warn",
      key: "settings.provider.localStarting",
    });
    expect(providerBadge(engine({ mode: "local", localState: "error" }))).toEqual({
      tone: "error",
      key: "settings.provider.localError",
    });
    expect(
      providerBadge(engine({ mode: "local", localState: "stopped", engineAvailable: true }))
    ).toEqual({ tone: "muted", key: "settings.provider.localStopped" });
    expect(
      providerBadge(engine({ mode: "local", localState: "stopped", engineAvailable: false }))
    ).toEqual({ tone: "warn", key: "settings.provider.localNoEngine" });
  });
});

describe("online provider panel", () => {
  it("switches presets: fills URLs, clears key/model and cancels pending drafts", async () => {
    const { api } = await renderSettings({
      state: {
        settings: {
          provider: {
            online: {
              preset: "deepseek",
        baseUrl: "https://api.deepseek.com",
              apiKeySet: true,
              model: "deepseek-chat",
            },
          },
        },
      },
    });
    go("provider");
    const baseUrl = byId<HTMLInputElement>("online-base-url");
    const apiKey = byId<HTMLInputElement>("online-api-key");
    fireEvent.focus(baseUrl);
    fireEvent.change(baseUrl, { target: { value: "https://typed.example/v1" } });
    fireEvent.focus(apiKey);
    fireEvent.change(apiKey, { target: { value: "sk-typed" } });

    pickOption("online-preset", "opencode-go");
    await waitFor(() =>
      expect(api.state.settings.provider.online).toMatchObject({
        preset: "opencode-go",
        baseUrl: "https://opencode.ai/inference/go/openai/v1",
        modelsBaseUrl: "https://opencode.ai/inference/go/v1",
        model: "",
      })
    );
    expect(lastUpdate(api)).toEqual({
      provider: {
        online: {
          preset: "opencode-go",
          baseUrl: "https://opencode.ai/inference/go/openai/v1",
          modelsBaseUrl: "https://opencode.ai/inference/go/v1",
          model: "",
          models: [],
          modelLimits: {},
        },
      },
    });
    expect(byId<HTMLInputElement>("online-base-url").value).toBe(
      "https://opencode.ai/inference/go/openai/v1"
    );
    expect(byId<HTMLInputElement>("online-api-key").value).toBe("");

    /* Draft timers were cancelled: no late write can resurrect the old provider. */
    await new Promise((resolve) => setTimeout(resolve, 560));
    expect(api.callsOf("update_settings")).toHaveLength(1);
    expect(api.state.settings.provider.online.baseUrl).toBe(
      "https://opencode.ai/inference/go/openai/v1"
    );

    /* Selecting a different preset resets the hint copy. */
    expect(document.getElementById("online-preset-hint") ?? document.querySelector(".st-field .st-hint")).toBeTruthy();
    expect(screen.getByText(zh("settings.preset.opencode-go.hint"))).toBeInTheDocument();
  });

  it("fetches models with the typed URL/key, caches per credentials and selects/customizes the model", async () => {
    const { api } = await renderSettings({
      onlineModels: ["deepseek-chat", "deepseek-reasoner", "deepseek-chat"],
      onlineModelLimits: { "deepseek-chat": { contextWindow: 32768, maxOutputTokens: 4096 } },
    });
    go("provider");
    const apiKey = byId<HTMLInputElement>("online-api-key");
    fireEvent.focus(apiKey);
    fireEvent.change(apiKey, { target: { value: "sk-typed" } });
    fireEvent.click(byId("fetch-online-models"));

    await waitFor(() => expect(api.callsOf("list_online_models")).toHaveLength(1));
    expect(api.callsOf("list_online_models")[0].args).toEqual({
      baseUrl: "https://api.deepseek.com",
      apiKey: "sk-typed",
    });
    await waitFor(() =>
      expect(byId("online-model-hint")).toHaveTextContent(
        zh("settings.hint.modelsLoaded", { count: 2 })
      )
    );
    await waitFor(() =>
      expect(api.state.settings.provider.online.modelLimits).toEqual({
        "deepseek-chat": { contextWindow: 32768, maxOutputTokens: 4096 },
      })
    );
    const optionValues = openOptions("online-model");
    expect(optionValues).toEqual([
      "deepseek-chat",
      "deepseek-reasoner",
      "__custom__",
    ]);
    fireEvent.change(byId("online-model-search"), { target: { value: "reasoner" } });
    expect(
      Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="online-model-option"]')
      ).map((element) => element.getAttribute("data-value"))
    ).toEqual(["deepseek-reasoner"]);
    fireEvent.click(
      document.querySelector<HTMLElement>(
        '[data-testid="online-model-option"][data-value="deepseek-reasoner"]'
      )!
    );
    expect(byId("fetch-online-models")).toHaveTextContent(zh("settings.action.fetchModels"));

    await waitFor(() => expect(api.state.settings.provider.online.model).toBe("deepseek-reasoner"));
    expect(lastUpdate(api)).toEqual({
      provider: { online: { model: "deepseek-reasoner" } },
    });

    /* Choosing "__custom__" reveals the custom input, focuses/selects it, and
     * does not write a sentinel to the backend. */
    pickOption("online-model", "__custom__");
    const custom = await screen.findByDisplayValue("deepseek-reasoner");
    expect(custom.id).toBe("online-model-custom");
    expect(document.activeElement).toBe(custom);
    expect(api.state.settings.provider.online.model).toBe("deepseek-reasoner");

    fireEvent.focus(custom);
    fireEvent.change(custom, { target: { value: "  my-custom-model  " } });
    fireEvent.blur(custom);
    await waitFor(() => expect(api.state.settings.provider.online.model).toBe("my-custom-model"));
    expect(byId("online-model-custom")).toBeInTheDocument();

    /* Switching back to a listed model leaves custom mode and drops the draft. */
    pickOption("online-model", "deepseek-reasoner");
    await waitFor(() =>
      expect(document.getElementById("online-model-custom")).not.toBeInTheDocument()
    );
    await waitFor(() => expect(api.state.settings.provider.online.model).toBe("deepseek-reasoner"));
    pickOption("online-model", "__custom__");
    await waitFor(() => expect(byId<HTMLInputElement>("online-model-custom").value).toBe("deepseek-reasoner"));

    /* Leaving custom mode with an empty name restores the previous select value. */
    fireEvent.focus(byId("online-model-custom"));
    fireEvent.change(byId("online-model-custom"), { target: { value: "   " } });
    fireEvent.blur(byId("online-model-custom"));
    await waitFor(() =>
      expect(document.getElementById("online-model-custom")).not.toBeInTheDocument()
    );
    expect(byId("online-model")).toHaveAttribute("data-value", "deepseek-reasoner");
  });

  it("validates the base URL for fetch and surfaces backend errors/hints", async () => {
    const { api } = await renderSettings();
    go("provider");

    fireEvent.change(byId("online-base-url"), { target: { value: "   " } });
    fireEvent.click(byId("fetch-online-models"));
    await waitFor(() =>
      expect(byId("online-model-error")).toHaveTextContent(zh("settings.error.baseUrlRequired"))
    );
    expect(byId("online-model-error")).not.toHaveAttribute("hidden");

    fireEvent.change(byId("online-base-url"), { target: { value: "ftp://bad" } });
    fireEvent.click(byId("fetch-online-models"));
    await waitFor(() =>
      expect(byId("online-model-error")).toHaveTextContent(zh("settings.error.baseUrlScheme"))
    );
    expect(api.callsOf("list_online_models")).toHaveLength(0);

    api.listOnlineModels = vi.fn(async () => ({
      ok: false,
      models: [],
      error: "fetch denied",
      hint: "check the key",
    }));
    fireEvent.change(byId("online-base-url"), { target: { value: "https://new.example/v1" } });
    fireEvent.click(byId("fetch-online-models"));
    await waitFor(() => expect(byId("online-model-error")).toHaveTextContent("fetch denied"));
    expect(byId("online-model-hint")).toHaveTextContent("check the key");
    expect(api.listOnlineModels).toHaveBeenCalledWith({
      baseUrl: "https://new.example/v1",
      apiKey: "",
    });

    api.listOnlineModels = vi.fn(async () => ({
      ok: false,
      models: [],
      error: "",
      hint: "",
    }));
    fireEvent.click(byId("fetch-online-models"));
    await waitFor(() =>
      expect(byId("online-model-error")).toHaveTextContent(zh("settings.error.fetchModels"))
    );
    expect(byId("online-model-hint")).toHaveTextContent(zh("settings.hint.fetchModelsFallback"));

    api.listOnlineModels = vi.fn(async () => ({ ok: true, models: ["only"], error: "", hint: "" }));
    fireEvent.click(byId("fetch-online-models"));
    await waitFor(() => expect(byId("online-model-error")).toHaveAttribute("hidden"));
    await waitFor(() =>
      expect(byId("online-model-hint")).toHaveTextContent(
        zh("settings.hint.modelsLoaded", { count: 1 })
      )
    );

    api.listOnlineModels = vi.fn(async () => ({ ok: true, models: [], error: "", hint: "" }));
    fireEvent.click(byId("fetch-online-models"));
    await waitFor(() =>
      expect(byId("online-model-hint")).toHaveTextContent(zh("settings.hint.modelsEmpty"))
    );
  });

  it("tests the connection with typed values, reports success/missing model and failures", async () => {
    const { api } = await renderSettings({
      testResult: { ok: true, latencyMs: 321, models: ["deepseek-chat", "other"] },
    });
    go("provider");
    fireEvent.change(byId("online-base-url"), { target: { value: "https://typed.example/v1" } });
    fireEvent.change(byId("online-api-key"), { target: { value: "sk-draft" } });
    fireEvent.click(byId("test-connection"));
    await waitFor(() => expect(api.callsOf("test_online")).toHaveLength(1));
    expect(api.callsOf("test_online")[0].args).toEqual({
      baseUrl: "https://typed.example/v1",
      apiKey: "sk-draft",
      model: "deepseek-chat",
      timeoutMs: 60000,
    });
    await waitFor(() => expect(byId("test-badge")).toHaveTextContent(zh("settings.status.connected")));
    expect(byId("test-badge")).toHaveTextContent("321 ms");
    expect(byId("test-badge")).toHaveTextContent(zh("settings.hint.modelsAvailable", { count: 2 }));
    expect(byId("online-model-hint")).toHaveTextContent(
      zh("settings.hint.modelsLoaded", { count: 2 })
    );
    /* Returned models refresh the select cache under the typed credentials. */
    const options = openOptions("online-model");
    expect(options).toContain("other");
    fireEvent.keyDown(byId("online-model-search"), { key: "Escape" });
    expect(byId("test-error")).toHaveAttribute("hidden");

    /* Saved model missing from the returned list → inline model-missing error. */
    api.testOnline = vi.fn(async () => ({
      ok: true,
      latencyMs: 10,
      models: ["other"],
    }));
    fireEvent.click(byId("test-connection"));
    await waitFor(() =>
      expect(byId("test-error")).toHaveTextContent(
        zh("settings.error.modelMissing", { model: "deepseek-chat" })
      )
    );
    expect(byId("test-badge")).toHaveTextContent(zh("settings.status.connected"));

    /* Failure: badge connection-failed + backend error/hint in the inline error. */
    api.testOnline = vi.fn(async () => ({
      ok: false,
      error: "invalid key",
      hint: "check the key",
    }));
    fireEvent.click(byId("test-connection"));
    await waitFor(() => expect(byId("test-error")).toHaveTextContent("invalid key"));
    expect(byId("test-error").textContent).toBe("invalid key\ncheck the key");
    expect(byId("test-badge")).toHaveTextContent(zh("settings.badge.connectionFailed"));
    expect(byId("test-badge")).toHaveAttribute("data-tone", "error");

    /* No backend message → generic localized fallback. */
    api.testOnline = vi.fn(async () => ({ ok: false }));
    fireEvent.click(byId("test-connection"));
    await waitFor(() =>
      expect(byId("test-error")).toHaveTextContent(zh("settings.error.testConnection"))
    );

    /* Pre-flight validation never calls test_online. */
    api.testOnline = vi.fn(async () => ({ ok: true, latencyMs: 1 }));
    fireEvent.change(byId("online-base-url"), { target: { value: "" } });
    fireEvent.click(byId("test-connection"));
    await waitFor(() =>
      expect(byId("test-error")).toHaveTextContent(zh("settings.error.baseUrlRequired"))
    );
    expect(api.testOnline).not.toHaveBeenCalled();
    expect(document.getElementById("test-badge")).not.toBeInTheDocument();

    /* Custom model draft is sent when custom mode is active. */
    fireEvent.change(byId("online-base-url"), { target: { value: "https://ok.example/v1" } });
    pickOption("online-model", "__custom__");
    fireEvent.change(byId("online-model-custom"), { target: { value: "  custom-model  " } });
    fireEvent.click(byId("test-connection"));
    await waitFor(() => expect(api.testOnline).toHaveBeenCalled());
    const testMock = api.testOnline as unknown as {
      mock: { calls: Array<[Record<string, unknown>]> };
    };
    expect(testMock.mock.calls[0][0]).toMatchObject({ model: "custom-model" });
  });

  it("saves the model API key write-only and offers clearing instead of viewing", async () => {
    const { api } = await renderSettings();
    go("provider");
    const input = byId<HTMLInputElement>("online-api-key");
    expect(input.type).toBe("password");
    expect(input.value).toBe("");
    expect(document.getElementById("api-key-toggle")).toBeNull();
    expect(byId("save-online-key")).toHaveTextContent(zh("settings.onlineKey.save"));
    expect(byId("save-online-key")).toHaveTextContent("保存");
    expect(document.querySelector(".st-key-status")).toBeNull();
    fireEvent.click(screen.getByTestId("online-key-link"));
    await waitFor(() =>
      expect(api.callsOf("open_external").at(-1)?.args).toEqual({
        url: "https://platform.deepseek.com/api_keys",
      })
    );
    fireEvent.change(input, { target: { value: "sk-new-secret" } });
    fireEvent.click(byId("save-online-key"));
    await waitFor(() => expect(api.state.settings.provider.online.apiKeySet).toBe(true));
    expect(lastUpdate(api)).toEqual({ provider: { online: { apiKey: "sk-new-secret" } } });
    expect((byId<HTMLInputElement>("online-api-key") as HTMLInputElement).value).toBe("");
    expect(api.state.settings.provider.online.apiKey).toBeUndefined();
    expect(byId("online-api-key")).toHaveAttribute(
      "placeholder",
      zh("settings.onlineKey.replacePlaceholder")
    );
    fireEvent.click(byId("clear-online-key"));
    await waitFor(() => expect(api.state.settings.provider.online.apiKeySet).toBe(false));
    expect(lastUpdate(api)).toEqual({ provider: { online: { apiKey: "" } } });
    expect(document.getElementById("clear-online-key")).toBeNull();
  });

  it("switches provider mode through the tab contract and updates the service badge", async () => {
    const { api } = await renderSettings();
    go("provider");
    fireEvent.click(byId("mode-local"));
    await waitFor(() => expect(api.state.settings.provider.mode).toBe("local"));
    expect(byId("mode-local")).toHaveAttribute("aria-selected", "true");
    expect(byId("mode-online")).toHaveAttribute("aria-selected", "false");
    await waitFor(() =>
      expect(byId("provider-badge")).toHaveTextContent(zh("settings.provider.localNoEngine"))
    );
    expect(document.getElementById("provider-local")).not.toHaveAttribute("hidden");
    expect(document.getElementById("provider-online")).toHaveAttribute("hidden");
    fireEvent.click(byId("mode-online"));
    await waitFor(() => expect(api.state.settings.provider.mode).toBe("online"));
    expect(byId("provider-badge")).toHaveTextContent(zh("settings.provider.onlineReady"));
    expect(document.getElementById("provider-online")).not.toHaveAttribute("hidden");
    expect(document.getElementById("provider-local")).toHaveAttribute("hidden");
  });
});

describe("local model provider panel", () => {
  async function setupLocal() {
    const result = await renderSettings({
      state: LOCAL_STATE,
      locale: "zh",
    });
    mutateState(result.api, (state) => {
      const entry = state.catalog.find((item) => item.id === "qwen3.5-2b-q4-k-m");
      if (entry) entry.installed = true;
    });
    go("provider");
    return result;
  }

  it("renders hardware recommendation, installed models and selection state", async () => {
    const { api } = await setupLocal();
    expect(screen.getByTestId("local-hardware-summary")).toHaveTextContent(
      [
        zh("settings.hardware.memory", { size: formatBytes(17179869184) }),
        zh("settings.hardware.cpuThreads", { count: 8 }),
        "Test GPU",
        zh("settings.hardware.vram", { size: formatBytes(4294967296) }),
      ].join(" · ")
    );
    expect(screen.getByTestId("local-hardware-reason")).toHaveTextContent(
      zh("settings.hardware.recommendation", { reason: "16 GB RAM and 8 threads" })
    );
    expect(screen.getByTestId("local-models-hint")).toHaveTextContent(
      zh("settings.hint.modelSelectionMissing")
    );
    const rows = screen.getAllByTestId("local-model-row");
    expect(rows).toHaveLength(2);
    const qwenRow = rows[0];
    expect(within(qwenRow).getByText("Qwen3.5 2B Q4_K_M")).toBeInTheDocument();
    expect(within(qwenRow).getByText(zh("settings.modelRole.builtin"))).toBeInTheDocument();
    const selectButton = within(qwenRow).getByTestId("local-model-select") as HTMLButtonElement;
    expect(selectButton).toBeEnabled();
    expect(selectButton).toHaveTextContent(zh("settings.action.select"));
    expect(within(qwenRow).getByText(zh("settings.badge.recommended"))).toBeInTheDocument();
    /* Non-Qwen legacy file exposes only the armed delete button. */
    const legacyRow = rows[1];
    expect(within(legacyRow).queryByTestId("local-model-select")).not.toBeInTheDocument();
    expect(within(legacyRow).getByTestId("local-model-delete")).toHaveTextContent(
      zh("settings.action.delete")
    );

    fireEvent.click(selectButton);
    await waitFor(() =>
      expect(api.state.settings.provider.local.selectedModel).toBe("qwen3.5-2b-q4-k-m")
    );
    expect(lastUpdate(api)).toEqual({
      provider: { local: { selectedModel: "qwen3.5-2b-q4-k-m" } },
    });
    await waitFor(() => expect(selectButton).toHaveAttribute("aria-pressed", "true"));
    expect(selectButton).toHaveTextContent(zh("settings.action.selected"));
    expect(screen.getByTestId("local-models-hint")).toHaveTextContent(
      zh("settings.hint.modelSelectionReady")
    );
    /* Engine is stopped → no "switched model restarts engine" toast. */
    expect(screen.queryByTestId("toast")).not.toBeInTheDocument();

    /* Running engine: selecting a different installed model shows the switch toast. */
    mutateState(api, (state) => {
      state.engine.localState = "ready";
      state.catalog.find((item) => item.id === "qwen3.5-0.8b-q4-k-m")!.installed = true;
      state.models.push({
        file: "qwen3.5-0.8b-q4-k-m.gguf",
        name: "Qwen3.5 0.8B Q4_K_M",
        path: "C:\\models\\qwen3.5-0.8b-q4-k-m.gguf",
        sizeBytes: 536870912,
        modifiedAt: 2,
        catalogId: "qwen3.5-0.8b-q4-k-m",
      });
    });
    const buttons = screen.getAllByTestId("local-model-select");
    expect(buttons[0]).toHaveTextContent(zh("settings.action.selected"));
    fireEvent.click(buttons[1]);
    await waitFor(() =>
      expect(api.state.settings.provider.local.selectedModel).toBe("qwen3.5-0.8b-q4-k-m")
    );
    const toast = await screen.findByTestId("toast");
    expect(toast).toHaveTextContent(zh("settings.toast.modelSwitched"));
  });

  it("handles engine download progress, cancellation, failure and refresh", async () => {
    const { api } = await setupLocal();
    expect(byId("engine-title")).toHaveTextContent(zh("settings.engine.missing"));
    fireEvent.click(byId("download-engine"));
    await waitFor(() => expect(api.callsOf("download_engine")).toHaveLength(1));
    expect(byId("download-engine")).toBeEnabled();

    emitDownload(api, {
      kind: "engine",
      id: "",
      filename: "llama-b11851.zip",
      received: 512,
      total: 1024,
      percent: 50,
    });
    await waitFor(() => expect(screen.getByTestId("engine-title")).toHaveTextContent(zh("settings.engine.downloading")));
    expect(screen.getByTestId("engine-sub")).toHaveTextContent("llama-b11851.zip");
    expect(screen.getByTestId("engine-progress-text")).toHaveTextContent("512 B / 1 KB · 50%");
    expect(screen.getByTestId("engine-progress-fill")).toHaveStyle({ width: "50%" });
    expect(byId("cancel-engine-download")).toBeInTheDocument();
    expect(document.getElementById("download-engine")).not.toBeInTheDocument();

    emitDownload(api, {
      kind: "engine",
      id: "",
      filename: "llama-b11851.zip",
      received: 1024,
      total: 1024,
      percent: 100,
      status: "verifying",
    });
    await waitFor(() =>
      expect(screen.getByTestId("engine-progress-text")).toHaveTextContent(zh("settings.status.verifying"))
    );

    fireEvent.click(byId("cancel-engine-download"));
    await waitFor(() => expect(api.callsOf("cancel_download")).toHaveLength(1));
    expect(api.callsOf("cancel_download")[0].args).toEqual({ id: "engine" });

    /* Terminal failure: inline local error, no toast (legacy). */
    emitDownload(api, {
      kind: "engine",
      id: "",
      filename: "llama-b11851.zip",
      status: "failed",
      error: "download broke",
    });
    await waitFor(() => expect(byId("local-error")).toHaveTextContent("download broke"));
    expect(screen.queryByTestId("toast")).not.toBeInTheDocument();
    expect(screen.queryByTestId("engine-progress")).not.toBeInTheDocument();

    /* Engine becomes available after refresh + state broadcast. */
    mutateState(api, (state) => {
      state.engine.engineAvailable = true;
    });
    expect(screen.getByTestId("engine-title")).toHaveTextContent(zh("settings.engine.installed"));
    expect(document.getElementById("download-engine")).not.toBeInTheDocument();
  });

  it("shows the catalog, downloads with live progress, cancels only while downloading and reports failures", async () => {
    const { api } = await setupLocal();
    expect(byId("catalog")).toHaveAttribute("hidden");
    fireEvent.click(byId("toggle-catalog"));
    expect(byId("toggle-catalog")).toHaveAttribute("aria-expanded", "true");
    expect(byId("catalog")).not.toHaveAttribute("hidden");
    const rows = screen.getAllByTestId("catalog-row");
    expect(rows).toHaveLength(6);
    const qwenId = "qwen3.5-0.8b-q4-k-m";
    const installButton = document.querySelector(
      `[data-catalog-download="${qwenId}"]`
    ) as HTMLButtonElement;
    expect(installButton).toBeInTheDocument();
    fireEvent.click(installButton);
    await waitFor(() => expect(api.callsOf("download_model")).toHaveLength(1));
    expect(api.callsOf("download_model")[0].args).toEqual({ id: qwenId });

    emitDownload(api, {
      kind: "model",
      id: qwenId,
      filename: "Qwen3.5-0.8B-Q4_K_M.gguf",
      received: 420,
      total: 1000,
      percent: 42,
    });
    await waitFor(() => expect(screen.getByTestId("catalog-progress-text")).toHaveTextContent("42%"));
    expect(byId("catalog-progress-fill")).toHaveStyle({ width: "42%" });
    expect(document.querySelector(`[data-catalog-download="${qwenId}"]`)).not.toBeInTheDocument();
    const cancel = document.querySelector(`[data-catalog-cancel="${qwenId}"]`) as HTMLButtonElement;
    expect(cancel).toBeInTheDocument();
    fireEvent.click(cancel);
    await waitFor(() => expect(api.callsOf("cancel_download")).toHaveLength(1));
    expect(api.callsOf("cancel_download")[0].args).toEqual({ id: qwenId });

    /* Verifying hides cancel (and shows the localized verifying label). */
    emitDownload(api, {
      kind: "model",
      id: "qwen3.5-2b-q4-k-m",
      filename: "mmproj-F16.gguf",
      percent: 25.4,
      status: "verifying",
    });
    await waitFor(() =>
      expect(screen.getByTestId("catalog-progress-text")).toHaveTextContent(
        zh("settings.status.verifying")
      )
    );
    expect(document.querySelector('[data-catalog-cancel="qwen3.5-2b-q4-k-m"]')).not.toBeInTheDocument();

    /* Projector stage title. */
    emitDownload(api, {
      kind: "model",
      id: "qwen3.5-2b-q4-k-m",
      filename: "mmproj-F16.gguf",
      percent: 25.4,
      status: "downloading",
    });
    await waitFor(() =>
      expect(screen.getByTestId("catalog-progress-text")).toHaveTextContent(
        zh("settings.catalog.mmproj", { percent: 25 })
      )
    );

    /* Terminal failure → toast + refresh; the progress slot disappears. */
    emitDownload(api, {
      kind: "model",
      id: "qwen3.5-2b-q4-k-m",
      filename: "mmproj-F16.gguf",
      status: "failed",
      error: "disk full",
    });
    await waitFor(() =>
      expect(screen.getAllByTestId("toast").some((toast) =>
        toast.textContent?.includes(zh("settings.toast.downloadFailed", { error: "disk full" }))
      )).toBe(true)
    );
    /* The installed Qwen3.5 2B entry returns to the installed badge and its
     * progress slot disappears once the terminal event has been handled. */
    await waitFor(() =>
      expect(
        document.querySelector('[data-catalog-installed="qwen3.5-2b-q4-k-m"]')
      ).toHaveTextContent(zh("settings.badge.installed"))
    );
    expect(screen.queryByTestId("catalog-progress-text")).not.toBeInTheDocument();
  });

  it("imports, removes legacy models and runs start/restart/stop with inline errors", async () => {
    const { api } = await setupLocal();
    fireEvent.click(byId("import-model"));
    await waitFor(() => expect(api.callsOf("import_model")).toHaveLength(1));
    const importedToast = await screen.findByTestId("toast");
    expect(importedToast).toHaveTextContent(zh("settings.toast.modelImported"));

    /* Remove legacy model with the two-step armed confirm. */
    const legacyRow = screen.getAllByTestId("local-model-row")[1];
    const deleteButton = within(legacyRow).getByTestId("local-model-delete");
    fireEvent.click(deleteButton);
    expect(deleteButton).toHaveAttribute("data-armed", "1");
    expect(deleteButton).toHaveTextContent(zh("settings.action.confirmDelete"));
    expect(api.callsOf("remove_model")).toHaveLength(0);
    fireEvent.click(deleteButton);
    await waitFor(() => expect(api.callsOf("remove_model")).toHaveLength(1));
    expect(api.callsOf("remove_model")[0].args).toEqual({ file: "legacy.gguf" });
    await waitFor(() => expect(screen.getAllByTestId("local-model-row")).toHaveLength(1));

    /* Start → running; restart flushes only the save queue, not text drafts. */
    fireEvent.click(byId("start-local"));
    await waitFor(() => expect(api.callsOf("start_local")).toHaveLength(1));
    await waitFor(() => expect(byId("local-state-badge")).toHaveTextContent(zh("settings.status.running")));
    expect(byId("stop-local")).toBeInTheDocument();
    expect(document.getElementById("start-local")).not.toBeInTheDocument();
    expect(screen.getByTestId("local-state-hint")).toHaveTextContent(zh("settings.hint.modelReady"));

    /* An unrelated online API key draft must not be flushed by restart. */
    const apiKey = byId<HTMLInputElement>("online-api-key");
    fireEvent.focus(apiKey);
    fireEvent.change(apiKey, { target: { value: "sk-unrelated-draft" } });
    fireEvent.click(byId("restart-local"));
    await waitFor(() => expect(api.callsOf("restart_local")).toHaveLength(1));
    expect(api.callsOf("update_settings")).toHaveLength(0);
    expect(byId<HTMLInputElement>("online-api-key").value).toBe("sk-unrelated-draft");
    fireEvent.blur(window);

    fireEvent.click(byId("stop-local"));
    await waitFor(() => expect(api.callsOf("stop_local")).toHaveLength(1));
    await waitFor(() => expect(byId("start-local")).toBeInTheDocument());
    expect(byId("local-state-badge")).toHaveTextContent(zh("settings.engine.notStarted"));

    /* Failure path shows backend error + hint inline and leaves the state stopped. */
    api.startLocal = vi.fn(async () => ({ ok: false, error: "no engine", hint: "download it" }));
    fireEvent.click(byId("start-local"));
    await waitFor(() => expect(byId("local-error")).toHaveTextContent("no engine"));
    expect(byId("local-error").textContent).toBe("no engine\ndownload it");
    expect(byId("local-state-badge")).toHaveTextContent(zh("settings.engine.notStarted"));

    /* Engine-provided localError is rendered when no command error is set. */
    mutateState(api, (state) => {
      state.engine.localError = "engine crashed";
      state.engine.localState = "error";
    });
    /* The command error still wins until the next action clears it. */
    expect(byId("local-error")).toHaveTextContent("no engine");
    expect(byId("local-state-badge")).toHaveTextContent(zh("settings.status.startFailed"));

    api.startLocal = vi.fn(async () => ({ ok: true }));
    mutateState(api, (state) => {
      state.engine.localError = "";
      state.engine.localState = "stopped";
      state.settings.provider.local.keepRunning = true;
    });
    fireEvent.click(byId("start-local"));
    await waitFor(() => expect(byId("local-error")).toHaveAttribute("hidden"));
    expect(screen.getByTestId("local-state-hint")).toHaveTextContent(zh("settings.hint.idleStopped"));
  });

  it("lets the user choose CPU/GPU, low-resource mode and idle unload", async () => {
    const { api } = await setupLocal();
    expect(byId("local-device-cpu")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(byId("local-device-gpu"));
    await waitFor(() => {
      const calls = api.callsOf("update_settings");
      expect(calls[calls.length - 1].args).toEqual({
        patch: { provider: { local: { device: "gpu" } } },
      });
    });
    mutateState(api, (state) => {
      state.settings.provider.local.device = "gpu";
      state.engine.engineAvailable = false;
      state.engine.engineOutdated = false;
    });
    expect(screen.getByTestId("engine-title")).toHaveTextContent(zh("settings.engine.gpuMissing"));
    expect(byId("download-engine")).toHaveTextContent(zh("settings.action.downloadGpuEngine"));
    mutateState(api, (state) => {
      state.engine.engineAvailable = true;
      state.engine.engineOutdated = true;
    });
    expect(byId("engine-title")).toHaveTextContent(zh("settings.engine.updateTitle"));
    expect(byId("download-engine")).toHaveTextContent(zh("settings.action.updateEngine"));

    fireEvent.click(screen.getByTestId("local-low-resource"));
    await waitFor(() => {
      const calls = api.callsOf("update_settings");
      expect(calls[calls.length - 1].args).toEqual({
        patch: { provider: { local: { lowResource: false } } },
      });
    });

    const idle = byId<HTMLSelectElement>("local-idle-timeout");
    expect(idle.value).toBe("5");
    fireEvent.change(idle, { target: { value: "30" } });
    await waitFor(() => {
      const calls = api.callsOf("update_settings");
      expect(calls[calls.length - 1].args).toEqual({
        patch: { provider: { local: { idleTimeoutMinutes: 30 } } },
      });
    });
  });

  it("exposes the Performance mode info tip and shows loading states for start and stop", async () => {
    const { api } = await setupLocal();
    expect(screen.getByText(zh("settings.local.performanceMode"))).toBeInTheDocument();
    const tip = screen.getByTestId("local-performance-tip");
    const bubble = screen.getByTestId("local-performance-tip-bubble");
    expect(tip).toHaveAttribute("aria-label", zh("common.infoTip"));
    expect(bubble).toHaveAttribute("hidden");
    fireEvent.mouseEnter(tip);
    expect(bubble).not.toHaveAttribute("hidden");
    expect(bubble).toHaveTextContent(zh("settings.local.performanceModeTip"));
    fireEvent.mouseLeave(tip);
    expect(bubble).toHaveAttribute("hidden");

    let resolveStart: (value: ApiResult) => void = () => {};
    api.startLocal = vi.fn(
      () =>
        new Promise<ApiResult>((resolve) => {
          resolveStart = resolve;
        })
    );
    fireEvent.click(byId("start-local"));
    await waitFor(() => expect(api.startLocal).toHaveBeenCalledTimes(1));
    const start = byId<HTMLButtonElement>("start-local");
    expect(start).toBeDisabled();
    expect(start).toHaveAttribute("data-loading", "true");
    expect(start).toHaveAttribute("aria-busy", "true");
    expect(start).toHaveTextContent(zh("settings.status.starting"));
    expect(start.querySelector(".st-btn-spinner")).toBeInTheDocument();

    mutateState(api, (state) => {
      state.engine.localState = "ready";
    });
    resolveStart({ ok: true });
    await waitFor(() => expect(byId("local-state-badge")).toHaveTextContent(zh("settings.status.running")));
    expect(byId("stop-local")).toBeInTheDocument();

    let resolveStop: (value: ApiResult) => void = () => {};
    api.stopLocal = vi.fn(
      () =>
        new Promise<ApiResult>((resolve) => {
          resolveStop = resolve;
        })
    );
    fireEvent.click(byId("stop-local"));
    await waitFor(() => expect(api.stopLocal).toHaveBeenCalledTimes(1));
    const stop = byId<HTMLButtonElement>("stop-local");
    expect(stop).toBeDisabled();
    expect(stop).toHaveAttribute("data-loading", "true");
    expect(stop).toHaveTextContent(zh("settings.local.stopping"));
    expect(stop.querySelector(".st-btn-spinner")).toBeInTheDocument();
    expect(document.getElementById("start-local")).not.toBeInTheDocument();

    mutateState(api, (state) => {
      state.engine.localState = "stopped";
    });
    resolveStop({ ok: true });
    await waitFor(() => expect(byId("start-local")).toBeInTheDocument());
  });

  it("shows loading on automatic restart, idle unload and on-demand start states", async () => {
    const { api } = await setupLocal();
    mutateState(api, (state) => {
      state.engine.localState = "restarting";
    });
    const restart = byId<HTMLButtonElement>("restart-local");
    expect(restart).toBeDisabled();
    expect(restart).toHaveAttribute("data-loading", "true");
    expect(restart).toHaveTextContent(zh("settings.status.restarting"));
    expect(restart.querySelector(".st-btn-spinner")).toBeInTheDocument();
    expect(byId("local-state-badge")).toHaveTextContent(zh("settings.status.restarting"));
    expect(screen.getByTestId("local-state-hint")).toHaveTextContent(zh("settings.hint.engineRestarting"));
    expect(document.getElementById("start-local")).not.toBeInTheDocument();
    expect(document.getElementById("stop-local")).not.toBeInTheDocument();

    mutateState(api, (state) => {
      state.engine.localState = "stopping";
    });
    const stop = byId<HTMLButtonElement>("stop-local");
    expect(stop).toBeDisabled();
    expect(stop).toHaveAttribute("data-loading", "true");
    expect(stop).toHaveTextContent(zh("settings.local.stopping"));
    expect(stop.querySelector(".st-btn-spinner")).toBeInTheDocument();
    expect(byId("local-state-badge")).toHaveTextContent(zh("settings.local.stopping"));
    expect(screen.getByTestId("local-state-hint")).toHaveTextContent(zh("settings.hint.engineStopping"));
    expect(document.getElementById("restart-local")).not.toBeInTheDocument();

    mutateState(api, (state) => {
      state.engine.localState = "starting";
    });
    const start = byId<HTMLButtonElement>("start-local");
    expect(start).toBeDisabled();
    expect(start).toHaveAttribute("data-loading", "true");
    expect(start).toHaveTextContent(zh("settings.status.starting"));
    expect(start.querySelector(".st-btn-spinner")).toBeInTheDocument();
    expect(byId("local-state-badge")).toHaveTextContent(zh("settings.status.starting"));
    expect(screen.getByTestId("local-state-hint")).toHaveTextContent(zh("settings.hint.modelLoading"));

    mutateState(api, (state) => {
      state.engine.localState = "stopped";
    });
    expect(start).not.toHaveAttribute("data-loading");
    expect(byId("local-state-badge")).toHaveTextContent(zh("settings.engine.notStarted"));
  });
});
