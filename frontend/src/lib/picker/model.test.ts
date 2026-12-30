import { describe, expect, it } from "vitest";

import {
  computeToolbarCutoff,
  DEFAULT_SKILL_IDS,
  guardRepetition,
  imageTargetLanguageCode,
  normalizeImageEvent,
  normalizePanelMode,
  normalizeSearchEngine,
  normalizeTargetLang,
  parseCustomSkills,
  parseSkills,
  resolveDirectLink,
  resolveTargetLang,
  validPanelSize,
  type RepetitionTarget,
} from "./model";
import { translate } from "@/lib/i18n";

const paragraph = "模型应聚焦问题，给出简洁且准确的回答。";
const cycle = "这是一段超过二十四个字符的重复内容，用于验证没有换行时的循环防护。";

describe("guardRepetition (legacy picker-repetition oracle)", () => {
  it("keeps repeated source structure and following content for translate/polish", () => {
    for (const kind of ["translate", "polish"] as const) {
      for (const separator of ["\n", "\n\n"]) {
        const source = [
          "1. Repeat this source paragraph.",
          "2. Repeat this source paragraph.",
          "3. Repeat this source paragraph.",
          "Continue normally.",
        ].join(separator);
        const raw = ("- " + paragraph + separator).repeat(3) + "接下来是正常内容。";
        const result = guardRepetition(raw, { kind }, source);
        expect(result.repeated).toBe(false);
        expect(result.text).toBe(raw);
        expect(guardRepetition((paragraph + "\n\n").repeat(3), { kind }, "One source paragraph.").repeated).toBe(true);
        expect(guardRepetition(("- " + paragraph + "\n").repeat(3), { kind }, "carzy").repeated).toBe(true);
        expect(guardRepetition("word\n".repeat(10), { kind }, "word").repeated).toBe(false);
      }
    }
  });

  it("bounds the source allowance and never exempts OCR or screenshot translate", () => {
    const original = ("Repeated source paragraph.\n\n").repeat(3);
    expect(guardRepetition((paragraph + "\n\n").repeat(4), { kind: "translate" }, original).repeated).toBe(true);
    expect(
      guardRepetition((paragraph + "\n\n").repeat(3), { kind: "image", imageAction: "translate" }, original).repeated
    ).toBe(true);
    const ocrRaw = (paragraph + "\n\n").repeat(5);
    expect(guardRepetition(ocrRaw, { kind: "image", imageAction: "ocr" }, "")).toEqual({
      text: ocrRaw,
      repeated: false,
    });
  });

  it("exact Markdown paragraphs and list items stop at three copies, retaining the first", () => {
    for (const text of [
      paragraph + "\n\n",
      paragraph + "\n补充说明说明。\n\n",
      "- " + paragraph + "\n",
      "1. " + paragraph + "\n",
    ]) {
      const result = guardRepetition("前言\n\n" + text.repeat(3));
      expect(result.repeated).toBe(true);
      expect(result.text).toBe("前言\n\n" + text.trimEnd());
    }
    expect(guardRepetition((paragraph + "\n\n").repeat(2)).repeated).toBe(false);
  });

  it("long tail periods require four copies and arbitrary chunks are equivalent", () => {
    expect(guardRepetition(cycle.repeat(3)).repeated).toBe(false);
    expect(guardRepetition(cycle.repeat(4)).text).toBe(cycle);
    expect(guardRepetition(cycle.repeat(180)).text).toBe(cycle);
    expect(guardRepetition((paragraph + "\n\n").repeat(300)).text).toBe(paragraph);
  });

  it("normal terminology, nonconsecutive repetition and recovery do not trigger", () => {
    for (const text of [
      "模型 ".repeat(70),
      "token ".repeat(70),
      paragraph + "\n\n" + paragraph + "\n\n新的解释内容。",
      [paragraph, "另一个观点", paragraph, "第三个观点", paragraph].join("\n\n"),
      ["- 模型用于翻译", "- 模型用于解释", "- 模型用于总结"].join("\n"),
    ]) {
      expect(guardRepetition(text).repeated, text).toBe(false);
    }
  });

  it("code fences, indented code, tables and blockquotes remain literal", () => {
    const lines = (paragraph + "\n\n").repeat(4);
    for (const text of [
      "```text\n" + lines + "```",
      "~~~~\n" + cycle.repeat(5) + "\n~~~~",
      "````\n```\n" + lines + "````",
      "```\n" + lines,
      ("    " + cycle + "\n").repeat(5),
      ("\t" + cycle + "\n").repeat(5),
      ("| " + cycle + " |\n").repeat(5),
      ("> " + cycle + "\n").repeat(5),
      "> 引用开始\n" + cycle.repeat(5),
    ]) {
      expect(guardRepetition(text).repeated, text).toBe(false);
    }
    expect(guardRepetition("```\ncode\n```\n\n" + lines).repeated).toBe(true);
    expect(
      guardRepetition(paragraph + "\n\n```\ncode\n```\n\n" + (paragraph + "\n\n").repeat(2)).repeated
    ).toBe(false);
  });

  it("stops repeated natural-language bullets in translation, image translation, polish and custom", () => {
    for (const attributes of [
      { kind: "translate" },
      { kind: "image", imageAction: "translate" },
      { kind: "polish" },
      { kind: "custom" },
    ] as RepetitionTarget[]) {
      const result = guardRepetition(("- " + paragraph + "\n").repeat(5), attributes);
      expect(result.repeated).toBe(true);
      expect(result.text).toBe("- " + paragraph);
    }
  });

  it("short translated words and sentences remain literal", () => {
    for (const text of ["你好\n".repeat(5), "- hello world\n".repeat(5), "谢谢 谢谢 谢谢", "word ".repeat(60)]) {
      expect(guardRepetition(text, { kind: "translate" }).repeated, text).toBe(false);
    }
    expect(guardRepetition("测量误差的累积性是指\n".repeat(3), { kind: "translate" }).repeated).toBe(true);
  });

  it("inline code stays preserved and per-chunk appending gives the same result", () => {
    const raw = ("`SELECT id FROM users WHERE active = 1;`\n").repeat(4);
    for (const split of [1, 7, 10000]) {
      let text = "";
      let repeated = false;
      for (let i = 0; i < raw.length; i += split) {
        text += raw.slice(i, i + split);
        const guard = guardRepetition(text, { kind: "followup" });
        if (guard.repeated) {
          repeated = true;
          text = guard.text;
          break;
        }
      }
      expect(repeated).toBe(false);
      expect(text).toBe(raw);
    }
    const prefix = "`SELECT id FROM users;`\n\n";
    const stopped = guardRepetition(prefix + (paragraph + "\n\n").repeat(5), { kind: "followup" });
    expect(stopped.repeated).toBe(true);
    expect(stopped.text).toBe(prefix + paragraph);
  });
});

