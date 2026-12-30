import { afterEach, describe, expect, it, vi } from "vitest";

import { PickerController, type PickerEnv } from "./controller";
import type {
  PickerApi,
  PickerDataPayload,
  PickerImagePayload,
  PickerResult,
  PickerStreamEvent,
  PickerSurface,
} from "./model";

interface RecordedCall {
  name: string;
  args: unknown[];
}

interface PendingFollowup {
  id: string;
  resolve: (value: PickerResult) => void;
  reject: (error: unknown) => void;
}

const flushMicrotasks = async () => {
  for (let i = 0; i < 16; i += 1) await Promise.resolve();
};

function defaultData(overrides: Partial<PickerDataPayload> = {}, configOverrides: Record<string, unknown> = {}) {
  return {
    text: "这是中文",
    programName: "notepad.exe",
    ...overrides,
    config: {
      skills: ["translate", "summarize", "explain", "polish", "read", "copy", "search"],
      customSkills: [],
      compact: false,
      defaultTargetLang: "auto",
      searchEngine: "google",
      suggestionsAvailable: false,
      panelMode: "auto",
      locale: "zh",
      ...configOverrides,
    },
  } as PickerDataPayload;
}

function createHarness(options: { available?: boolean; surface?: PickerSurface; panelMode?: "auto" | "scroll" } = {}) {
  let nowMs = 0;
  let timerSeq = 0;
  let rafSeq = 0;
  let requestSeq = 0;
  let captureSeq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const rafs = new Map<number, () => void>();
  const calls: RecordedCall[] = [];
  const pendingFollowups: PendingFollowup[] = [];
  const dataListeners = new Set<(payload: PickerDataPayload) => void>();
  const hiddenListeners = new Set<() => void>();
  const runSkillListeners = new Set<(payload: { skill?: unknown } | null) => void>();
  const imageListeners = new Set<(payload: PickerImagePayload) => void>();
  const translateListeners = new Set<(event: PickerStreamEvent) => void>();

  const env: PickerEnv = {
    now: () => nowMs,
    setTimeout: (fn, ms) => {
      const id = ++timerSeq;
      timers.set(id, { at: nowMs + ms, fn });
      return id;
    },
    clearTimeout: (id) => {
      if (id !== null) timers.delete(id);
    },
    raf: (fn) => {
      const id = ++rafSeq;
      rafs.set(id, fn);
      return id;
    },
    caf: (id) => {
      rafs.delete(id);
    },
    makeRequestId: () => `request-${++requestSeq}`,
    makeCaptureRequestId: () => `capture-test-${++captureSeq}`,
  };

  const record = <T extends unknown[]>(name: string, impl: (...args: T) => Promise<PickerResult> | PickerResult) =>
    vi.fn((...args: T): Promise<PickerResult> => {
      calls.push({ name, args: args as unknown[] });
      return Promise.resolve(impl(...args));
    });

  const api: PickerApi = {
    surface: options.surface || "panel",
    ready: record("ready", async () => ({ ok: true })),
    onData: (callback) => {
      dataListeners.add(callback);
      return () => dataListeners.delete(callback);
    },
    onHidden: (callback) => {
      hiddenListeners.add(callback);
      return () => hiddenListeners.delete(callback);
    },
    onRunSkill: (callback) => {
      runSkillListeners.add(callback);
      return () => runSkillListeners.delete(callback);
    },
    onImage: (callback) => {
      imageListeners.add(callback);
      return () => imageListeners.delete(callback);
    },
    onTranslateEvent: (callback) => {
      translateListeners.add(callback);
      return () => translateListeners.delete(callback);
    },
    close: record("close", async () => ({ ok: true })),
    pin: record("pin", async (pinned: boolean) => ({ ok: true, pinned })),
    panelState: record("panelState", async () => ({ ok: true })),
    activate: record("activate", async () => ({ ok: true })),
    resize: record("resize", async (width: number, height: number) => ({ ok: true, width, height })),
    runToolbarSkill: record("runToolbarSkill", async () => ({ ok: true })),
    copy: record("copy", async () => ({ ok: true })),
    openSettings: record("openSettings", async () => ({ ok: true })),
    translate: record("translate", async () => ({ ok: true })),
    abortTranslate: record("abortTranslate", async () => ({ ok: true })),
    assist: record("assist", async () => ({ ok: true })),
    customSkill: record("customSkill", async () => ({ ok: true })),
    polish: record("polish", async () => ({ ok: true })),
    followup: record("followup", async () => ({ ok: true })),
    captureRetry: record("captureRetry", async () => ({ ok: true })),
    captureSwitchSkill: record("captureSwitchSkill", async () => ({ ok: true })),
    captureFollowup: record("captureFollowup", async () => ({ ok: true })),
    openExternal: record("openExternal", async () => ({ ok: true })),
    cancelFollowups: record("cancelFollowups", async (requestId: string) => {
      // Resolve the matching pending generation with an empty list so the
      // mock behaves like the real backend after cancellation.
      const pending = pendingFollowups.find((item) => item.id === requestId);
      if (pending) pending.resolve({ ok: false, requestId, suggestions: [] });
      return { ok: true };
    }),
    generateFollowups: vi.fn((requestId: string, ...rest: unknown[]) => {
      calls.push({ name: "generateFollowups", args: [requestId, ...rest] });
      return new Promise<PickerResult>((resolve, reject) => {
        pendingFollowups.push({ id: requestId, resolve, reject });
      });
    }),
    dragPanel: record("dragPanel", async () => ({ ok: true })),
    disableInApp: record("disableInApp", async () => ({ ok: true })),
    disableTool: record("disableTool", async () => ({ ok: true })),
    startCapture: record("startCapture", async () => ({ ok: true })),
    updateSettings: record("updateSettings", async () => ({ ok: true })),
  };

  const storage = window.localStorage;
  storage.clear();
  const controller = new PickerController(api, {
    surface: options.surface || "panel",
    initialLocale: "zh",
    env,
    storage,
  });
  controller.attachSpeech({ speak: vi.fn(), stop: vi.fn() });
  const stop = controller.start();

  function advance(ms: number) {
    nowMs += ms;
    let ran = true;
    while (ran) {
      ran = false;
      for (const [id, timer] of Array.from(timers.entries())) {
        if (timer.at <= nowMs) {
          timers.delete(id);
          timer.fn();
          ran = true;
        }
      }
    }
  }

  function flushFrames() {
    const frames = Array.from(rafs.values());
    rafs.clear();
    for (const frame of frames) frame();
  }

  const callsOf = (name: string) => calls.filter((call) => call.name === name);
  const state = controller.state;

  return {
    api,
    controller,
    state,
    env,
    calls,
    callsOf,
    pendingFollowups,
    timers,
    storage,
    advance,
    /** Advances Date.now-like clock without firing timers (legacy `elapse`). */
    elapse: (ms: number) => {
      nowMs += ms;
    },
    flushFrames,
    stop,
    emitData: (payload: PickerDataPayload) => {
      for (const listener of Array.from(dataListeners)) listener(payload);
    },
    emitHidden: () => {
      for (const listener of Array.from(hiddenListeners)) listener();
    },
    emitRunSkill: (payload: { skill?: unknown } | null) => {
      for (const listener of Array.from(runSkillListeners)) listener(payload);
    },
    emitImage: (payload: PickerImagePayload) => {
      for (const listener of Array.from(imageListeners)) listener(payload);
    },
    emitTranslate: (event: PickerStreamEvent) => {
      for (const listener of Array.from(translateListeners)) listener(event);
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("PickerController: boot, data and locale", () => {
  it("calls ready once, subscribes to bridge events and parses picker-data", () => {
    const h = createHarness();
    expect(h.api.ready).toHaveBeenCalledTimes(1);
    h.emitData(
      defaultData(
        { text: "Hello", programName: "chrome.exe" },
        {
          locale: "en",
          compact: true,
          suggestionsAvailable: true,
          defaultTargetLang: "ja",
          searchEngine: "baidu",
          panelMode: "scroll",
          skills: ["translate", "custom-1", "read"],
          customSkills: [{ id: "custom-1", label: "Keywords", icon: "key", kind: "text" }],
        }
      )
    );
    expect(h.state.locale).toBe("en");
    expect(h.state.text).toBe("Hello");
    expect(h.state.programName).toBe("chrome.exe");
    expect(h.state.compact).toBe(true);
    expect(h.state.suggestionsAvailable).toBe(true);
    expect(h.state.defaultTargetLang).toBe("auto");
    expect(h.state.searchEngine).toBe("baidu");
    expect(h.state.panelMode).toBe("scroll");
    expect(h.state.skills).toEqual(["translate", "custom-1", "read"]);
    expect(h.state.customSkills["custom-1"]).toMatchObject({ label: "Keywords", icon: "key", kind: "text" });
    expect(h.controller.skillMeta("custom-1")).toMatchObject({
      label: "Keywords",
      icon: "key",
      kind: "text",
      builtin: false,
    });
    expect(h.controller.skillMeta("translate")).toMatchObject({
      label: "Translate",
      icon: "languages",
      kind: "text",
      builtin: true,
    });
    expect(h.controller.skillMeta("missing")).toMatchObject({
      id: "missing",
      label: "missing",
      icon: "sparkles",
      kind: "text",
    });
    // A payload without a locale must not reset the active language.
    h.emitData(defaultData({}, { locale: "" }));
    expect(h.state.locale).toBe("en");
    // A new payload resets the panel and clears previous selection state.
    h.emitData(defaultData({ text: "你好" }, { locale: "zh" }));
    expect(h.state.locale).toBe("zh");
    expect(h.state.panelOpen).toBe(false);
    expect(h.api.ready).toHaveBeenCalledTimes(1);
    h.stop();
  });

  it("hides and resets state via picker-hidden and follows the Esc hierarchy", () => {
    const h = createHarness();
    h.emitData(defaultData());
    h.controller.toggleMenu();
    expect(h.state.menuOpen).toBe(true);
    h.controller.handleEscape();
    expect(h.state.menuOpen).toBe(false);
    expect(h.api.close).not.toHaveBeenCalled();

    h.controller.runSkill("translate");
    expect(h.state.panelOpen).toBe(true);
    h.controller.togglePanelMenu();
    expect(h.state.panelMenuOpen).toBe(true);
    h.controller.handleEscape();
    expect(h.state.panelMenuOpen).toBe(false);
    expect(h.state.panelOpen).toBe(true);

    h.emitHidden();
    expect(h.state.panelOpen).toBe(false);
    expect(h.state.translating).toBe(false);
    expect(h.api.abortTranslate).toHaveBeenCalledTimes(1);
    expect(h.api.panelState).toHaveBeenLastCalledWith(false);

    h.controller.handleEscape();
    expect(h.api.close).toHaveBeenCalledTimes(1);
    h.stop();
  });
});

describe("PickerController: panel skill quick switcher", () => {
  it("switches text skills on the same selection and hides non-panel skills", () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "Hello world" }));
    h.controller.runSkill("translate");
    h.flushFrames();
    expect(h.state.panelSkill).toBe("translate");
    expect(h.controller.skillSwitchOptions().map((option) => option.id)).toEqual([
      "translate",
      "summarize",
      "explain",
      "polish",
    ]);
    expect(h.controller.currentPanelSkill()).toBe("translate");

    h.controller.toggleSkillSwitch();
    expect(h.state.skillSwitchOpen).toBe(true);
    h.controller.switchSkill("summarize");
    h.flushFrames();
    expect(h.state.skillSwitchOpen).toBe(false);
    expect(h.state.panelSkill).toBe("summarize");
    expect(h.callsOf("assist")[0].args).toEqual(["request-2", "summarize", "Hello world"]);
    expect(h.state.text).toBe("Hello world");

    // Non-panel skills (read/copy/search/screenshot) are never quick-switch options.
    h.controller.switchSkill("read");
    expect(h.state.panelSkill).toBe("summarize");
    expect(h.callsOf("assist")).toHaveLength(1);

    // Enabled custom text skills keep their own icon and label.
    h.emitData(
      defaultData(
        { text: "Hello world" },
        {
          skills: ["translate", "read", "custom-text"],
          customSkills: [{ id: "custom-text", label: "关键词", icon: "key", kind: "text" }],
        }
      )
    );
    h.controller.runSkill("custom-text");
    h.flushFrames();
    expect(h.controller.skillSwitchOptions().map((option) => [option.id, option.icon])).toEqual([
      ["translate", "languages"],
      ["custom-text", "key"],
    ]);
    expect(h.controller.panelEmblemIcon()).toBe("key");
    h.stop();
  });

  it("switches screenshot image skills on the existing capture and keeps icon-only metadata", () => {
    const h = createHarness();
    h.emitData(
      defaultData(
        {},
        {
          skills: ["translate", "summarize"],
          captureSkills: ["pin", "ocr", "translate", "explain", "custom-image"],
          customSkills: [{ id: "custom-image", label: "读图", icon: "wand", kind: "image" }],
        }
      )
    );
    h.emitImage({
      requestId: "shot-1",
      action: "translate",
      label: "翻译",
      targetLang: "en",
      clipboard: true,
      hint: "图片已复制到剪贴板",
    });
    h.flushFrames();
    expect(h.state.panelSkill).toBe("translate");
    expect(h.controller.skillSwitchOptions().map((option) => [option.id, option.icon, option.kind])).toEqual([
      ["ocr", "scan-text", "image"],
      ["translate", "languages", "image"],
      ["explain", "lightbulb", "image"],
      ["custom-image", "wand", "image"],
    ]);
    expect(h.controller.panelEmblemIcon()).toBe("languages");

    h.controller.toggleSkillSwitch();
    h.controller.switchSkill("explain");
    h.flushFrames();
    expect(h.callsOf("captureSwitchSkill")[0].args).toEqual([
      "capture-test-1",
      "explain",
      "",
      "auto",
    ]);
    expect(h.state.panelSkill).toBe("explain");
    expect(h.state.image).toMatchObject({ action: "explain", skillId: "", targetLang: "auto" });
    expect(h.state.panelTitleKey).toBe("capture.explain");

    h.controller.switchSkill("custom-image");
    h.flushFrames();
    expect(h.callsOf("captureSwitchSkill")[1].args).toEqual([
      "capture-test-2",
      "custom",
      "custom-image",
      "auto",
    ]);
    expect(h.state.panelSkill).toBe("custom-image");
    expect(h.state.image).toMatchObject({ action: "custom", skillId: "custom-image", label: "读图" });
    expect(h.controller.panelEmblemIcon()).toBe("wand");

    // Clicking the already active skill does not spawn another request.
    h.controller.switchSkill("custom-image");
    expect(h.callsOf("captureSwitchSkill")).toHaveLength(2);

    h.controller.switchSkill("ocr");
    h.flushFrames();
    expect(h.callsOf("captureSwitchSkill")[2].args[1]).toBe("ocr");
    expect(h.state.image?.action).toBe("ocr");
    h.stop();
  });
});

