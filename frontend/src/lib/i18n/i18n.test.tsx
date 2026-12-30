import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  I18nProvider,
  languageLabel,
  normalizeLocale,
  translate,
  useI18n,
  type Locale,
} from "./index";
import { LANGUAGES } from "./languages";
import { MESSAGES, en, zh, type MessageCatalog } from "./messages";

afterEach(() => {
  cleanup();
});

function Probe() {
  const { locale, t } = useI18n();
  return (
    <div>
      <span data-testid="locale">{locale}</span>
      <span data-testid="ok">{t("common.ok")}</span>
      <span data-testid="summary">{t("quick.history.summary", { count: 3 })}</span>
    </div>
  );
}

describe("message catalogs", () => {
  it("have the same key set in zh and en", () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    // 839 ported keys + 3 pin colour-picker keys + 25 Taste theme keys + overview + nav groups + 2 motion keys + 4 update-channel keys + 3 skill-switch keys + 150 screen-recording keys + localized Google TTS provider name + user message copy/speak labels + quick-notes settings/hotkey and editor copy + R39.6 notes AI skills/editor UI localization + R39.9 crash recovery fallback + 8 picker hotkey / hotkey toggle / UIA-only apps keys.
    expect(Object.keys(zh)).toHaveLength(1532);
    expect(Object.keys(en)).toHaveLength(1532);
    expect(MESSAGES.zh).toBe(zh);
    expect(MESSAGES.en).toBe(en);
  });

  it("keep every value as a non-empty string", () => {
    for (const pack of [zh, en]) {
      for (const [key, value] of Object.entries(pack)) {
        expect(typeof value, key).toBe("string");
        expect(value.length, key).toBeGreaterThan(0);
      }
    }
  });

  it("carry the original translations and placeholders", () => {
    expect(zh["common.ok"]).toBe("确定");
    expect(en["common.ok"]).toBe("OK");
    expect(zh["quick.lang.auto"]).toBe("自动识别");
    expect(en["quick.lang.auto"]).toBe("Auto detect");
    expect(en["quick.history.summary"]).toBe("{count} entries");
    expect(en["quick.history.summaryFiltered"]).toBe("{total} entries, {count} match");
    expect(en["settings.modelHint"]).toBe("All local AI tasks share {model}");
  });
});

describe("normalizeLocale", () => {
  it("maps zh* to zh and en* to en", () => {
    expect(normalizeLocale("zh")).toBe("zh");
    expect(normalizeLocale("zh-CN")).toBe("zh");
    expect(normalizeLocale("ZH_hant")).toBe("zh");
    expect(normalizeLocale("en")).toBe("en");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("  EN-gb  ")).toBe("en");
  });

  it("falls back to en for unknown, empty and non-string values", () => {
    expect(normalizeLocale("fr")).toBe("en");
    expect(normalizeLocale("jp")).toBe("en");
    expect(normalizeLocale("")).toBe("en");
    expect(normalizeLocale(null)).toBe("en");
    expect(normalizeLocale(undefined)).toBe("en");
  });
});

describe("translate", () => {
  it("resolves the requested locale", () => {
    expect(translate("zh", "common.ok")).toBe("确定");
    expect(translate("en", "common.ok")).toBe("OK");
    expect(translate("zh", "quick.lang.auto")).toBe("自动识别");
    expect(translate("en", "quick.lang.auto")).toBe("Auto detect");
  });

  it("normalizes locale arguments", () => {
    expect(translate("zh-CN", "common.ok")).toBe("确定");
    expect(translate("en-US", "common.ok")).toBe("OK");
    expect(translate("fr-FR", "common.ok")).toBe("OK");
  });

  it("interpolates named parameters", () => {
    expect(translate("en", "quick.history.summary", { count: 3 })).toBe("3 entries");
    expect(translate("zh", "quick.history.summary", { count: 3 })).toBe("共 3 条");
    expect(translate("en", "quick.history.summaryFiltered", { total: 8, count: 2 })).toBe(
      "8 entries, 2 match"
    );
    expect(translate("en", "settings.modelHint", { model: "Qwen3.5" })).toBe(
      "All local AI tasks share Qwen3.5"
    );
  });

  it("leaves missing parameters untouched and stringifies values", () => {
    expect(translate("en", "quick.history.summaryFiltered", { total: 8 })).toBe(
      "8 entries, {count} match"
    );
    expect(translate("en", "capture.loupe.coords", { x: 1.5, y: 2 })).toBe("Coords: (1.5, 2)");
    expect(translate("en", "quick.history.summary", {})).toBe("{count} entries");
  });

  it("returns unknown keys and ignores inherited object keys", () => {
    expect(translate("zh", "missing.key")).toBe("missing.key");
    expect(translate("en", "missing.key")).toBe("missing.key");
    expect(translate("en", "constructor")).toBe("constructor");
    expect(translate("en", "toString")).toBe("toString");
    expect(translate("en", "__proto__")).toBe("__proto__");
  });

  it("falls back to en when the current locale lacks a key", () => {
    const original = MESSAGES.zh;
    const partial: MessageCatalog = { ...original };
    delete partial["common.ok"];
    try {
      MESSAGES.zh = partial;
      expect(translate("zh", "common.ok")).toBe("OK");
      expect(translate("zh", "quick.lang.auto")).toBe("自动识别");
    } finally {
      MESSAGES.zh = original;
    }
  });
});