describe("toolbar cutoff algorithm", () => {
  const metrics = { gap: 2, chrome: 18, dividerWidth: 10, moreWidth: 28, maxWidth: 560 };

  it("keeps the longest leading run that fits the budget including trailing chrome", () => {
    const widths = [64, 58, 58, 58, 52, 52, 62];
    // fixed = 2 + 10 + 2 + 28 + 18 = 60; remaining budget = 500.
    // 64+2+58+2+58+2+58+2+52+2+52 = 352; +62+2 = 416 -> all 7 fit.
    expect(computeToolbarCutoff(widths, metrics)).toBe(7);
    const wide = widths.map(() => 90);
    // 90*5 + 4 gaps(8) = 458 <= 500; 6th -> 550 > 500.
    expect(computeToolbarCutoff(wide, metrics)).toBe(5);
    expect(computeToolbarCutoff([], metrics)).toBe(0);
  });

  it("applies compact width and the overflow bias safety margin", () => {
    const widths = [80, 80, 80, 80];
    // compact budget fixed 60 => 360 available: 80*4+6=326 fits.
    expect(computeToolbarCutoff(widths, { ...metrics, maxWidth: 420 })).toBe(4);
    // bias 24 shrinks budget: 360-24=336, still fits 326. Bias 60 => 300 -> 3 fit (246).
    expect(computeToolbarCutoff(widths, { ...metrics, maxWidth: 420, overflowBias: 60 })).toBe(3);
  });

  it("never drops the leading skill even when the first button alone is wider than budget", () => {
    expect(computeToolbarCutoff([600], metrics)).toBe(0);
  });
});