describe("PickerController: translation streaming, stop and errors", () => {
  it("streams translation chunks, resolves the auto target and finalizes on done", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "这是一段中文原文" }));
    h.controller.runSkill("translate");
    const call = h.callsOf("translate")[0];
    expect(call.args).toEqual(["request-1", "这是一段中文原文", "en"]);
    expect(h.state.panelOpen).toBe(true);
    expect(h.state.panelTitleKey).toBe("skill.translate");
    expect(h.state.panelLang).toBe("en");
    expect(h.state.panelLangVisible).toBe(true);
    expect(h.state.main).toMatchObject({ kind: "stream", loadingText: "正在翻译…", raw: "" });
    expect(h.controller.isStreaming()).toBe(true);
    expect(h.controller.bodyHasText()).toBe(true);
    expect(h.api.panelState).toHaveBeenCalledWith(true);
    await flushMicrotasks();

    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "This is " });
    expect(h.state.main).toMatchObject({ loadingText: null });
    expect(h.state.main.kind === "stream" && h.state.main.raw).toBe("");
    h.flushFrames();
    expect(h.state.main.kind === "stream" && h.state.main.raw).toBe("This is ");
    expect(h.state.panelSpeakText).toBe("This is");
    expect(h.controller.isStreaming()).toBe(true);

    // Foreign request ids and malformed events are ignored.
    h.emitTranslate({ requestId: "other", type: "chunk", text: "NOPE" });
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "an English sentence." });
    h.flushFrames();
    expect(h.state.main.kind === "stream" && h.state.main.raw).toBe("This is an English sentence.");
    h.emitTranslate({ requestId: "request-1", type: "done" });
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "late" });
    h.flushFrames();
    expect(h.state.translating).toBe(false);
    expect(h.controller.isStreaming()).toBe(false);
    expect(h.state.main).toMatchObject({
      kind: "stream",
      raw: "This is an English sentence.",
      loadingText: null,
    });
    expect(h.state.panelSpeakText).toBe("This is an English sentence.");
    expect(h.state.panelCopyText).toBe("This is an English sentence.");
    expect(h.state.followupVisible).toBe(false);
    expect(h.state.initialAnswer).toBe("This is an English sentence.");
    expect(h.state.panelRetry).toBeTypeOf("function");
    // Retry calls translate again with the current target language.
    h.controller.retryPanel();
    expect(h.callsOf("translate")).toHaveLength(2);
    expect(h.callsOf("translate")[1].args).toEqual(["request-2", "这是一段中文原文", "en"]);
    h.stop();
  });

  it("stop aborts the request, keeps partial output and ignores late events", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "停止测试原文" }));
    h.controller.runSkill("translate");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "部分译文" });
    h.flushFrames();
    h.controller.stopActiveRequest();
    expect(h.api.abortTranslate).toHaveBeenCalledWith("request-1");
    expect(h.controller.isStreaming()).toBe(false);
    expect(h.state.translating).toBe(false);
    expect(h.state.main).toMatchObject({ kind: "stream", raw: "部分译文", loadingText: null });
    expect(h.state.main.kind === "stream" && h.state.main.tail).toEqual([{ kind: "stopped", text: "已停止生成" }]);
    expect(h.state.panelSpeakText).toBe("部分译文");
    expect(h.state.panelCopyText).toBe("部分译文");
    // stopping twice is a no-op
    h.controller.stopActiveRequest();
    expect(h.api.abortTranslate).toHaveBeenCalledTimes(1);
    // late events ignored
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "迟到" });
    h.emitTranslate({ requestId: "request-1", type: "done" });
    h.emitTranslate({ requestId: "request-1", type: "error", message: "boom" });
    h.flushFrames();
    expect(h.state.main.kind === "stream" && h.state.main.raw).toBe("部分译文");
    expect(h.state.main.kind === "stream" && h.state.main.tail).toHaveLength(1);
    h.stop();
  });

  it("shows the localized error panel for an empty answer and retries the same tool", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "Hello" }));
    h.controller.runSkill("summarize");
    expect(h.callsOf("assist")[0].args).toEqual(["request-1", "summarize", "Hello"]);
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-1", type: "done" });
    expect(h.state.main).toMatchObject({
      kind: "error",
      title: "总结失败",
      message: "总结服务没有返回结果（可能正在启动或引擎不可用）。",
      canRetry: true,
    });
    expect(h.state.main.kind === "error" && h.state.main.hint).toBe(
        "打开设置 → 模型服务，下载并启动本地引擎与模型，或切换到在线 API。"
    );
    expect(h.state.panelSpeakText).toBe("");
    expect(h.state.panelRetry).toBeTypeOf("function");
    h.controller.retryPanel();
    expect(h.callsOf("assist")).toHaveLength(2);
    expect(h.callsOf("assist")[1].args).toEqual(["request-2", "summarize", "Hello"]);
    h.stop();
  });

  it("maps backend errors, keeps partial text with an error note and localizes hints", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "Hello" }));
    h.controller.runSkill("polish");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "Partial **answer**" });
    h.flushFrames();
    h.emitTranslate({
      requestId: "request-1",
      type: "error",
      message: "API Key 无效",
      hint: "检查 Key",
    });
    expect(h.state.main).toMatchObject({ kind: "stream", raw: "Partial **answer**" });
    expect(h.state.main.kind === "stream" && h.state.main.tail).toEqual([
      { kind: "error", text: "API Key 无效" },
    ]);
    expect(h.state.panelSpeakText).toBe("Partial answer");
    expect(h.controller.isStreaming()).toBe(false);
    // error panel path uses the custom hint when given, default hint otherwise
    h.controller.runSkill("polish");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-2", type: "error", message: "引擎未安装" });
    expect(h.state.main).toMatchObject({ kind: "error", title: "润色失败", message: "引擎未安装" });
    expect(h.state.main.kind === "error" && h.state.main.hint).toBe(
        "打开设置 → 模型服务，下载并启动本地引擎与模型，或切换到在线 API。"
    );
    // failed request with an empty message falls back to a generic unknown error
    h.controller.runSkill("polish");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-3", type: "error", message: "" });
    expect(h.state.main).toMatchObject({ kind: "error", title: "润色失败", message: "润色失败" });
    h.stop();
  });

  it("stops BOTH the stream and the follow-up history update when repetition is detected", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "Repeat test" }, { suggestionsAvailable: true }));
    h.controller.runSkill("explain");
    await flushMicrotasks();
    const repeated = ("- 模型应聚焦问题，给出简洁且准确的回答。\n").repeat(5);
    for (let i = 0; i < repeated.length; i += 9) {
      h.emitTranslate({ requestId: "request-1", type: "chunk", text: repeated.slice(i, i + 9) });
    }
    h.flushFrames();
    const main = h.state.main;
    expect(main.kind).toBe("stream");
    if (main.kind !== "stream") return;
    expect(main.raw).toBe("- 模型应聚焦问题，给出简洁且准确的回答。");
    expect(main.tail).toEqual([{ kind: "error", text: "检测到重复输出，已停止" }]);
    expect(h.api.abortTranslate).toHaveBeenCalledWith("request-1");
    expect(h.controller.isStreaming()).toBe(false);
    expect(h.state.initialAnswer).toBe("- 模型应聚焦问题，给出简洁且准确的回答。");
    // late events are ignored
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "迟到重复" });
    h.emitTranslate({ requestId: "request-1", type: "done" });
    h.emitTranslate({ requestId: "request-1", type: "error", message: "late" });
    h.flushFrames();
    expect(h.state.main).toBe(main);
    h.stop();
  });
});

