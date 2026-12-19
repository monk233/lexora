import { describe, expect, it } from "vitest";

import { translate, type Locale } from "@/lib/i18n";

import {
  buildSourceLanguages,
  countChars,
  detectSourceLang,
  EXTRA_SOURCE_LANGS,
  filterHistory,
  formatElapsed,
  formatElapsedText,
  formatHistoryTime,
  historyMeta,
  languageName,
  makeRequestId,
  MAX_CHARS,
  normalizeInput,
  normalizeSourceLang,
  normalizeTargetLang,
  singleLine,
  sourceLanguageLabel,
  type QuickHistoryEntry,
} from "./model";

const tFor = (locale: Locale) => (key: string, params?: Record<string, string | number>) =>
  translate(locale, key, params || {});

describe("quicktranslate model", () => {
  it("builds the same source selector as the legacy contract", () => {
    const zh = buildSourceLanguages(tFor("zh"));
    expect(zh).toHaveLength(67);
    expect(zh[0]).toEqual({ value: "auto", label: "自动识别" });
    expect(new Set(zh.map((item) => item.value)).size).toBe(zh.length);
    expect(EXTRA_SOURCE_LANGS).toHaveLength(28);
    expect(zh.find((item) => item.value === "sv")?.label).toBe("瑞典语");
    const en = buildSourceLanguages(tFor("en"));
    expect(en[0].label).toBe("Auto detect");
    expect(en.find((item) => item.value === "zh")?.label).toBe("Chinese");
  });

  it("normalizes source and target languages defensively", () => {
    const sources = buildSourceLanguages(tFor("zh"));
    expect(normalizeSourceLang("", sources)).toBe("auto");
    expect(normalizeSourceLang("sv", sources)).toBe("sv");
    expect(normalizeSourceLang("not-a-language", sources)).toBe("auto");
    expect(normalizeTargetLang("en")).toBe("en");
    expect(normalizeTargetLang("auto")).toBe("auto");
    expect(normalizeTargetLang("xx")).toBe("auto");
    expect(normalizeTargetLang(null)).toBe("auto");
  });

  it("counts code points and normalizes input like Rust", () => {
    expect(countChars("a😀中")).toBe(3);
    expect(countChars(null)).toBe(0);
    expect(normalizeInput("  hello  ")).toBe("hello");
    const long = "😀".repeat(MAX_CHARS + 5);
    const normalized = normalizeInput(long);
    expect(Array.from(normalized)).toHaveLength(MAX_CHARS);
    expect(normalized).toBe("😀".repeat(MAX_CHARS));
  });

  it("detects scripts in the same precedence as Rust", () => {
    expect(detectSourceLang("こんにちは漢字")).toBe("ja");
    expect(detectSourceLang("你好世界")).toBe("zh");
    expect(detectSourceLang("안녕하세요")).toBe("ko");
    expect(detectSourceLang("Привет")).toBe("ru");
    expect(detectSourceLang("مرحبا")).toBe("ar");
    expect(detectSourceLang("สวัสดี")).toBe("th");
    expect(detectSourceLang("नमस्ते")).toBe("hi");
    expect(detectSourceLang("שלום")).toBe("he");
    expect(detectSourceLang("hello world")).toBe("en");
    expect(detectSourceLang(null)).toBe("en");
  });

  it("filters history case-insensitively and tolerates malformed rows", () => {
    const entries: QuickHistoryEntry[] = [
      { id: "1", source: "Hello World", target: "你好世界" },
      { id: "2", source: "Other", target: "MARKS" },
    ];
    expect(filterHistory([...entries, null, "bad", 3], "").map((e) => e.id)).toEqual(["1", "2"]);
    expect(filterHistory(entries, "  hello ").map((e) => e.id)).toEqual(["1"]);
    expect(filterHistory(entries, "marks").map((e) => e.id)).toEqual(["2"]);
    expect(filterHistory(entries, "missing")).toEqual([]);
    expect(filterHistory("not an array", "x")).toEqual([]);
  });

  it("formats elapsed time with one decimal or a dash", () => {
    expect(formatElapsed(1100, tFor("zh"))).toBe("1.1 秒");
    expect(formatElapsed(1100, tFor("en"))).toBe("1.1s");
    expect(formatElapsed(0, tFor("zh"))).toBe("—");
    expect(formatElapsed(null, tFor("zh"))).toBe("—");
    expect(formatElapsedText(1100, tFor("zh"))).toContain("1.1 秒");
    expect(formatElapsedText(null, tFor("zh"))).toBe("耗时 —");
    expect(formatElapsedText(undefined, tFor("en"))).toBe("Took —");
  });

  it("formats local history time and request ids", () => {
    const stamp = new Date(2026, 10, 2, 10, 15, 0).getTime();
    expect(formatHistoryTime(stamp)).toBe("2026/11/02 10:15");
    expect(formatHistoryTime(0)).toBe("");
    const a = makeRequestId();
    const b = makeRequestId();
    expect(a).toMatch(/^quick-[a-z0-9]+-[a-z0-9]{6}$/);
    expect(a).not.toBe(b);
  });

  it("localizes language names and history metadata", () => {
    const zhT = tFor("zh");
    const sources = buildSourceLanguages(zhT);
    expect(languageName(zhT, "en")).toBe("英语");
    expect(languageName(zhT, "unknown-code")).toBe("unknown-code");
    expect(sourceLanguageLabel(zhT, "auto", sources)).toBe("");
    expect(sourceLanguageLabel(zhT, "sv", sources)).toBe("瑞典语");
    expect(sourceLanguageLabel(zhT, "xx", sources)).toBe("XX");
    const stamp = new Date(2026, 10, 2, 10, 15, 0).getTime();
    const entry: QuickHistoryEntry = {
      id: "h1",
      source: "Hej",
      target: "你好",
      sourceLang: "sv",
      targetLang: "zh",
      createdAt: stamp,
      elapsedMs: 900,
    };
    expect(historyMeta(entry, zhT, sources)).toBe("2026/11/02 10:15 · 瑞典语 → 中文");
    expect(historyMeta({ ...entry, sourceLang: "auto" }, zhT, sources)).toBe(
      "2026/11/02 10:15 · 中文"
    );
    expect(historyMeta({ ...entry, sourceLang: "xx" }, tFor("en"), sources)).toContain("XX → Chinese");
  });

  it("collapses history summaries to one line", () => {
    expect(singleLine("a\n\n b\t c", "（空）")).toBe("a b c");
    expect(singleLine("", "（空）")).toBe("（空）");
    const long = "x".repeat(130);
    expect(singleLine(long, "（空）")).toBe("x".repeat(120) + "…");
  });
});
