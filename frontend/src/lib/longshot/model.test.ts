import { describe, expect, it } from "vitest";

import {
  applyLongshotState,
  longshotErrorText,
  longshotFailureText,
  longshotInitialLocale,
  longshotQueryLang,
  longshotQueryTheme,
  longshotStatusParams,
  nextLayerIndex,
  normalizeDirection,
  oppositeDirection,
  positiveNumber,
} from "./model";

describe("positiveNumber", () => {
  it("rounds finite positive values like the legacy positiveNumber", () => {
    expect(positiveNumber(520)).toBe(520);
    expect(positiveNumber("639.6")).toBe(640);
    expect(positiveNumber(0.6)).toBe(1);
  });

  it("returns 0 for zero, negative, non-finite and non-numeric input", () => {
    expect(positiveNumber(0)).toBe(0);
    expect(positiveNumber(-4)).toBe(0);
    expect(positiveNumber(0.4)).toBe(0);
    expect(positiveNumber("")).toBe(0);
    expect(positiveNumber("abc")).toBe(0);
    expect(positiveNumber(Number.POSITIVE_INFINITY)).toBe(0);
    expect(positiveNumber(null)).toBe(0);
    expect(positiveNumber(undefined)).toBe(0);
  });
});

describe("direction helpers", () => {
  it("only accepts horizontal/vertical and defaults to vertical", () => {
    expect(normalizeDirection("horizontal")).toBe("horizontal");
    expect(normalizeDirection("vertical")).toBe("vertical");
    expect(normalizeDirection("horizontal ")).toBe("vertical");
    expect(normalizeDirection(undefined)).toBe("vertical");
    expect(normalizeDirection("sideways")).toBe("vertical");
    expect(oppositeDirection("vertical")).toBe("horizontal");
    expect(oppositeDirection("horizontal")).toBe("vertical");
  });
});

describe("applyLongshotState", () => {
  const base = { direction: "vertical" as const, width: 520, height: 640, frames: 2, autoscroll: false };

  it("applies positive width/height/frames, direction and autoscroll", () => {
    const next = applyLongshotState(base, {
      width: 521,
      height: 900,
      frames: 3,
      direction: "horizontal",
      autoscroll: true,
    });
    expect(next).toEqual({ direction: "horizontal", width: 521, height: 900, frames: 3, autoscroll: true });
  });

  it("never lets missing/zero fields erase known values", () => {
    expect(applyLongshotState(base, { width: 0, height: 0, frames: -1 })).toEqual(base);
    expect(applyLongshotState(base, { width: Number.NaN, height: Number.POSITIVE_INFINITY })).toEqual(base);
    expect(applyLongshotState(base, { width: 0, height: 1000, frames: 0 })).toEqual({
      ...base,
      height: 1000,
    });
  });

  it("ignores failed command results and nullish payloads", () => {
    expect(applyLongshotState(base, { ok: false, width: 999, height: 999, frames: 9, autoscroll: true })).toBe(base);
    expect(applyLongshotState(base, null)).toBe(base);
    expect(applyLongshotState(base, undefined)).toBe(base);
  });

  it("keeps the previous direction for unknown direction strings", () => {
    expect(applyLongshotState({ ...base, direction: "horizontal" }, { direction: "diagonal" as never })).toEqual({
      ...base,
      direction: "horizontal",
    });
  });
});

describe("query / locale helpers", () => {
  it("reads lang from the query and falls back through document and navigator", () => {
    expect(longshotQueryLang("?lang=en")).toBe("en");
    expect(longshotQueryLang("?lang=zh-CN&theme=dark")).toBe("zh-CN");
    expect(longshotQueryLang("")).toBe("");
    expect(longshotInitialLocale("?lang=en", "zh-CN", "zh-CN")).toBe("en");
    expect(longshotInitialLocale("", "zh-CN", "en-US")).toBe("zh-CN");
    expect(longshotInitialLocale("", "", "en-US")).toBe("en-US");
    expect(longshotInitialLocale("", "", "")).toBe("zh");
  });

  it("reads optional theme overrides and ignores invalid values", () => {
    expect(longshotQueryTheme("?theme=dark")).toBe("dark");
    expect(longshotQueryTheme("?theme=LIGHT")).toBe("light");
    expect(longshotQueryTheme("?theme=sepia")).toBeNull();
    expect(longshotQueryTheme("?lang=en")).toBeNull();
  });
});

describe("failure text", () => {
  it("prefers result.error, then fallback, and appends hints with the separator", () => {
    expect(longshotFailureText({ error: "失败", hint: "重试" }, "fallback", "：")).toBe("失败：重试");
    expect(longshotFailureText({ error: "", hint: "" }, "fallback", "：")).toBe("fallback");
    expect(longshotFailureText(null, "fallback", "：")).toBe("fallback");
    expect(longshotFailureText(undefined, "fallback", ": ")).toBe("fallback");
    expect(longshotFailureText({ error: "bad" }, "fallback", "：")).toBe("bad");
  });

  it("formats thrown values like the legacy errorText", () => {
    expect(longshotErrorText(null, "未知错误")).toBe("未知错误");
    expect(longshotErrorText("", "未知错误")).toBe("未知错误");
    expect(longshotErrorText("plain", "未知错误")).toBe("plain");
    expect(longshotErrorText(new Error("boom"), "未知错误")).toBe("boom");
    expect(longshotErrorText(new Error(""), "未知错误")).toBe("Error");
    expect(longshotErrorText({ message: "hint" }, "未知错误")).toBe("hint");
    expect(longshotErrorText(42, "未知错误")).toBe("42");
  });
});

describe("status params and layer rotation", () => {
  it("defaults the frame counter to 1 while keeping zero dimensions", () => {
    expect(longshotStatusParams(0, 0, 0)).toEqual({ frame: 1, width: 0, height: 0 });
    expect(longshotStatusParams(520, 900, 7)).toEqual({ frame: 7, width: 520, height: 900 });
  });

  it("alternates between the two <img> layers", () => {
    expect(nextLayerIndex(0)).toBe(1);
    expect(nextLayerIndex(1)).toBe(0);
    expect(nextLayerIndex(2)).toBe(1);
  });
});