describe("PickerController: follow-up and dynamic suggestions", () => {
  it("prefetches suggestions after dispatch, reveals cached chips on done and keeps the first answer", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "Source paragraph." }, { suggestionsAvailable: true }));
    h.controller.runSkill("translate");
    const translateCall = h.callsOf("translate")[0];
    const requestId = translateCall.args[0] as string;
    await flushMicrotasks();
    expect(h.callsOf("generateFollowups")).toHaveLength(0);
    h.advance(49);
    expect(h.callsOf("generateFollowups")).toHaveLength(0);
    h.advance(1);
    expect(h.callsOf("generateFollowups")).toHaveLength(1);
    expect(h.callsOf("generateFollowups")[0].args).toEqual([
      expect.stringMatching(/^suggest-/),
      "translate",
      "Source paragraph.",
      "",
      [],
    ]);
    const pending = h.pendingFollowups[0];
    pending.resolve({ ok: true, requestId: pending.id, suggestions: [" What does X mean? ", "example?", "example?"] });
    await flushMicrotasks();
    expect(h.state.suggestions).toEqual([]);
    expect(h.state.followupVisible).toBe(false);

    h.emitTranslate({ requestId, type: "chunk", text: "翻译答案" });
    h.flushFrames();
    h.emitTranslate({ requestId, type: "done" });
    expect(h.state.suggestions).toEqual(["What does X mean?", "example?"]);
    expect(h.state.followupVisible).toBe(true);
    expect(h.state.initialAnswer).toBe("翻译答案");
    expect(h.state.followupSkill).toBe("translate");
    expect(h.state.followupBusy).toBe(false);
    // No second generation on finish or repeated chunks.
    h.advance(5000);
    expect(h.callsOf("generateFollowups")).toHaveLength(1);
    h.stop();
  });

  it("waits at most 3000ms after done and cancels timed-out generation silently", async () => {
    for (const delay of [2999, 3000, 3001]) {
      const h = createHarness();
      h.emitData(defaultData({ text: "Source." }, { suggestionsAvailable: true }));
      h.controller.runSkill("explain");
      await flushMicrotasks();
      h.advance(50);
      const pending = h.pendingFollowups[0];
      h.emitTranslate({ requestId: "request-1", type: "chunk", text: "Some answer text." });
      h.flushFrames();
      h.advance(500);
      h.emitTranslate({ requestId: "request-1", type: "done" });
      h.elapse(delay);
      pending.resolve({ ok: true, requestId: pending.id, suggestions: ["Late?"] });
      await flushMicrotasks();
      expect(h.state.suggestions.length, `delay=${delay}`).toBe(delay > 3000 ? 0 : 1);
      if (delay > 3000) {
        expect(h.callsOf("cancelFollowups").length).toBeGreaterThanOrEqual(1);
      }
      h.advance(3000);
      expect(h.pendingFollowups).toHaveLength(1);
      h.stop();
    }
  });

  it("ignores malformed, failed, wrong-id and rejected suggestions without hiding follow-up input", async () => {
    for (const mode of ["empty", "failed", "reject", "malformed", "wrong-id"] as const) {
      const h = createHarness();
      h.emitData(defaultData({ text: "Source." }, { suggestionsAvailable: true }));
      h.controller.runSkill("translate");
      await flushMicrotasks();
      h.advance(50);
      const pending = h.pendingFollowups[0];
      if (mode === "reject") pending.reject(new Error("offline"));
      else {
        pending.resolve({
          ok: mode !== "failed",
          requestId: mode === "wrong-id" ? "old" : pending.id,
          suggestions: mode === "malformed" ? [null, {}, " "] : [],
        });
      }
      await flushMicrotasks();
      h.emitTranslate({ requestId: "request-1", type: "chunk", text: "答案" });
      h.flushFrames();
      h.emitTranslate({ requestId: "request-1", type: "done" });
      expect(h.state.suggestions, mode).toEqual([]);
      expect(h.state.followupVisible, mode).toBe(true);
      expect(h.state.followupBusy, mode).toBe(false);
      expect(h.state.initialAnswer, mode).toBe("答案");
      h.stop();
    }
  });

  it("hides all follow-up UI and makes zero suggestion calls when suggestions are unavailable", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "Source." }, { suggestionsAvailable: "true" }));
    h.controller.runSkill("translate");
    await flushMicrotasks();
    h.advance(1000);
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "答案" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-1", type: "done" });
    expect(h.callsOf("generateFollowups")).toHaveLength(0);
    expect(h.state.followupVisible).toBe(false);
    expect(h.state.suggestions).toEqual([]);
    expect(h.state.initialAnswer).toBe("答案");
    h.controller.submitFollowup("不能发送");
    expect(h.callsOf("followup")).toHaveLength(0);
    h.stop();
  });

  it("keeps original answer and ordered completed history across three follow-up rounds", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "原文" }, { suggestionsAvailable: true }));
    h.controller.runSkill("polish");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "初始回答" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-1", type: "done" });
    expect(h.state.followupVisible).toBe(true);

    for (let round = 1; round <= 3; round += 1) {
      h.controller.submitFollowup(`问题${round}`);
      await flushMicrotasks();
      h.advance(50);
      const call = h.callsOf("followup").at(-1);
      expect(call?.args[0]).toBe(`request-${round + 1}`);
      expect(call?.args[1]).toBe("原文");
      expect(call?.args[2]).toBe("初始回答");
      expect(call?.args[3]).toBe(`问题${round}`);
      expect(call?.args[4]).toEqual(
        Array.from({ length: round - 1 }, (_, index) => ({
          question: `问题${index + 1}`,
          answer: `回答${index + 1}`,
        }))
      );
      expect(h.state.followupBusy).toBe(true);
      expect(h.state.followups.at(-1)).toMatchObject({ question: `问题${round}`, loading: true });
      const requestId = `request-${round + 1}`;
      await flushMicrotasks();
      h.emitTranslate({ requestId, type: "chunk", text: `回答${round}` });
      h.flushFrames();
      h.emitTranslate({ requestId, type: "done" });
      h.emitTranslate({ requestId, type: "done" });
      expect(h.state.followupHistory).toHaveLength(round);
      expect(h.state.followups.at(-1)).toMatchObject({ raw: `回答${round}`, loading: false });
      expect(h.state.followupBusy).toBe(false);
      await flushMicrotasks();
    }
    expect(h.state.initialAnswer).toBe("初始回答");
    expect(h.state.followupHistory).toEqual([
      { question: "问题1", answer: "回答1" },
      { question: "问题2", answer: "回答2" },
      { question: "问题3", answer: "回答3" },
    ]);
    // Suggestion prefetch for each follow-up carries snapshot history.
    const lastPrefetch = h.callsOf("generateFollowups").at(-1);
    expect(lastPrefetch?.args[3]).toBe("初始回答");
    expect(lastPrefetch?.args[4]).toEqual([
      { question: "问题1", answer: "回答1" },
      { question: "问题2", answer: "回答2" },
      { question: "问题3", answer: "" },
    ]);
    h.stop();
  });

  it("keeps a failed follow-up inline, appends history only on successful retry and blocks double clicks", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "原文" }, { suggestionsAvailable: true }));
    h.controller.runSkill("translate");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "初始回答" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-1", type: "done" });

    h.controller.submitFollowup("旧问题");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-2", type: "error", message: "offline", hint: "检查网络" });
    expect(h.state.followupHistory).toHaveLength(0);
    const failedBlock = h.state.followups[0];
    expect(failedBlock.failed).toEqual({ message: "offline", hint: "检查网络" });
    expect(failedBlock.retryKind).toBe("failed");
    expect(h.state.followupBusy).toBe(false);

    // A new round starts: retrying the old failed block must be ignored.
    h.controller.submitFollowup("新问题");
    await flushMicrotasks();
    const countBefore = h.callsOf("followup").length;
    h.controller.retryFollowup(failedBlock.id);
    h.controller.retryFollowup(failedBlock.id);
    expect(h.state.followupBusy).toBe(true);
    expect(h.callsOf("followup")).toHaveLength(countBefore);
    expect(h.state.followups[0]).toBe(failedBlock);

    // Complete the new round, then retry the old failed block successfully.
    h.emitTranslate({ requestId: "request-3", type: "chunk", text: "新回答" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-3", type: "done" });
    expect(h.state.followupHistory).toEqual([{ question: "新问题", answer: "新回答" }]);
    h.advance(100);
    h.controller.retryFollowup(failedBlock.id);
    await flushMicrotasks();
    const retryCall = h.callsOf("followup").at(-1);
    expect(retryCall?.args[3]).toBe("旧问题");
    expect(retryCall?.args[2]).toBe("初始回答");
    expect(retryCall?.args[4]).toEqual([{ question: "新问题", answer: "新回答" }]);
    expect(h.state.followups.find((block) => block.id === failedBlock.id)).toBeUndefined();
    expect(h.state.followupHistory).toHaveLength(1);
    h.emitTranslate({ requestId: "request-4", type: "chunk", text: "重试成功" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-4", type: "done" });
    expect(h.state.followupHistory).toEqual([
      { question: "新问题", answer: "新回答" },
      { question: "旧问题", answer: "重试成功" },
    ]);
    expect(h.state.initialAnswer).toBe("初始回答");
    h.stop();
  });

  it("wait for pending suggestion cancellation before dispatching a new primary", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "原文" }, { suggestionsAvailable: true }));
    h.controller.runSkill("translate");
    await flushMicrotasks();
    h.advance(50);
    const pendingSuggestions = h.pendingFollowups[0];
    let releaseCancel: (() => void) | null = null;
    h.api.cancelFollowups = vi.fn((id: string) => {
      h.calls.push({ name: "cancelFollowups", args: [id] });
      return new Promise<PickerResult>((resolve) => {
        releaseCancel = () => {
          pendingSuggestions.resolve({ ok: false, requestId: id, suggestions: [] });
          resolve({ ok: true });
        };
      });
    });
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "回答" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-1", type: "done" });
    h.controller.submitFollowup("下一问");
    await flushMicrotasks();
    expect(h.callsOf("cancelFollowups")).toHaveLength(1);
    expect(h.callsOf("followup")).toHaveLength(0);
    expect(h.state.followups[0]).toMatchObject({ question: "下一问", loading: true });
    expect(h.state.followupBusy).toBe(true);
    releaseCancel!();
    await flushMicrotasks();
    expect(h.callsOf("followup")).toHaveLength(1);
    expect(h.callsOf("cancelFollowups")).toHaveLength(1);
    h.stop();
  });

  it("closing/hiding invalidates pending suggestion responses and resets follow-up state", async () => {
    for (const action of ["closePanel", "resetForHidden", "resetFollowup", "submitFollowup"] as const) {
      const h = createHarness();
      h.emitData(defaultData({ text: "原文" }, { suggestionsAvailable: true }));
      h.controller.runSkill("translate");
      await flushMicrotasks();
      h.advance(50);
      const pending = h.pendingFollowups[0];
      h.controller.submitFollowup("旧问题");
      await flushMicrotasks();
      if (action === "closePanel") h.controller.closePanel();
      else if (action === "resetForHidden") h.controller.handleHidden();
      else if (action === "resetFollowup") h.controller.resetFollowup();
      else h.controller.submitFollowup("新问题");
      pending.resolve({ ok: true, requestId: pending.id, suggestions: ["过期建议"] });
      await flushMicrotasks();
      expect(h.state.suggestions, action).toEqual([]);
      if (action !== "submitFollowup") expect(h.state.initialAnswer, action).toBe("");
      h.stop();
    }
  });

  it("uses the original answer for each round and rejects previous-round suggestions", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "" }, { suggestionsAvailable: true }));
    h.emitImage({ requestId: "capture-1", action: "explain", label: "解释图片", clipboard: true });
    await flushMicrotasks();
    h.advance(50);
    // No source text and no recognised text: no prefetch until there is body context.
    expect(h.callsOf("generateFollowups")).toHaveLength(0);
    h.emitTranslate({ requestId: "capture-1", type: "chunk", text: "图片初始回答" });
    h.flushFrames();
    // Generated once after done: empty source, initial answer is the full raw body.
    h.emitTranslate({ requestId: "capture-1", type: "done" });
    expect(h.callsOf("generateFollowups")[0]?.args[1]).toBe("explain");
    expect(h.callsOf("generateFollowups")[0]?.args[2]).toBe("");
    expect(h.callsOf("generateFollowups")[0]?.args[3]).toBe("图片初始回答");
    await flushMicrotasks();

    h.controller.submitFollowup("图片细节");
    await flushMicrotasks();
    const followupCall = h.callsOf("captureFollowup")[0];
    expect(followupCall.args[0]).toBe("request-1");
    expect(followupCall.args[1]).toBe("图片细节");
    expect(followupCall.args[2]).toBe("图片初始回答");
    expect(followupCall.args[3]).toEqual([]);
    h.advance(50);
    const roundOnePrefetch = h.pendingFollowups.at(-1);
    expect(roundOnePrefetch).toBeTruthy();
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "图片细节回答" });
    h.flushFrames();
    h.advance(10);
    h.emitTranslate({ requestId: "request-1", type: "done" });
    roundOnePrefetch!.resolve({ ok: true, requestId: roundOnePrefetch!.id, suggestions: ["当前轮建议"] });
    await flushMicrotasks();
    // The main-round response (still unresolved or late) cannot overwrite the current round.
    h.pendingFollowups[0].resolve({ ok: true, requestId: h.pendingFollowups[0].id, suggestions: ["旧建议"] });
    await flushMicrotasks();
    expect(h.state.suggestions).toEqual(["当前轮建议"]);
    expect(h.state.initialAnswer).toBe("图片初始回答");
    expect(h.state.followupHistory).toEqual([{ question: "图片细节", answer: "图片细节回答" }]);
    h.stop();
  });

  it("image prefetch prefers recognised text without sending image bytes", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "" }, { suggestionsAvailable: true }));
    h.emitImage({ requestId: "capture-1", action: "ocr", clipboard: true });
    await flushMicrotasks();
    h.state.image!.ocrText = "图片中已识别的有效文字";
    h.controller.beginImageRequest(h.state.image!, "capture-2");
    await flushMicrotasks();
    h.advance(50);
    const call = h.callsOf("generateFollowups").at(-1);
    expect(call?.args[2]).toBe("图片中已识别的有效文字");
    expect(JSON.stringify(call?.args)).not.toContain("dataUrl");
    h.stop();
  });

  it("ignores suggestion responses after a newer session even when the older one resolves last", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "原文" }, { suggestionsAvailable: true }));
    h.controller.runSkill("translate");
    await flushMicrotasks();
    h.advance(50);
    const first = h.pendingFollowups[0];
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "旧回答" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-1", type: "done" });
    // New selection resets the session; old suggestions are cancelled.
    h.controller.handleHidden();
    h.emitData(defaultData({ text: "新原文" }, { suggestionsAvailable: true }));
    h.controller.runSkill("polish");
    await flushMicrotasks();
    h.advance(50);
    const second = h.pendingFollowups.at(-1)!;
    expect(second.id).not.toBe(first.id);
    second.resolve({ ok: true, requestId: second.id, suggestions: ["新建议"] });
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-2", type: "chunk", text: "新回答" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-2", type: "done" });
    expect(h.state.suggestions).toEqual(["新建议"]);
    first.resolve({ ok: true, requestId: first.id, suggestions: ["旧建议"] });
    await flushMicrotasks();
    expect(h.state.suggestions).toEqual(["新建议"]);
    expect(h.state.initialAnswer).toBe("新回答");
    h.stop();
  });
});

