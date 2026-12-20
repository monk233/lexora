import { afterEach, describe, expect, it, vi } from "vitest";

import { createSaveQueue } from "./save-queue";
import {
  CAPTURE_FALLBACK,
  QUICK_FALLBACK,
  comboFromEvent,
  comboIssue,
  formatShortcut,
  isModifierKey,
  keyFromEvent,
  resolveShortcut,
  type HotkeyEvent,
} from "./hotkeys";
import {
  PRESETS,
  presetPatch,
  resolvePresetValue,
  validateBaseUrl,
} from "./presets";
import {
  DEFAULT_CAPTURE_SKILLS,
  DEFAULT_TEXT_SKILLS,
  countTextSkills,
  customSkillMap,
  customSkillSyncPatch,
  enabledCaptureSkills,
  enabledSkills,
  generateCustomSkillId,
  mergeCategoryOrder,
  normalizeCustomSkillDraft,
  normalizeIconKey,
  normalizePrompt,
  promptDefaultKey,
  skillCategory,
  validateCustomSkill,
} from "./skills";
import {
  MODEL_CUSTOM,
  MODEL_NONE,
  buildModelOptions,
  cleanModels,
  modelCacheKey,
  modelPatch,
  readModels,
} from "./online";
import {
  downloadKey,
  isActiveDownload,
  isCancellation,
  mergeDownloads,
  pruneOverrides,
} from "./downloads";
import {
  activeDownloadFor,
  catalogProgressText,
  engineProgressText,
  formatBytes,
  formatMs,
  quantLabel,
} from "./format";
import type { CustomSkill, DownloadProgress, SaveStatus, SettingsPatch } from "./types";

function progress(partial: Partial<DownloadProgress>): DownloadProgress {
  return {
    kind: "model",
    id: "demo",
    filename: "demo.gguf",
    received: 0,
    total: 100,
    percent: 0,
    status: "downloading",
    error: "",
    ...partial,
  };
}