describe("I18nProvider and useI18n", () => {
  it("translates for the active locale and syncs <html lang> to zh-CN", () => {
    render(
      <I18nProvider locale="zh">
        <Probe />
      </I18nProvider>
    );
    expect(screen.getByTestId("locale")).toHaveTextContent("zh");
    expect(screen.getByTestId("ok")).toHaveTextContent("确定");
    expect(screen.getByTestId("summary")).toHaveTextContent("共 3 条");
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("switches translations and <html lang> when the locale prop changes", () => {
    const { rerender } = render(
      <I18nProvider locale="zh">
        <Probe />
      </I18nProvider>
    );
    expect(document.documentElement.lang).toBe("zh-CN");

    rerender(
      <I18nProvider locale="en">
        <Probe />
      </I18nProvider>
    );
    expect(screen.getByTestId("locale")).toHaveTextContent("en");
    expect(screen.getByTestId("ok")).toHaveTextContent("OK");
    expect(screen.getByTestId("summary")).toHaveTextContent("3 entries");
    expect(document.documentElement.lang).toBe("en");

    rerender(
      <I18nProvider locale={"zh-CN" as Locale}>
        <Probe />
      </I18nProvider>
    );
    expect(screen.getByTestId("locale")).toHaveTextContent("zh");
    expect(screen.getByTestId("ok")).toHaveTextContent("确定");
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("normalizes unknown provider locales to en", () => {
    render(
      <I18nProvider locale="fr-FR">
        <Probe />
      </I18nProvider>
    );
    expect(screen.getByTestId("locale")).toHaveTextContent("en");
    expect(screen.getByTestId("ok")).toHaveTextContent("OK");
    expect(document.documentElement.lang).toBe("en");
  });
});

describe("languageLabel and LANGUAGES", () => {
  it("exposes the 38 target languages in the original order", () => {
    expect(LANGUAGES).toHaveLength(38);
    expect(LANGUAGES[0]).toEqual({ value: "zh", label: "中文" });
    expect(LANGUAGES[1]).toEqual({ value: "en", label: "英语" });
    expect(LANGUAGES[2]).toEqual({ value: "zh-hant", label: "繁体中文" });
    expect(LANGUAGES[37]).toEqual({ value: "ug", label: "维吾尔语" });
  });

  it("resolves every target language through the active message pack", () => {
    for (const locale of ["zh", "en"] as const) {
      for (const language of LANGUAGES) {
        expect(languageLabel(locale, language.value)).toBe(
          translate(locale, "language." + language.value)
        );
      }
    }
    expect(languageLabel("en", "ja")).toBe("Japanese");
    expect(languageLabel("zh", "ja")).toBe("日语");
    expect(languageLabel("en", "JA")).toBe("Japanese");
    expect(languageLabel("en", "zh-hant")).toBe("Traditional Chinese");
  });

  it("falls back to the code for unknown languages and empty for no code", () => {
    expect(languageLabel("en", "unknown-code")).toBe("unknown-code");
    expect(languageLabel("zh", "unknown-code")).toBe("unknown-code");
    expect(languageLabel("en", "")).toBe("");
    expect(languageLabel("en", null)).toBe("");
    expect(languageLabel("en", undefined)).toBe("");
  });
});