describe("PickerController: screenshot result panels", () => {
  it("opens OCR panels as literal text, keeps the clipboard note and stops cleanly", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "上一轮划词文字" }));
    h.emitImage({ requestId: "capture-1", action: "ocr", clipboard: false, hint: "截图在剪贴板" });
    expect(h.state.panelOpen).toBe(true);
    expect(h.state.text).toBe("");
    expect(h.state.panelTitleKey).toBe("capture.ocr");
    expect(h.controller.titleText()).toBe("提取文字");
    expect(h.state.panelLangVisible).toBe(false);
    expect(h.state.main).toMatchObject({
      kind: "stream",
      plain: true,
      loadingText: "正在识别文字…",
      note: { text: "截图在剪贴板", warn: true },
      source: null,
      raw: "",
    });
    // A failed clipboard write without a hint shows no note row at all.
    h.emitImage({ requestId: "capture-0", action: "ocr", clipboard: false, hint: "" });
    expect(h.state.main).toMatchObject({ kind: "stream", note: null });
    h.emitImage({ requestId: "capture-1", action: "ocr", clipboard: false, hint: "截图在剪贴板" });
    expect(h.state.main).toMatchObject({ note: { text: "截图在剪贴板", warn: true } });
    h.emitTranslate({ requestId: "capture-1", type: "chunk", text: "第一行\n第二行" });
    h.flushFrames();
    expect(h.state.main).toMatchObject({ raw: "第一行\n第二行", plain: true });
    expect(h.state.panelSpeakText).toBe("第一行\n第二行");
    h.controller.stopActiveRequest();
    expect(h.api.abortTranslate).toHaveBeenCalledWith("capture-1");
    expect(h.state.main.kind === "stream" && h.state.main.tail).toEqual([{ kind: "stopped", text: "已停止生成" }]);
    // OCR text is never run through the repetition guard.
    h.controller.retryPanel();
    await flushMicrotasks();
    const retryCall = h.callsOf("captureRetry")[0];
    expect(retryCall.args).toEqual(["capture-test-1", ""]);
    expect(h.callsOf("captureRetry").length).toBe(1);
    h.stop();
  });

  it("streams screenshot translation markdown, resolves the target event and re-runs on target switch", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "" }, { defaultTargetLang: "ja" }));
    h.emitImage({
      requestId: "capture-1",
      action: "translate",
      targetLang: "auto",
      clipboard: true,
      hint: "截图已复制到剪贴板",
    });
    expect(h.state.panelTitleKey).toBe("capture.translate");
    expect(h.state.panelLangVisible).toBe(true);
    expect(h.state.pendingImageTarget).toBe(true);
    expect(h.state.panelLang).toBe("");
    expect(h.state.main).toMatchObject({ plain: false, note: { text: "截图已复制到剪贴板", warn: false } });
    h.emitTranslate({ requestId: "capture-1", type: "target", targetLang: "ja" });
    expect(h.state.pendingImageTarget).toBe(false);
    expect(h.state.panelLang).toBe("ja");
    expect(h.state.image?.targetLang).toBe("ja");
    h.emitTranslate({ requestId: "capture-1", type: "chunk", text: "## 見出し\n本文" });
    h.flushFrames();
    h.emitTranslate({ requestId: "capture-1", type: "done" });
    expect(h.state.main).toMatchObject({ kind: "stream", raw: "## 見出し\n本文", plain: false });
    expect(h.state.panelSpeakText).toBe("見出し\n本文");

    // Switching the target language re-runs capture_retry with a new capture id.
    h.controller.onTargetLanguageChange("fr");
    const retry = h.callsOf("captureRetry").at(-1);
    expect(retry?.args).toEqual(["capture-test-1", "fr"]);
    expect(h.state.panelLang).toBe("fr");
    expect(h.state.image?.targetLang).toBe("fr");
    expect(h.callsOf("translate")).toHaveLength(0);
    // "auto" is manually selectable too: it re-runs the screenshot translation
    // with automatic target detection.
    h.controller.onTargetLanguageChange("auto");
    expect(h.callsOf("captureRetry")).toHaveLength(2);
    expect(h.callsOf("captureRetry").at(-1)?.args).toEqual(["capture-test-2", "auto"]);
    expect(["", "auto"]).toContain(h.state.image?.targetLang);
    // Footer retry keeps the current target.
    h.controller.retryPanel();
    expect(h.callsOf("captureRetry").at(-1)?.args).toEqual(["capture-test-3", "auto"]);
    h.stop();
  });

  it("uses image-specific error titles, hints and custom labels", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "" }));
    h.emitImage({
      requestId: "capture-1",
      action: "custom",
      skillId: "custom-img",
      label: "提取表格",
      clipboard: true,
    });
    expect(h.controller.titleText()).toBe("提取表格");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "capture-1", type: "error", message: "视觉模型未安装" });
    expect(h.state.main).toMatchObject({
      kind: "error",
      title: "提取表格失败",
      message: "视觉模型未安装",
      hint: "请检查「设置 → 模型服务」中的在线 API 或本地视觉模型（Qwen2.5-VL 3B）后重试。",
    });
    // Empty custom result -> image custom empty message through done.
    h.emitImage({ requestId: "capture-2", action: "custom", skillId: "custom-img", label: "提取表格" });
    await flushMicrotasks();
    h.emitTranslate({ requestId: "capture-2", type: "done" });
    expect(h.state.main).toMatchObject({
      kind: "error",
      title: "提取表格失败",
      message: "提取表格没有返回结果（可能正在启动或视觉模型不可用）。",
    });
    // Unknown actions normalize to explain.
    h.emitImage({ requestId: "capture-3", action: "mystery" });
    expect(h.state.panelTitleKey).toBe("capture.explain");
    h.stop();
  });
});

