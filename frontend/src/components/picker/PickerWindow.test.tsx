import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  PickerApi,
  PickerDataPayload,
  PickerFollowupHistoryEntry,
  PickerImagePayload,
  PickerResult,
  PickerStreamEvent,
  PickerSurface,
} from "@/lib/picker/model";

import { PickerWindow } from "@/windows/PickerWindow";

interface RecordedCall {
  name: string;
  args: unknown[];
}

function createApi(surface: PickerSurface = "panel") {
  const data = new Set<(payload: PickerDataPayload) => void>();
  const hidden = new Set<() => void>();
  const runSkill = new Set<(payload: { skill?: unknown } | null) => void>();
  const image = new Set<(payload: PickerImagePayload) => void>();
  const translate = new Set<(event: PickerStreamEvent) => void>();
  const calls: RecordedCall[] = [];
  const log = <T extends unknown[]>(name: string, impl: (...args: T) => Promise<PickerResult> | PickerResult) =>
    vi.fn((...args: T): Promise<PickerResult> => {
      calls.push({ name, args: args as unknown[] });
      return Promise.resolve(impl(...args));
    });

  const api: PickerApi = {
    surface,
    ready: log("ready", async () => ({ ok: true })),
    onData: (callback) => {
      data.add(callback);
      return () => data.delete(callback);
    },
    onHidden: (callback) => {
      hidden.add(callback);
      return () => hidden.delete(callback);
    },
    onRunSkill: (callback) => {
      runSkill.add(callback);
      return () => runSkill.delete(callback);
    },
    onImage: (callback) => {
      image.add(callback);
      return () => image.delete(callback);
    },
    onTranslateEvent: (callback) => {
      translate.add(callback);
      return () => translate.delete(callback);
    },
    close: log("close", async () => ({ ok: true })),
    pin: log("pin", async (pinned: boolean) => ({ ok: true, pinned })),
    panelState: log("panelState", async () => ({ ok: true })),
    activate: log("activate", async () => ({ ok: true })),
    resize: log("resize", async (width: number, height: number) => ({ ok: true, width, height })),
    runToolbarSkill: log("runToolbarSkill", async () => ({ ok: true })),
    copy: log("copy", async () => ({ ok: true })),
    sendToChat: log("sendToChat", async () => ({ ok: true })),
    openSettings: log("openSettings", async () => ({ ok: true })),
    translate: log("translate", async () => ({ ok: true })),
    abortTranslate: log("abortTranslate", async () => ({ ok: true })),
    assist: log("assist", async () => ({ ok: true })),
    customSkill: log("customSkill", async () => ({ ok: true })),
    polish: log("polish", async () => ({ ok: true })),
    followup: log("followup", async () => ({ ok: true })),
    captureRetry: log("captureRetry", async () => ({ ok: true })),
    captureFollowup: log("captureFollowup", async () => ({ ok: true })),
    openExternal: log("openExternal", async () => ({ ok: true })),
    cancelFollowups: log("cancelFollowups", async (requestId: string) => ({ ok: true, requestId })),
    generateFollowups: log(
      "generateFollowups",
      async (
        requestId: string,
        _skill: string,
        _source: string,
        _initialAnswer: string,
        _history: PickerFollowupHistoryEntry[]
      ) => ({ ok: true, requestId, suggestions: [] })
    ),
    dragPanel: log("dragPanel", async () => ({ ok: true })),
    disableInApp: log("disableInApp", async () => ({ ok: true })),
    disableTool: log("disableTool", async () => ({ ok: true })),
    startCapture: log("startCapture", async () => ({ ok: true })),
    updateSettings: log("updateSettings", async () => ({ ok: true })),
  };

  const callsOf = (name: string) => calls.filter((call) => call.name === name);
  return {
    api,
    calls,
    callsOf,
    emitData: (payload: PickerDataPayload) => {
      act(() => {
        for (const listener of Array.from(data)) listener(payload);
      });
    },
    emitHidden: () => {
      act(() => {
        for (const listener of Array.from(hidden)) listener();
      });
    },
    emitRunSkill: (payload: { skill?: unknown } | null) => {
      act(() => {
        for (const listener of Array.from(runSkill)) listener(payload);
      });
    },
    emitImage: (payload: PickerImagePayload) => {
      act(() => {
        for (const listener of Array.from(image)) listener(payload);
      });
    },
    emitTranslate: (event: PickerStreamEvent) => {
      act(() => {
        for (const listener of Array.from(translate)) listener(event);
      });
    },
  };
}