describe("config normalization", () => {
  it("dedupes skills and falls back to all built-ins when empty", () => {
    expect(parseSkills(["translate", " translate ", 3, "read", "", "read"])).toEqual(["translate", "read"]);
    expect(parseSkills([])).toEqual([...DEFAULT_SKILL_IDS]);
    expect(parseSkills(undefined)).toEqual([...DEFAULT_SKILL_IDS]);
  });

  it("normalizes custom skills with defaults and image kind", () => {
    const custom = parseCustomSkills([
      { id: "custom-1", label: "  提取关键词 ", icon: "sparkles", kind: "image" },
      { id: " custom-1 ", label: "dup" },
      { id: "custom-2" },
      null,
      "bad",
    ]);
    expect(custom["custom-1"]).toEqual({
      id: "custom-1",
      label: "提取关键词",
      icon: "sparkles",
      kind: "image",
    });
    expect(custom["custom-2"]).toEqual({ id: "custom-2", label: "custom-2", icon: "sparkles", kind: "text" });
    expect(Object.keys(custom)).toHaveLength(2);
  });

  it("normalizes panel modes, search engines, target languages and panel sizes", () => {
    expect(normalizePanelMode("scroll")).toBe("scroll");
    expect(normalizePanelMode(" SCROLL ")).toBe("scroll");
    expect(normalizePanelMode("other")).toBe("auto");
    expect(normalizeSearchEngine("Baidu")).toBe("baidu");
    expect(normalizeSearchEngine("unknown")).toBe("google");
    expect(normalizeTargetLang("JA")).toBe("ja");
    expect(normalizeTargetLang("auto")).toBe("zh");
    expect(normalizeTargetLang("xx")).toBe("zh");
    expect(imageTargetLanguageCode("auto")).toBe("");
    expect(imageTargetLanguageCode("fr")).toBe("fr");
    expect(imageTargetLanguageCode("unknown")).toBe("");
    expect(validPanelSize(100, 100)).toEqual({ width: 360, height: 240 });
    expect(validPanelSize("520", "360")).toEqual({ width: 520, height: 360 });
    expect(validPanelSize(0, 360)).toBeNull();
    expect(validPanelSize(NaN, 360)).toBeNull();
    expect(validPanelSize(1000, 2000)).toEqual({ width: 1000, height: 2000 });
  });

  it("detects direct web links and rejects plain words, emails, files and unsafe schemes", () => {
    expect(resolveDirectLink("https://github.com/monk233/lexora")).toBe(
      "https://github.com/monk233/lexora"
    );
    expect(resolveDirectLink("http://example.com/a?b=1#c")).toBe(
      "http://example.com/a?b=1#c"
    );
    expect(resolveDirectLink("<https://example.com>")).toBe("https://example.com");
    expect(resolveDirectLink("https://example.com/docs。")).toBe("https://example.com/docs");
    expect(resolveDirectLink("www.example.com")).toBe("https://www.example.com");
    expect(resolveDirectLink("github.com/monk233/lexora")).toBe(
      "https://github.com/monk233/lexora"
    );
    expect(resolveDirectLink("docs.rs/tokio")).toBe("https://docs.rs/tokio");
    expect(resolveDirectLink("notion.so/my-page")).toBe("https://notion.so/my-page");
    expect(resolveDirectLink("localhost:3000")).toBe("http://localhost:3000");
    expect(resolveDirectLink("localhost/api")).toBe("http://localhost/api");
    expect(resolveDirectLink("127.0.0.1:8080/health")).toBe("http://127.0.0.1:8080/health");
    expect(resolveDirectLink("192.168.1.1")).toBe("http://192.168.1.1");

    expect(resolveDirectLink("搜索 词")).toBeNull();
    expect(resolveDirectLink("hello world")).toBeNull();
    expect(resolveDirectLink("monk@worldteam.com")).toBeNull();
    expect(resolveDirectLink("main.rs")).toBeNull();
    expect(resolveDirectLink("README.md")).toBeNull();
    expect(resolveDirectLink("package.json")).toBeNull();
    expect(resolveDirectLink("console.log")).toBeNull();
    expect(resolveDirectLink("1.2.3.4")).toBeNull();
    expect(resolveDirectLink("javascript:alert(1)")).toBeNull();
    expect(resolveDirectLink("file:///C:/Windows/System32")).toBeNull();
    expect(resolveDirectLink("mailto:test@example.com")).toBeNull();
    expect(resolveDirectLink("localhost")).toBeNull();
  });

  it("auto target follows interface language: foreign → UI language, UI language → English", () => {
    expect(resolveTargetLang("这是一段中文文字，需要翻译。", "auto")).toBe("en");
    expect(resolveTargetLang("This is an English sentence.", "auto")).toBe("zh");
    expect(resolveTargetLang("日本語の文章です。", "auto", "zh")).toBe("zh");
    expect(resolveTargetLang("mixed 中文 but mostly latin text here", "auto")).toBe("en");
    expect(resolveTargetLang("这是一段中文文字，需要翻译。", "auto", "en")).toBe("en");
    expect(resolveTargetLang("This is an English sentence.", "auto", "en")).toBe("en");
    // A manually selected source language overrides input detection.
    expect(resolveTargetLang("这是一段中文文字。", "auto", "zh", "en")).toBe("zh");
    expect(resolveTargetLang("Hello world.", "auto", "zh", "zh")).toBe("en");
    expect(resolveTargetLang("Hello world.", "ja", "zh", "zh")).toBe("ja");
    expect(resolveTargetLang("anything", "ja")).toBe("ja");
  });

  it("normalizes picker-image payloads like handleImageEvent", () => {
    const t = (key: string, params?: Record<string, unknown>) => translate("zh", key, params);
    expect(normalizeImageEvent(t, { requestId: "  ", action: "ocr" })).toBeNull();
    expect(normalizeImageEvent(t, { requestId: "capture-1", action: "OCR", clipboard: false })).toEqual({
      requestId: "capture-1",
      action: "ocr",
      skillId: "",
      label: "提取文字",
      targetLang: "",
      clipboard: false,
      hint: "",
    });
    const unknown = normalizeImageEvent(t, { requestId: "capture-2", action: "weird", label: " 我的技能 " });
    expect(unknown?.action).toBe("explain");
    expect(unknown?.label).toBe("我的技能");
    const custom = normalizeImageEvent(t, { requestId: "capture-3", action: "custom" });
    expect(custom?.label).toBe("图片技能");
  });
});