describe("PickerController: toolbar, surface split and window commands", () => {
  it("delegates panel-opening skills from the transient toolbar surface to the main picker", async () => {
    const h = createHarness({ surface: "toolbar" });
    h.emitData(defaultData({ text: "Hello" }));
    h.controller.runSkill("translate");
    expect(h.callsOf("runToolbarSkill")[0].args).toEqual(["translate"]);
    expect(h.state.panelOpen).toBe(false);
    h.api.runToolbarSkill = vi.fn(async () => ({ ok: false, error: "没有可执行的内容" }));
    h.controller.runSkill("summarize");
    await flushMicrotasks();
    expect(h.state.toast?.message).toBe("无法打开工具面板：没有可执行的内容");
    // Non-panel skills run locally on the toolbar window.
    await h.controller.copyToClipboard("selected text", h.controller.tKey("picker.toast.copiedSelection"), false);
    expect(h.callsOf("copy")[0].args).toEqual(["selected text"]);
    h.advance(100);
    expect(h.state.toast?.message).toBe("已复制选中文本");
    h.controller.runSkill("read");
    // READ uses speech bridge rather than any panel.
    expect(h.state.panelOpen).toBe(false);
    h.stop();
  });

  it("drag-to-reorder persists picker.skills and reverts when settings update fails", async () => {
    const h = createHarness();
    h.emitData(defaultData());
    h.controller.reorderSkill("translate", "explain", true);
    expect(h.state.skills.slice(0, 4)).toEqual(["summarize", "explain", "translate", "polish"]);
    expect(h.callsOf("updateSettings")[0].args).toEqual([{ picker: { skills: h.state.skills } }]);
    await flushMicrotasks();
    h.api.updateSettings = vi.fn(async () => ({ ok: false, error: "save failed" }));
    const before = h.state.skills.slice();
    h.controller.reorderSkill("translate", "read", false);
    expect(h.state.skills[3]).toBe("translate");
    await flushMicrotasks();
    expect(h.state.skills).toEqual(before);
    h.stop();
  });

  it("batches panel drag deltas per frame, ends on release and handles rejected drags", async () => {
    const h = createHarness();
    h.emitData(defaultData());
    h.controller.runSkill("translate");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "Answer" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-1", type: "done" });
    const down = {
      button: 0,
      target: document.body,
      screenX: 500,
      screenY: 300,
      preventDefault: () => undefined,
    } as unknown as MouseEvent;
    h.controller.beginPanelDrag(down);
    expect(h.state.panelDragging).toBe(true);
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 1, screenX: 510, screenY: 305 }));
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 1, screenX: 545, screenY: 322 }));
    expect(h.callsOf("dragPanel")).toHaveLength(0);
    h.flushFrames();
    expect(h.callsOf("dragPanel")[0].args).toEqual([45, 22]);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    expect(h.state.panelDragging).toBe(false);
    // Buttons never begin a window drag.
    const button = document.createElement("button");
    document.body.appendChild(button);
    h.controller.beginPanelDrag({
      button: 0,
      target: button,
      screenX: 1,
      screenY: 1,
      preventDefault: () => undefined,
    } as unknown as MouseEvent);
    expect(h.state.panelDragging).toBe(false);
    button.remove();
    h.stop();
  });

  it("resizes scroll-mode panels by grip, saves lexora.panelSize and resets on double click", () => {
    const h = createHarness();
    h.emitData(defaultData({}, { panelMode: "scroll" }));
    h.controller.runSkill("translate");
    const resizeCalls = h.callsOf("resize");
    // Opening a scroll-mode panel applies the remembered/default fixed size.
    expect(resizeCalls.at(-1)?.args).toEqual([520, 360]);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 520 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 360 });
    h.controller.beginPanelResize(new MouseEvent("mousedown", { bubbles: true, button: 0, screenX: 100, screenY: 100 }));
    expect(h.state.panelResizing).toBe(true);
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 1, screenX: 180, screenY: 160 }));
    h.flushFrames();
    expect(h.callsOf("resize").at(-1)?.args).toEqual([600, 420]);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    expect(h.state.panelResizing).toBe(false);
    expect(JSON.parse(h.storage.getItem("lexora.panelSize") || "{}")).toEqual({ width: 600, height: 420 });
    // Clamp below the 360x240 floor.
    h.controller.beginPanelResize(new MouseEvent("mousedown", { bubbles: true, button: 0, screenX: 100, screenY: 100 }));
    document.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, buttons: 1, screenX: -600, screenY: -600 }));
    h.flushFrames();
    expect(h.callsOf("resize").at(-1)?.args).toEqual([360, 240]);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    // Double click forgets the manual size and returns to 520x360.
    h.controller.resetPanelSize();
    expect(h.storage.getItem("lexora.panelSize")).toBeNull();
    expect(h.callsOf("resize").at(-1)?.args).toEqual([520, 360]);
    // Next panel opens with defaults.
    h.controller.closePanel();
    h.controller.runSkill("translate");
    expect(h.callsOf("resize").at(-1)?.args).toEqual([520, 360]);
    h.stop();
  });

  it("pins with remember, rolls back on failure, and copies/opens settings/search with the real commands", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "  搜索 词  " }));
    h.controller.runSkill("translate");
    await flushMicrotasks();
    h.controller.togglePanelPinned();
    await flushMicrotasks();
    expect(h.api.pin).toHaveBeenLastCalledWith(true, true);
    expect(h.state.panelPinned).toBe(true);
    expect(h.state.panelPinnedPreference).toBe(true);
    expect(h.state.toast?.message).toBe("面板已固定到桌面");
    // pin failure rolls back and toasts
    h.api.pin = vi.fn(async () => ({ ok: false, pinned: false }));
    h.controller.togglePanelPinned();
    await flushMicrotasks();
    expect(h.state.panelPinned).toBe(true);
    expect(h.state.toast?.message).toBe("无法固定面板，请重试");
    h.controller.closePanel();
    // search uses the configured engine URL and closes the picker
    await flushMicrotasks();
    h.controller.closePanel();
    await flushMicrotasks();
    h.controller.runSkill("search");
    await flushMicrotasks();
    expect(h.callsOf("openExternal")[0].args).toEqual([
      "https://www.google.com/search?q=" + encodeURIComponent("搜索 词"),
    ]);
    expect(h.api.close).toHaveBeenCalled();

    // direct links open directly instead of going through the search engine
    for (const [selected, expected] of [
      ["https://github.com/monk233/lexora", "https://github.com/monk233/lexora"],
      ["example.com/guide", "https://example.com/guide"],
      ["localhost:5173", "http://localhost:5173"],
    ] as const) {
      h.state.text = selected;
      h.controller.runSkill("search");
      await flushMicrotasks();
      expect(h.callsOf("openExternal").at(-1)?.args).toEqual([expected]);
    }
    h.state.text = "搜索 词";
    // copy result and open settings
    h.controller.runSkill("translate");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-2", type: "chunk", text: "## Title\nBody" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-2", type: "done" });
    h.controller.copyResult();
    await flushMicrotasks();
    expect(h.callsOf("copy")[0].args).toEqual(["Title\nBody"]);
    h.controller.openSettings();
    expect(h.api.openSettings).toHaveBeenCalledTimes(1);
    h.stop();
  });

  it("opens menus with overflow skills and configuration items, and disable actions close after toast", async () => {
    const h = createHarness();
    h.emitData(defaultData({ programName: "Notepad" }));
    h.controller.setOverflowSkills(["read", "copy"]);
    h.controller.toggleMenu();
    expect(h.state.menuOpen).toBe(true);
    expect(h.state.overflowSkills).toEqual(["read", "copy"]);
    h.controller.disableInApp();
    await flushMicrotasks();
    expect(h.api.disableInApp).toHaveBeenCalledWith("Notepad");
    h.advance(100);
    expect(h.state.toast?.message).toBe("已在 Notepad 中禁用划词工具");
    expect(h.api.close).not.toHaveBeenCalled();
    h.advance(800);
    expect(h.api.close).toHaveBeenCalledTimes(1);
    h.controller.disableTool();
    await flushMicrotasks();
    h.advance(1000);
    expect(h.state.toast?.message).toBe("已禁用划词工具，可在设置中重新启用");
    expect(h.api.close).toHaveBeenCalledTimes(2);
    h.stop();
  });

  it("handles image capture skills, missing capture support and capture failure toasts", async () => {
    const h = createHarness();
    h.emitData(
      defaultData(
        { text: "Hello" },
        {
          skills: ["translate", "screenshot", "custom-img"],
          customSkills: [{ id: "custom-img", label: "图片自定义", icon: "image", kind: "image" }],
        }
      )
    );
    h.controller.runSkill("screenshot");
    await flushMicrotasks();
    expect(h.callsOf("startCapture")[0].args).toEqual([""]);
    expect(h.api.close).toHaveBeenCalledTimes(1);
    h.controller.runSkill("custom-img");
    await flushMicrotasks();
    expect(h.callsOf("startCapture")[1].args).toEqual(["custom-img"]);
    h.api.startCapture = vi.fn(async () => ({ ok: false, error: "屏幕不可用" }));
    h.controller.runSkill("screenshot");
    await flushMicrotasks();
    expect(h.state.toast?.message).toBe("截图失败：屏幕不可用");
    h.api.startCapture = undefined as unknown as PickerApi["startCapture"];
    h.controller.runSkill("screenshot");
    expect(h.state.toast?.message).toBe("当前版本不支持截图");
    h.stop();
  });
});