function keyEvent(partial: Partial<HotkeyEvent>): HotkeyEvent {
  return {
    key: "",
    code: "",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...partial,
  };
}

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key}:${JSON.stringify(params)}` : key;

afterEach(() => {
  vi.useRealTimers();
});

describe("save queue", () => {
  it("serializes writes and deep-merges patches enqueued while a save is in flight", async () => {
    vi.useFakeTimers();
    const resolvers: Array<(value: { ok: boolean; state?: never }) => void> = [];
    const send = vi.fn(
      (_patch: SettingsPatch) =>
        new Promise<{ ok: boolean }>((resolve) => {
          resolvers.push(resolve);
        })
    );
    const statuses: SaveStatus[] = [];
    const queue = createSaveQueue({
      send: send as never,
      onStatus: (status) => statuses.push(status),
      onSaved: () => undefined,
      onFailure: () => undefined,
    });

    queue.enqueue({ app: { closeToTray: false } });
    queue.enqueue({ picker: { compact: true } });
    queue.enqueue({ picker: { compact: false } });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({ app: { closeToTray: false } });
    expect(statuses.map((s) => s.kind)).toEqual(["saving"]);

    resolvers[0]({ ok: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0]).toEqual({ picker: { compact: false } });

    resolvers[1]({ ok: true });
    const result = await queue.flush();
    expect(result).toEqual({ ok: true });
    expect(statuses.map((s) => s.kind)).toEqual(["saving", "saving", "saved"]);
    await vi.advanceTimersByTimeAsync(2200);
    expect(statuses[statuses.length - 1].kind).toBe("idle");
    queue.dispose();
  });

  it("reports failures, awaits rollback before the next patch, and keeps draining", async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: "disk full" })
      .mockResolvedValueOnce({ ok: true });
    const statuses: SaveStatus[] = [];
    const events: string[] = [];
    const queue = createSaveQueue({
      send,
      onStatus: (status) => statuses.push(status),
      onSaved: () => events.push("saved"),
      onFailure: async (error) => {
        events.push(`rollback:${error}`);
        await Promise.resolve();
        events.push("rollback-done");
      },
    });
    queue.enqueue({ app: { closeToTray: false } });
    const first = await queue.flush();
    expect(first).toEqual({ ok: false, error: "disk full" });
    expect(events).toEqual(["rollback:disk full", "rollback-done"]);
    expect(statuses.map((s) => s.kind)).toEqual(["saving", "error"]);

    /* A later patch is still sent and can succeed. */
    queue.enqueue({ picker: { compact: true } });
    const second = await queue.flush();
    expect(second).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(2);
    expect(statuses.map((s) => s.kind)).toEqual(["saving", "error", "saving", "saved"]);
    queue.dispose();
  });

  it("resolves an empty queue without touching status", async () => {
    const send = vi.fn();
    const onStatus = vi.fn();
    const queue = createSaveQueue({
      send,
      onStatus,
      onSaved: () => undefined,
      onFailure: () => undefined,
    });
    await expect(queue.flush()).resolves.toEqual({ ok: true });
    expect(send).not.toHaveBeenCalled();
    expect(onStatus).not.toHaveBeenCalled();
  });
});

describe("hotkey helpers", () => {
  it("uses canonical modifier order Win → Ctrl → Alt → Shift", () => {
    expect(
      comboFromEvent(
        keyEvent({ key: "k", shiftKey: true, altKey: true, ctrlKey: true, metaKey: true })
      )
    ).toBe("Win+Ctrl+Alt+Shift+K");
    expect(comboFromEvent(keyEvent({ key: " ", altKey: true }))).toBe("Alt+Space");
    expect(comboFromEvent(keyEvent({ key: "ArrowUp", ctrlKey: true }))).toBe("Ctrl+Up");
    expect(comboFromEvent(keyEvent({ key: "PrintScreen", shiftKey: true }))).toBe(
      "Shift+PrintScreen"
    );
    expect(comboFromEvent(keyEvent({ key: "F12", ctrlKey: true }))).toBe("Ctrl+F12");
    expect(comboFromEvent(keyEvent({ key: "1", altKey: false, ctrlKey: false }))).toBe("");
  });

  it("falls back to physical key codes when event.key is empty", () => {
    expect(keyFromEvent(keyEvent({ key: "", code: "KeyQ" }))).toBe("Q");
    expect(keyFromEvent(keyEvent({ key: "", code: "Digit7" }))).toBe("7");
    expect(keyFromEvent(keyEvent({ key: "", code: "F9" }))).toBe("F9");
    expect(keyFromEvent(keyEvent({ key: "MediaPlayPause", code: "" }))).toBe("");
    expect(comboFromEvent(keyEvent({ key: "", code: "KeyQ", ctrlKey: true }))).toBe(
      "Ctrl+Q"
    );
  });

  it("classifies recording issues like the legacy branch order", () => {
    expect(isModifierKey("Control")).toBe(true);
    expect(isModifierKey("Meta")).toBe(true);
    expect(comboIssue(keyEvent({ key: "Shift" }))).toBeNull();
    expect(comboIssue(keyEvent({ key: "a" }))).toBe("modifier-required");
    expect(comboIssue(keyEvent({ key: "MediaPlayPause" }))).toBe("unsupported-key");
    expect(comboIssue(keyEvent({ key: "a", ctrlKey: true }))).toBeNull();
  });

  it("formats shortcut display and resolves empty fallbacks", () => {
    expect(formatShortcut("Ctrl+Alt+P")).toBe("Ctrl + Alt + P");
    expect(formatShortcut("  ")).toBe("");
    expect(resolveShortcut("", CAPTURE_FALLBACK)).toBe("Win+Shift+X");
    expect(resolveShortcut("  Alt+Space ", QUICK_FALLBACK)).toBe("Alt+Space");
  });
});

describe("provider presets and base URL validation", () => {
  it("exposes all eight legacy presets and resolves unknown ids to custom", () => {
    expect(PRESETS.map((p) => p.id)).toEqual([
      "deepseek",
      "openai",
      "gemini",
      "moonshot",
      "zhipu",
      "opencode-go",
      "ollama",
      "lmstudio",
      "custom",
    ]);
    expect(resolvePresetValue("deepseek")).toBe("deepseek");
    expect(resolvePresetValue("nope")).toBe("custom");
    expect(resolvePresetValue("")).toBe("custom");
  });

  it("switching preset fills URLs and clears key, model and models base URL", () => {
    expect(presetPatch("deepseek")).toEqual({
      provider: {
        online: {
          preset: "deepseek",
        baseUrl: "https://api.deepseek.com",
          modelsBaseUrl: "",
          apiKey: "",
          model: "",
        },
      },
    });
    expect(presetPatch("gemini")).toEqual({
      provider: {
        online: {
          preset: "gemini",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
          modelsBaseUrl: "",
          apiKey: "",
          model: "",
        },
      },
    });
    expect(presetPatch("opencode-go")).toEqual({
      provider: {
        online: {
          preset: "opencode-go",
          baseUrl: "https://opencode.ai/inference/go/openai/v1",
          modelsBaseUrl: "https://opencode.ai/inference/go/v1",
          apiKey: "",
          model: "",
        },
      },
    });
    expect(presetPatch("custom")).toEqual({
      provider: {
        online: { preset: "custom", baseUrl: "", modelsBaseUrl: "", apiKey: "", model: "" },
      },
    });
  });

  it("validates http(s) URLs before fetch/test", () => {
    expect(validateBaseUrl("  ")).toEqual({ ok: false, key: "settings.error.baseUrlRequired" });
    expect(validateBaseUrl("ftp://x")).toEqual({
      ok: false,
      key: "settings.error.baseUrlScheme",
    });
    expect(validateBaseUrl(" https://api.example.com/v1 ")).toEqual({
      ok: true,
      url: "https://api.example.com/v1",
    });
    expect(validateBaseUrl("http://127.0.0.1:11434/v1")).toEqual({
      ok: true,
      url: "http://127.0.0.1:11434/v1",
    });
  });
});

describe("skill helpers", () => {
  const custom = (over: Partial<CustomSkill> = {}): CustomSkill => ({
    id: "custom-abc",
    label: "Keywords",
    icon: "sparkles",
    kind: "text",
    prompt: "Extract {text}",
    ...over,
  });

  it("normalizes prompt overrides to the empty sentinel when equal to default", () => {
    expect(normalizePrompt("", "default")).toBe("");
    expect(normalizePrompt("   ", "default")).toBe("");
    expect(normalizePrompt("  default  ", " default ")).toBe("");
    expect(normalizePrompt("  custom {target} ", "default")).toBe("custom {target}");
  });

  it("maps prompt default keys for text and capture slots", () => {
    expect(promptDefaultKey("prompts", "translate")).toBe("translate");
    expect(promptDefaultKey("prompts", "wordLookup")).toBe("wordLookup");
    expect(promptDefaultKey("prompts", "polish")).toBe("polish");
    expect(promptDefaultKey("capturePrompts", "translate")).toBe("captureTranslate");
    expect(promptDefaultKey("capturePrompts", "wordLookup")).toBe("captureWordLookup");
    expect(promptDefaultKey("capturePrompts", "explain")).toBe("captureExplain");
  });

  it("validates custom skill drafts", () => {
    expect(validateCustomSkill(custom({ label: "  ", prompt: "x" }))).toEqual({
      label: "settings.error.skillNameRequired",
    });
    expect(validateCustomSkill(custom({ label: "x".repeat(21), prompt: "x" }))).toEqual({
      label: "settings.error.skillNameTooLong",
    });
    expect(validateCustomSkill(custom({ prompt: "   " }))).toEqual({
      prompt: "settings.error.promptRequiredText",
    });
    expect(validateCustomSkill(custom({ kind: "image", prompt: "   " }))).toEqual({
      prompt: "settings.error.promptRequiredImage",
    });
    expect(validateCustomSkill(custom({ prompt: "x".repeat(4001) }))).toEqual({
      prompt: "settings.error.promptTooLong",
    });
    expect(validateCustomSkill(custom({ label: "x".repeat(20), prompt: "x".repeat(4000) }))).toEqual(
      {}
    );
    expect(
      normalizeCustomSkillDraft(
        custom({ label: "  extract   keywords ", prompt: "  do it  ", kind: "image" })
      )
    ).toEqual({
      id: "custom-abc",
      label: "extract keywords",
      icon: "sparkles",
      kind: "image",
      prompt: "do it",
    });
  });

  it("generates unique Rust-compatible custom ids", () => {
    const id = generateCustomSkillId([], 1700000000000, () => 0);
    expect(id).toMatch(/^custom-[a-z0-9]{1,40}$/);
    const existing = new Set<string>([id]);
    const next = generateCustomSkillId(existing, 1700000000000, () => 0);
    expect(next).not.toBe(id);
    expect(next).toMatch(/^custom-[a-z0-9]{1,40}$/);
  });

  it("normalizes legacy icon aliases while keeping gallery keys pickable", () => {
    expect(normalizeIconKey("wand")).toBe("wand-sparkles");
    expect(normalizeIconKey("chat")).toBe("message-circle");
    expect(normalizeIconKey("pen")).toBe("pen");
    expect(normalizeIconKey("globe")).toBe("globe");
    expect(normalizeIconKey("unknown-key")).toBe("sparkles");
    expect(normalizeIconKey("")).toBe("sparkles");
  });

  it("counts all text rows and enabled image actions", () => {
    expect(countTextSkills([])).toBe(8);
    expect(countTextSkills([custom({ kind: "text" }), custom({ id: "custom-img", kind: "image" })])).toBe(9);
    expect(DEFAULT_TEXT_SKILLS).toEqual(["translate", "summarize", "explain", "read", "copy", "search"]);
    expect(DEFAULT_CAPTURE_SKILLS).toEqual([
      "pin",
      "shape",
      "arrow",
      "pen",
      "text",
      "mosaic",
      "ocr",
      "translate",
      "explain",
      "longshot",
    ]);
  });

  it("filters stored skill ids to known ids and preserves enabled order", () => {
    const customs = [custom({ id: "custom-one" })];
    expect(
      enabledSkills(["custom-one", "unknown", "explain", "translate", "explain"], customs)
    ).toEqual(["custom-one", "explain", "translate"]);
    /* Missing stored array falls back to Rust defaults. */
    expect(enabledSkills(undefined, [])).toEqual(DEFAULT_TEXT_SKILLS);
    expect(enabledCaptureSkills(["PIN", "custom-img", "bogus", "pin", "translate"], [
      custom({ id: "custom-img", kind: "image" }),
    ])).toEqual(["pin", "custom-img", "translate"]);
    /* captureSkills has no fallback: missing/empty means confirm/cancel only. */
    expect(enabledCaptureSkills(undefined, [])).toEqual([]);
  });

  it("merges category drag order without moving the other category's slots", () => {
    const customs = [custom({ id: "custom-img", kind: "image" })];
    const map = customSkillMap(customs);
    const stored = ["translate", "custom-img", "explain", "read", "summarize"];
    expect(skillCategory("custom-img", map)).toBe("image");
    expect(skillCategory("translate", map)).toBe("text");
    expect(
      mergeCategoryOrder(stored, "text", ["summarize", "translate", "explain", "read"], map)
    ).toEqual(["summarize", "custom-img", "translate", "explain", "read"]);
    expect(mergeCategoryOrder(stored, "image", ["custom-img"], map)).toEqual(stored);
  });

  it("builds a custom-skill patch that moves kinds between toolbars without reordering", () => {
    const text = custom({ id: "custom-one", kind: "text" });
    const asImage = { ...text, kind: "image" as const };
    const patch1 = customSkillSyncPatch({
      customSkills: [text],
      skills: ["translate", "custom-one", "explain"],
      captureSkills: ["pin"],
      draft: text,
    });
    expect(patch1).toEqual({
      picker: {
        customSkills: [text],
        skills: ["translate", "custom-one", "explain"],
        captureSkills: ["pin"],
      },
    });
    const patch2 = customSkillSyncPatch({
      customSkills: [asImage],
      skills: ["translate", "custom-one", "explain"],
      captureSkills: ["pin"],
      draft: asImage,
    });
    expect(patch2).toEqual({
      picker: {
        customSkills: [asImage],
        skills: ["translate", "explain"],
        captureSkills: ["pin", "custom-one"],
      },
    });
    const newText = custom({ id: "custom-new", kind: "text" });
    const patch3 = customSkillSyncPatch({
      customSkills: [newText],
      skills: ["translate"],
      captureSkills: ["pin"],
      draft: newText,
    });
    expect(patch3).toEqual({
      picker: {
        customSkills: [newText],
        skills: ["translate", "custom-new"],
        captureSkills: ["pin"],
      },
    });
  });
});

describe("online model helpers", () => {
  const labels = { none: "none", current: (m: string) => `current:${m}`, custom: "custom" };

  it("cleans fetched model lists and parses test_online models", () => {
    expect(cleanModels([" a ", "a", "", 3, null, "b"])).toEqual(["a", "b"]);
    expect(cleanModels("nope")).toEqual([]);
    expect(readModels(["x", 2, "x"])).toEqual(["x", "x"]);
    expect(modelCacheKey("u", "k")).not.toBe(modelCacheKey("u", "k2"));
  });

  it("builds model options exactly like the legacy select", () => {
    expect(
      buildModelOptions({ models: ["m1", "m2"], savedModel: "", customMode: false, labels })
    ).toEqual([
      { value: MODEL_NONE, label: "none" },
      { value: "m1", label: "m1" },
      { value: "m2", label: "m2" },
      { value: MODEL_CUSTOM, label: "custom" },
    ]);
    expect(
      buildModelOptions({ models: ["m1"], savedModel: "saved", customMode: false, labels })
    ).toEqual([
      { value: "m1", label: "m1" },
      { value: "saved", label: "current:saved" },
      { value: MODEL_CUSTOM, label: "custom" },
    ]);
    expect(
      buildModelOptions({ models: ["m1"], savedModel: "saved", customMode: true, labels })
    ).toEqual([
      { value: "m1", label: "m1" },
      { value: MODEL_CUSTOM, label: "custom" },
    ]);
  });

  it("maps select sentinels to persisted model names", () => {
    expect(modelPatch(MODEL_NONE)).toEqual({ provider: { online: { model: "" } } });
    expect(modelPatch("deepseek-chat")).toEqual({
      provider: { online: { model: "deepseek-chat" } },
    });
  });
});

describe("download merging and formatting", () => {
  it("overlays live progress events on the snapshot and appends unknown tasks", () => {
    const base = [progress({ kind: "engine", id: "", percent: 10 }), progress({ id: "a", percent: 20 })];
    const overrides = {
      [downloadKey(progress({ kind: "engine", id: "" }))]: progress({
        kind: "engine",
        id: "",
        percent: 55,
        status: "verifying",
      }),
      [downloadKey(progress({ id: "b" }))]: progress({ id: "b", percent: 5 }),
    };
    const merged = mergeDownloads(base, overrides);
    expect(merged.map((d) => [d.kind, d.id, d.percent])).toEqual([
      ["engine", "", 55],
      ["model", "a", 20],
      ["model", "b", 5],
    ]);
    expect(isActiveDownload(progress({ status: "verifying" }))).toBe(true);
    expect(isActiveDownload(progress({ status: "failed" }))).toBe(false);
  });

  it("prunes overrides whose task vanished from the backend snapshot", () => {
    const a = progress({ id: "a" });
    const b = progress({ id: "b" });
    const overrides = { [downloadKey(a)]: a, [downloadKey(b)]: b };
    expect(Object.keys(pruneOverrides(overrides, [a]))).toEqual([downloadKey(a)]);
    expect(pruneOverrides(overrides, [a, b])).toEqual(overrides);
    expect(isCancellation("用户取消")).toBe(true);
    expect(isCancellation("Canceled by user")).toBe(true);
    expect(isCancellation("network error")).toBe(false);
  });

  it("finds active downloads by engine or model id", () => {
    const downloads = [
      progress({ kind: "engine", id: "", status: "verifying", percent: 100 }),
      progress({ id: "model-a", status: "downloading", percent: 30 }),
      progress({ id: "model-b", status: "failed", percent: 0 }),
    ];
    expect(activeDownloadFor(downloads, "engine")?.kind).toBe("engine");
    expect(activeDownloadFor(downloads, "model-a")?.percent).toBe(30);
    expect(activeDownloadFor(downloads, "model-b")).toBeUndefined();
  });

  it("formats bytes, latency, quantization and progress lines", () => {
    expect(formatBytes(0)).toBe("—");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(1024 * 1024 * 12.5)).toBe("13 MB");
    expect(formatBytes(1024 * 1024 * 9.5)).toBe("9.5 MB");
    expect(formatMs(123.6)).toBe("124 ms");
    expect(formatMs(Number.NaN)).toBe("0 ms");
    expect(quantLabel("Qwen3.5-2B-Q4_K_M.gguf")).toBe("Q4_K_M");
    expect(quantLabel("model-q3_k_m.gguf")).toBe("Q3_K_M");
    expect(quantLabel("plain.gguf")).toBe("");
    expect(
      engineProgressText(progress({ received: 1024, total: 2048, percent: 50 }), t)
    ).toBe("1 KB / 2 KB · 50%");
    expect(engineProgressText(progress({ status: "verifying", percent: 100 }), t)).toBe(
      "settings.status.verifying"
    );
    expect(
      catalogProgressText(
        progress({ filename: "mmproj-F16.gguf", percent: 42.6, status: "downloading" }),
        t
      )
    ).toBe('settings.catalog.mmproj:{"percent":43}');
    expect(catalogProgressText(progress({ percent: 42.6 }), t)).toBe("43%");
    expect(catalogProgressText(progress({ status: "verifying" }), t)).toBe(
      "settings.status.verifying"
    );
  });
});