function data(text: string, config: Record<string, unknown> = {}, programName = "notepad.exe"): PickerDataPayload {
  return {
    text,
    programName,
    config: {
      skills: ["translate", "summarize", "explain", "polish", "read", "copy", "search"],
      customSkills: [],
      compact: false,
      defaultTargetLang: "auto",
      searchEngine: "google",
      suggestionsAvailable: false,
      panelMode: "auto",
      locale: "zh",
      ...config,
    },
  };
}

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 440 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 56 });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.lang = "zh-CN";
});

describe("PickerWindow (React R2)", () => {
  it("renders the legacy smoke hooks, localizes the ribbon and exposes custom skills", () => {
    const h = createApi("panel");
    const { container } = render(<PickerWindow api={h.api} initialLocale="zh" />);
    expect(h.api.ready).toHaveBeenCalledTimes(1);
    expect(document.documentElement.lang).toBe("zh-CN");

    // Legacy p0-smoke DOM contract: #picker, #toolbar > button.tool-btn, button.more-btn, #panel[hidden], #toast[hidden]
    const picker = container.querySelector("#picker");
    const toolbar = container.querySelector("#toolbar");
    const panel = container.querySelector("#panel");
    const toast = container.querySelector("#toast");
    expect(picker).toBeTruthy();
    expect(toolbar).toBeTruthy();
    expect(toolbar!.querySelectorAll("button.tool-btn").length).toBeGreaterThanOrEqual(1);
    expect(toolbar!.querySelector("button.more-btn")).toBeTruthy();
    expect(toolbar!.querySelector('[data-skill="translate"]')!.textContent).toContain("翻译");
    expect(panel).toBeTruthy();
    expect(panel!.hasAttribute("hidden")).toBe(true);
    expect(toast).toBeTruthy();
    expect(toast!.hasAttribute("hidden")).toBe(true);
    expect(h.api.resize).toHaveBeenCalled();

    h.emitData(
      data("Hello", {
        locale: "en",
        compact: true,
        skills: ["translate", "custom-keywords", "screenshot", "read"],
        customSkills: [{ id: "custom-keywords", label: "Keywords", icon: "key", kind: "text" }],
      })
    );
    expect(document.documentElement.lang).toBe("en");
    const enToolbar = container.querySelector("#toolbar")!;
    expect(enToolbar.getAttribute("data-compact")).toBe("true");
    const custom = enToolbar.querySelector('[data-skill="custom-keywords"]')!;
    expect(custom.textContent).toContain("Keywords");
    expect(custom.getAttribute("aria-label")).toBe("Keywords");
    expect(enToolbar.querySelector('[data-skill="translate"]')!.textContent).toContain("Translate");
    expect(enToolbar.querySelector('[data-skill="screenshot"]')!.getAttribute("data-kind")).toBe("image");

    // Locale change back to zh re-renders labels without losing toolbar order.
    h.emitData(data("你好", { locale: "zh", skills: ["summarize", "translate"] }));
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(container.querySelector('[data-skill="summarize"]')!.textContent).toContain("总结");
    expect(container.querySelector('[data-skill="translate"]')!.textContent).toContain("翻译");
  });

  it("runs a translation through the ribbon, streams Markdown safely, then supports stop/retry/copy", async () => {
    const h = createApi();
    render(<PickerWindow api={h.api} initialLocale="zh" />);
    h.emitData(data("这是一段中文原文"));
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="translate"]')!);

    const requestId = h.callsOf("translate")[0].args[0] as string;
    expect(h.callsOf("translate")[0].args).toEqual([requestId, "这是一段中文原文", "en"]);
    const panel = screen.getByTestId("picker-panel");
    expect(panel.hasAttribute("hidden")).toBe(false);
    expect(screen.getByTestId("picker-toolbar").hasAttribute("hidden")).toBe(true);
    expect(screen.getByTestId("picker-panel-title").textContent).toBe("翻译");
    expect(screen.getByTestId("picker-source").textContent).toContain("原文");
    expect(screen.getByTestId("picker-source").textContent).toContain("这是一段中文原文");
    expect(screen.getByTestId("picker-loading").textContent).toContain("正在翻译…");
    const langControl = screen.getByTestId("picker-lang-control");
    expect(langControl.hasAttribute("hidden")).toBe(false);
    expect((screen.getByTestId("picker-source-lang") as HTMLSelectElement).value).toBe("auto");
    expect((screen.getByTestId("picker-target-lang") as HTMLSelectElement).value).toBe("en");
    expect((screen.getByTestId("picker-stop") as HTMLButtonElement).disabled).toBe(false);
    // The retry callback is registered as soon as a panel-opening tool starts
    // (legacy setPanelRetry before the request), so it is available while streaming.
    expect(screen.getByTestId("picker-retry").hasAttribute("hidden")).toBe(false);
    expect(h.callsOf("panelState").at(-1)?.args).toEqual([true]);

    // Chunks render Markdown; raw HTML is escaped and links stay external.
    h.emitTranslate({ requestId, type: "chunk", text: "## Heading\n\nHello **world** <img src=x onerror=alert(1)> [link](https://example.com/a)" });
    await waitFor(() => expect(screen.getByTestId("picker-result").textContent).toContain("Heading"));
    const result = screen.getByTestId("picker-result");
    expect(result.querySelector("h2")?.textContent).toBe("Heading");
    expect(result.querySelector("strong")?.textContent).toBe("world");
    expect(result.querySelector("img")).toBeNull();
    expect(result.textContent).toContain("<img src=x onerror=alert(1)>");
    const link = result.querySelector("a[data-external]") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("https://example.com/a");
    fireEvent.click(link);
    expect(h.callsOf("openExternal").at(-1)?.args).toEqual(["https://example.com/a"]);
    expect(screen.queryByTestId("picker-loading")).toBeNull();
    expect((screen.getByTestId("picker-stop") as HTMLButtonElement).disabled).toBe(false);

    // Stop mid-stream: partial output frozen, late chunks ignored.
    fireEvent.click(screen.getByTestId("picker-stop"));
    expect(h.callsOf("abortTranslate").at(-1)?.args).toEqual([requestId]);
    expect(screen.getByTestId("picker-stop-note").textContent).toBe("已停止生成");
    expect((screen.getByTestId("picker-stop") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("picker-retry") as HTMLButtonElement).hidden).toBe(false);
    expect((screen.getByTestId("picker-copy") as HTMLButtonElement).disabled).toBe(false);
    h.emitTranslate({ requestId, type: "chunk", text: " LATE" });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.getByTestId("picker-result").textContent).not.toContain("LATE");

    // Retry runs a fresh request with the current target language; done finalizes output.
    fireEvent.click(screen.getByTestId("picker-retry"));
    const retryId = h.callsOf("translate")[1].args[0] as string;
    expect(h.callsOf("translate")[1].args).toEqual([retryId, "这是一段中文原文", "en"]);
    h.emitTranslate({ requestId: retryId, type: "chunk", text: "Complete answer" });
    await waitFor(() => expect(screen.getByTestId("picker-result").textContent).toContain("Complete answer"));
    h.emitTranslate({ requestId: retryId, type: "done" });
    expect((screen.getByTestId("picker-stop") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("picker-speak") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("picker-copy"));
    await waitFor(() => expect(h.callsOf("copy").at(-1)?.args).toEqual(["Complete answer"]));
    expect((await screen.findByTestId("picker-toast")).textContent).toBe("已复制结果");
    fireEvent.click(screen.getByTestId("picker-chat"));
    await waitFor(() => expect(h.callsOf("sendToChat")).toHaveLength(1));
    const chatContext = h.callsOf("sendToChat")[0].args[0] as string;
    expect(chatContext).toContain("用户选中的原文：\n这是一段中文原文");
    expect(chatContext).toContain("AI 的当前回答：\nComplete answer");
  });

  it("changes target language from the header selector and shows the error panel with retry", async () => {
    const h = createApi();
    render(<PickerWindow api={h.api} initialLocale="zh" />);
    h.emitData(data("这是一段中文原文"));
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="polish"]')!);
    const polishId = h.callsOf("polish")[0].args[0] as string;
    expect(h.callsOf("polish")[0].args).toEqual([polishId, "这是一段中文原文"]);
    expect(screen.getByTestId("picker-panel-title").textContent).toBe("润色");
    expect(screen.getByTestId("picker-lang-control").hasAttribute("hidden")).toBe(true);
    h.emitTranslate({ requestId: polishId, type: "error", message: "API Key 无效" });
    const errorPanel = screen.getByTestId("picker-error");
    expect(errorPanel.textContent).toContain("润色失败");
    expect(errorPanel.textContent).toContain("API Key 无效");
    expect(errorPanel.textContent).toContain("打开设置 → 模型服务，检查在线 API 的服务地址、API Key 与模型名。");
    expect((screen.getByTestId("picker-stop") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("picker-copy") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("picker-error-settings"));
    expect(h.api.openSettings).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("picker-error-retry"));
    expect(h.callsOf("polish")).toHaveLength(2);

    // A translation panel exposes the language selector; changing it starts a new request.
    h.emitData(data("这是一段中文原文"));
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="translate"]')!);
    const secondId = h.callsOf("translate").at(-1)!.args[0] as string;
    expect(h.callsOf("translate").at(-1)?.args).toEqual([secondId, "这是一段中文原文", "en"]);
    fireEvent.change(screen.getByTestId("picker-target-lang"), { target: { value: "ja" } });
    const thirdId = h.callsOf("translate").at(-1)!.args[0] as string;
    expect(h.callsOf("translate").at(-1)?.args).toEqual([thirdId, "这是一段中文原文", "ja"]);
    expect((screen.getByTestId("picker-target-lang") as HTMLSelectElement).value).toBe("ja");
  });

  it("pins, closes and follows the Escape hierarchy (menu -> panel -> close)", async () => {
    const h = createApi();
    render(<PickerWindow api={h.api} initialLocale="zh" />);
    h.emitData(data("Hello"));
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="explain"]')!);
    const pin = screen.getByTestId("picker-pin");
    expect(pin.getAttribute("aria-pressed")).toBe("false");
    expect(pin.getAttribute("aria-label")).toBe("固定到桌面");
    fireEvent.click(pin);
    await waitFor(() => expect(pin.getAttribute("aria-pressed")).toBe("true"));
    expect(h.callsOf("pin")[0].args).toEqual([true, true]);
    expect(pin.getAttribute("aria-label")).toBe("取消固定");
    expect(screen.getByTestId("picker-toast").textContent).toBe("面板已固定到桌面");

    // Panel overflow menu opens as an overlay; Esc closes it first, then the panel.
    fireEvent.click(screen.getByTestId("picker-panel-menu-toggle"));
    expect(screen.getByTestId("picker-panel-menu")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("picker-panel-menu")).toBeNull();
    expect(screen.getByTestId("picker-panel").hasAttribute("hidden")).toBe(false);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("picker-panel").hasAttribute("hidden")).toBe(true);
    expect(h.api.close).toHaveBeenCalledTimes(1);
    expect(h.api.pin).toHaveBeenLastCalledWith(false, false);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(h.api.close).toHaveBeenCalledTimes(2);

    // Hidden event resets an open panel.
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="translate"]')!);
    expect(screen.getByTestId("picker-panel").hasAttribute("hidden")).toBe(false);
    h.emitHidden();
    expect(screen.getByTestId("picker-panel").hasAttribute("hidden")).toBe(true);
  });

  it("opens the overflow menu with remaining skills and configuration actions", async () => {
    const h = createApi();
    render(<PickerWindow api={h.api} initialLocale="zh" />);
    // Measure stubs in jsdom return 0 widths, so force deterministic overflow via a fake rect.
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      const el = this as HTMLElement;
      if (el.hasAttribute("data-measure-skill") || el.getAttribute("data-measure-divider") || el.getAttribute("data-measure-more")) {
        return { width: 100, height: 30, top: 0, left: 0, right: 100, bottom: 30, x: 0, y: 0, toJSON() {} } as DOMRect;
      }
      return original.call(this);
    };
    try {
      h.emitData(data("Hello", {}, "Notepad"));
      const more = screen.getByTestId("picker-more");
      fireEvent.click(more);
      const menu = await screen.findByTestId("picker-menu");
      const skillItems = menu.querySelectorAll("[data-skill]");
      expect(skillItems.length).toBeGreaterThanOrEqual(1);
      expect(skillItems.length).toBeLessThan(7);
      const firstOverflow = skillItems[0].getAttribute("data-skill")!;
      expect(menu.querySelector('[data-testid="picker-menu-disable-in-app"]')!.textContent).toContain("在此应用中禁用");
      expect(menu.querySelector('[data-testid="picker-menu-disable-in-app"]')!.textContent).toContain("Notepad");
      expect(menu.querySelector('[data-testid="picker-menu-open-settings"]')!.textContent).toContain("划词设置…");
      expect(menu.querySelector('[data-testid="picker-menu-disable-tool"]')!.textContent).toContain("禁用划词工具");
      expect(more.getAttribute("aria-expanded")).toBe("true");

      // Choosing an overflow skill closes the menu and runs that skill locally.
      fireEvent.click(menu.querySelector(`[data-skill="${firstOverflow}"]`)!);
      expect(screen.queryByTestId("picker-menu")).toBeNull();
      expect(
        h.callsOf("translate").length + h.callsOf("assist").length + h.callsOf("polish").length + h.callsOf("customSkill").length
      ).toBeGreaterThanOrEqual(1);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
    }

    // Without a recognized program, "disable in this app" is disabled.
    h.emitHidden();
    h.emitData(data("Hello", {}, ""));
    fireEvent.click(screen.getByTestId("picker-more"));
    const menu2 = await screen.findByTestId("picker-menu");
    const disable = menu2.querySelector('[data-testid="picker-menu-disable-in-app"]') as HTMLButtonElement;
    expect(disable.disabled).toBe(true);
    expect(disable.textContent).toContain("未识别当前应用");
    fireEvent.click(menu2.querySelector('[data-testid="picker-menu-disable-tool"]')!);
    await waitFor(() => expect(h.api.disableTool).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("picker-toast").textContent).toBe("已禁用划词工具，可在设置中重新启用");
  });

  it("delegates panel-opening skills to the main picker on the toolbar surface", () => {
    const h = createApi("toolbar");
    render(<PickerWindow api={h.api} initialLocale="zh" />);
    expect(document.documentElement.dataset.window).toBeUndefined();
    h.emitData(data("Hello"));
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="translate"]')!);
    expect(h.callsOf("runToolbarSkill")[0].args).toEqual(["translate"]);
    expect(screen.getByTestId("picker-panel").hasAttribute("hidden")).toBe(true);
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="copy"]')!);
    expect(h.callsOf("copy")[0].args).toEqual(["Hello"]);
  });

  it("renders screenshot image panels, target placeholder/target event, OCR plain text and image follow-up", async () => {
    const h = createApi();
    render(<PickerWindow api={h.api} initialLocale="zh" />);
    h.emitData(data("", { suggestionsAvailable: true }));
    h.emitImage({
      requestId: "capture-1",
      action: "translate",
      label: "翻译",
      targetLang: "auto",
      clipboard: true,
      hint: "截图已复制到剪贴板",
    });
    expect(screen.getByTestId("picker-panel-title").textContent).toBe("翻译");
    expect(screen.getByTestId("picker-image-note").textContent).toBe("截图已复制到剪贴板");
    let select = screen.getByTestId("picker-target-lang") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(within(select).getByText("识别中…")).toBeTruthy();
    expect(screen.getByTestId("picker-lang-control").hasAttribute("hidden")).toBe(false);

    h.emitTranslate({ requestId: "capture-1", type: "target", targetLang: "ja" });
    select = screen.getByTestId("picker-target-lang") as HTMLSelectElement;
    expect(select.value).toBe("ja");
    expect(within(select).queryByText("识别中…")).toBeNull();
    h.emitTranslate({ requestId: "capture-1", type: "chunk", text: "こんにちは" });
    await waitFor(() => expect(screen.getByTestId("picker-result").textContent).toContain("こんにちは"));
    h.emitTranslate({ requestId: "capture-1", type: "done" });

    // Switching language re-runs the stored screenshot through capture_retry.
    select = screen.getByTestId("picker-target-lang") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "fr" } });
    // Any in-flight suggestion generation is cancelled first (cancellation barrier).
    await waitFor(() =>
      expect(h.callsOf("captureRetry")[0]?.args).toEqual([expect.stringMatching(/^capture-/), "fr"])
    );

    // OCR is rendered literally (no Markdown interpretation).
    h.emitImage({ requestId: "capture-2", action: "ocr", clipboard: true });
    expect(screen.getByTestId("picker-panel-title").textContent).toBe("提取文字");
    expect(screen.getByTestId("picker-lang-control").hasAttribute("hidden")).toBe(true);
    h.emitTranslate({ requestId: "capture-2", type: "chunk", text: "**literal**\n<b>tag</b>" });
    await waitFor(() => expect(screen.getByTestId("picker-result").textContent).toContain("**literal**"));
    const result = screen.getByTestId("picker-result");
    expect(result.querySelector("strong")).toBeNull();
    expect(result.querySelector("b")).toBeNull();
    expect(result.textContent).toBe("**literal**\n<b>tag</b>");
  });

  it("keeps picker source and target languages manually switchable", async () => {
    const h = createApi();
    render(<PickerWindow api={h.api} initialLocale="zh" />);
    h.emitData(data("这是一段中文原文", { suggestionsAvailable: false }));
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="translate"]')!);
    expect(h.callsOf("translate")[0].args[2]).toBe("en");
    const source = screen.getByTestId("picker-source-lang") as HTMLSelectElement;
    const target = screen.getByTestId("picker-target-lang") as HTMLSelectElement;
    expect(source.value).toBe("auto");
    expect(source.options).toHaveLength(67);
    expect(target.value).toBe("en");
    expect(target.options).toHaveLength(38);
    expect(Array.from(target.options).some((option) => option.value === "auto")).toBe(false);

    // Manual source (Japanese) with auto target: Japanese ≠ 中文 UI → target 中文.
    fireEvent.change(source, { target: { value: "ja" } });
    await waitFor(() => expect(h.callsOf("translate")).toHaveLength(2));
    expect(h.callsOf("translate")[1].args[2]).toBe("zh");
    await waitFor(() => expect(source.value).toBe("ja"));
    expect(target.value).toBe("zh");

    // Manual target is respected; target list only offers concrete languages.
    fireEvent.change(target, { target: { value: "fr" } });
    await waitFor(() => expect(h.callsOf("translate")).toHaveLength(3));
    expect(h.callsOf("translate")[2].args[2]).toBe("fr");
    await waitFor(() => expect(target.value).toBe("fr"));
  });

  it("shows follow-up input and dynamic suggestion chips after a successful answer, and sends follow-ups", async () => {
    const h = createApi();
    h.api.generateFollowups = vi.fn(async (requestId: string) => {
      h.calls.push({ name: "generateFollowups", args: [requestId] });
      return { ok: true, requestId, suggestions: ["解释第一点", "给个例子", "解释第一点"] };
    });
    render(<PickerWindow api={h.api} initialLocale="zh" />);
    h.emitData(data("原文段落", { suggestionsAvailable: true }));
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="translate"]')!);
    const mainId = h.callsOf("translate")[0].args[0] as string;
    expect(screen.queryByTestId("picker-followup")).toBeNull();
    h.emitTranslate({ requestId: mainId, type: "chunk", text: "初始回答" });
    await waitFor(() => expect(screen.getByTestId("picker-result").textContent).toContain("初始回答"));
    expect(screen.queryByTestId("picker-followup")).toBeNull();
    h.emitTranslate({ requestId: mainId, type: "done" });

    const followup = await screen.findByTestId("picker-followup");
    expect(followup).toBeTruthy();
    const chips = await screen.findAllByTestId("picker-suggestion");
    expect(chips.map((chip) => chip.textContent)).toEqual(["解释第一点", "给个例子"]);
    expect(screen.getByTestId("picker-followup-input").getAttribute("placeholder")).toBe("继续提问…");
    expect((screen.getByTestId("picker-stop") as HTMLButtonElement).disabled).toBe(true);

    // Clicking a chip submits that question through picker_followup.
    fireEvent.click(chips[1]);
    await waitFor(() => expect(h.callsOf("followup")).toHaveLength(1));
    const call = h.callsOf("followup")[0];
    expect(call.args[0]).toMatch(/^translate-/);
    expect(call.args[1]).toBe("原文段落");
    expect(call.args[2]).toBe("初始回答");
    expect(call.args[3]).toBe("给个例子");
    expect(call.args[4]).toEqual([]);
    expect(screen.getByTestId("picker-followup-input")).toHaveProperty("disabled", true);
    expect(screen.getAllByTestId("picker-followup-block")).toHaveLength(1);
    expect(screen.getByTestId("picker-followup-block").textContent).toContain("追问：给个例子");
    expect(screen.getByTestId("picker-followup-loading").textContent).toContain("正在回答…");
    expect((screen.getByTestId("picker-stop") as HTMLButtonElement).disabled).toBe(false);

    const followupId = call.args[0] as string;
    h.emitTranslate({ requestId: followupId, type: "chunk", text: "追问 **答案**" });
    await waitFor(() =>
      expect(screen.getByTestId("picker-followup-answer").textContent).toContain("追问 答案")
    );
    expect(screen.getByTestId("picker-followup-answer").querySelector("strong")?.textContent).toBe("答案");
    h.emitTranslate({ requestId: followupId, type: "done" });
    await waitFor(() => expect(screen.getByTestId("picker-followup-input")).toHaveProperty("disabled", false));
    expect((screen.getByTestId("picker-followup-input") as HTMLInputElement).value).toBe("");

    // Typing a free-form question and pressing Enter sends it with the built history.
    const input = screen.getByTestId("picker-followup-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "  再问   一个  " } });
    expect(input.value).toBe("  再问   一个  ");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(h.callsOf("followup")).toHaveLength(2));
    const second = h.callsOf("followup")[1];
    expect(second.args[2]).toBe("初始回答");
    expect(second.args[3]).toBe("再问 一个");
    expect(second.args[4]).toEqual([{ question: "给个例子", answer: "追问 **答案**" }]);
    expect(h.callsOf("activate").some((call) => call.args[0] === true)).toBe(true);
  });

  it("hides follow-up UI when suggestionsAvailable is not strictly true", async () => {
    const h = createApi();
    render(<PickerWindow api={h.api} initialLocale="zh" />);
    h.emitData(data("Hello", { suggestionsAvailable: "yes" }));
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="translate"]')!);
    const plainId = h.callsOf("translate")[0].args[0] as string;
    h.emitTranslate({ requestId: plainId, type: "chunk", text: "Answer" });
    await waitFor(() => expect(screen.getByTestId("picker-result").textContent).toContain("Answer"));
    h.emitTranslate({ requestId: plainId, type: "done" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId("picker-followup")).toBeNull();
    expect(h.callsOf("generateFollowups")).toHaveLength(0);
  });

  it("shows the resize grip only in scroll mode and resets the panel size on double click", async () => {
    const h = createApi();
    render(<PickerWindow api={h.api} initialLocale="zh" />);
    h.emitData(data("Hello", { panelMode: "auto" }));
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="translate"]')!);
    expect(screen.getByTestId("picker-resize-grip").hasAttribute("hidden")).toBe(true);
    expect(h.callsOf("resize").at(-1)?.args).toEqual([360, 360]);

    h.emitHidden();
    h.emitData(data("Hello", { panelMode: "scroll" }));
    fireEvent.click(screen.getByTestId("picker-toolbar").querySelector('[data-skill="translate"]')!);
    const grip = screen.getByTestId("picker-resize-grip");
    expect(grip.hasAttribute("hidden")).toBe(false);
    expect(h.callsOf("resize").at(-1)?.args).toEqual([520, 360]);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 520 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 360 });
    fireEvent.mouseDown(grip, { button: 0, screenX: 100, screenY: 100 });
    fireEvent.mouseMove(document, { buttons: 1, screenX: 180, screenY: 160 });
    fireEvent.mouseUp(document, { button: 0 });
    await waitFor(() => expect(h.callsOf("resize").at(-1)?.args).toEqual([600, 420]));
    fireEvent.doubleClick(grip);
    await waitFor(() => expect(h.callsOf("resize").at(-1)?.args).toEqual([520, 360]));
  });
});