describe("PickerController: follow-up stop, retry and repetition history", () => {
  it("stops a follow-up stream, keeps the partial turn and allows another question", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "原文" }, { suggestionsAvailable: true }));
    h.controller.runSkill("translate");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "初始回答" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-1", type: "done" });
    h.controller.submitFollowup("继续问");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-2", type: "chunk", text: "部分回答" });
    h.flushFrames();
    h.controller.stopActiveRequest();
    expect(h.api.abortTranslate).toHaveBeenLastCalledWith("request-2");
    const block = h.state.followups[0];
    expect(block.raw).toBe("部分回答");
    expect(block.loading).toBe(false);
    expect(block.stopped).toBe(true);
    expect(h.state.followupBusy).toBe(false);
    expect(h.state.followupHistory).toEqual([]);
    h.emitTranslate({ requestId: "request-2", type: "chunk", text: "迟到" });
    h.flushFrames();
    expect(h.state.followups[0].raw).toBe("部分回答");
    // Can ask again after stopping; completed turns keep the ordered history.
    h.controller.submitFollowup("再问一次");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-3", type: "chunk", text: "完整回答" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-3", type: "done" });
    expect(h.state.followupHistory).toEqual([{ question: "再问一次", answer: "完整回答" }]);
    expect(h.state.followups).toHaveLength(2);
    h.stop();
  });

  it("stops a repeated follow-up stream, keeps one history entry and lets retry replace it", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "原文" }, { suggestionsAvailable: true }));
    h.controller.runSkill("explain");
    await flushMicrotasks();
    h.emitTranslate({ requestId: "request-1", type: "chunk", text: "初始回答" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-1", type: "done" });
    h.advance(100);
    h.controller.submitFollowup("反复问题");
    await flushMicrotasks();
    const repeated = ("这是一段超过二十四个字符的重复内容，用于验证没有换行时的循环防护。\n").repeat(5);
    for (let i = 0; i < repeated.length; i += 11) {
      h.emitTranslate({ requestId: "request-2", type: "chunk", text: repeated.slice(i, i + 11) });
    }
    h.flushFrames();
    expect(h.api.abortTranslate).toHaveBeenLastCalledWith("request-2");
    const block = h.state.followups[0];
    expect(block.raw).toBe("这是一段超过二十四个字符的重复内容，用于验证没有换行时的循环防护。");
    expect(block.errorNote).toBe("检测到重复输出，已停止");
    expect(block.retryKind).toBe("repetition");
    expect(h.state.followupHistory).toHaveLength(1);
    expect(h.state.followupHistory[0].answer).toBe(block.raw);
    expect(h.state.followupBusy).toBe(false);
    // Retry removes the partial turn from history and replaces the block.
    h.controller.retryFollowup(block.id);
    await flushMicrotasks();
    expect(h.state.followups.find((item) => item.id === block.id)).toBeUndefined();
    h.emitTranslate({ requestId: "request-3", type: "chunk", text: "新的简洁回答" });
    h.flushFrames();
    h.emitTranslate({ requestId: "request-3", type: "done" });
    expect(h.state.followupHistory).toEqual([{ question: "反复问题", answer: "新的简洁回答" }]);
    expect(h.state.initialAnswer).toBe("初始回答");
    h.stop();
  });

  it("cancels pending primary suggestion generation when closing and prevents a waiting replacement from starting", async () => {
    const h = createHarness();
    h.emitData(defaultData({ text: "原文" }, { suggestionsAvailable: true }));
    h.controller.runSkill("translate");
    await flushMicrotasks();
    h.advance(50);
    const firstPending = h.pendingFollowups[0];
    let releaseCancel: (() => void) | null = null;
    h.api.cancelFollowups = vi.fn((id: string) => {
      h.calls.push({ name: "cancelFollowups", args: [id] });
      return new Promise<PickerResult>((resolve) => {
        releaseCancel = () => {
          firstPending.resolve({ ok: false, requestId: id, suggestions: [] });
          resolve({ ok: true });
        };
      });
    });
    h.controller.closePanel();
    expect(h.state.panelOpen).toBe(false);
    // The suggestion request was cancelled (its cancellation is pending) but
    // closing never dispatches a replacement primary.
    expect(h.callsOf("followup")).toHaveLength(0);
    expect(h.callsOf("cancelFollowups")).toHaveLength(1);
    void releaseCancel;
    h.stop();
  });
});
