import { describe, expect, it } from "vitest";

import {
  PRESET_COLORS,
  PRESET_COLOR_LABEL_KEYS,
  TEXT_BACKGROUNDS,
  colorToHsv,
  hsvToRgb,
  normalizeHex,
  parseHexColor,
  rgbToHex,
  rgbToHsv,
} from "./color";

describe("capture palette constants", () => {
  it("keeps the 10 QQ preset colours and their i18n keys in sync", () => {
    expect([...PRESET_COLORS]).toEqual([
      "#f44336",
      "#ff9800",
      "#ffeb3b",
      "#8bc34a",
      "#00bcd4",
      "#2196f3",
      "#9c27b0",
      "#ffffff",
      "#9e9e9e",
      "#000000",
    ]);
    expect(new Set(PRESET_COLORS).size).toBe(10);
    expect(PRESET_COLOR_LABEL_KEYS).toHaveLength(10);
    expect(PRESET_COLOR_LABEL_KEYS[0]).toBe("capture.color.red");
    expect(PRESET_COLOR_LABEL_KEYS[9]).toBe("capture.color.black");
  });

  it("offers none, white, yellow and ink text backgrounds", () => {
    expect([...TEXT_BACKGROUNDS]).toEqual(["", "#ffffff", "#fef3c7", "#111827"]);
  });
});

describe("hex parsing / formatting", () => {
  it("parses #rgb and #rrggbb and rejects everything else", () => {
    expect(parseHexColor("#f44336")).toEqual({ r: 244, g: 67, b: 54 });
    expect(parseHexColor(" #FFF ")).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHexColor("#0f8")).toEqual({ r: 0, g: 255, b: 136 });
    expect(parseHexColor("f44336")).toBeNull();
    expect(parseHexColor("#12345")).toBeNull();
    expect(parseHexColor("#gggggg")).toBeNull();
    expect(parseHexColor(null)).toBeNull();
    expect(parseHexColor(undefined)).toBeNull();
  });

  it("formats lowercase hex with clamping and zero padding", () => {
    expect(rgbToHex(0, 15, 255)).toBe("#000fff");
    expect(rgbToHex(244, 67, 54)).toBe("#f44336");
    expect(rgbToHex(300, -10, "8")).toBe("#ff0008");
    expect(rgbToHex("", null, undefined)).toBe("#000000");
    expect(rgbToHex(12.6, 0.4, 254.5)).toBe("#0d00ff");
  });

  it("normalises valid colours and rejects invalid ones", () => {
    expect(normalizeHex("#ABC")).toBe("#aabbcc");
    expect(normalizeHex("#F44336")).toBe("#f44336");
    expect(normalizeHex("red")).toBeNull();
    expect(normalizeHex("")).toBeNull();
  });
});

describe("HSV <-> RGB", () => {
  it("converts primaries and wraparound hues", () => {
    expect(hsvToRgb(0, 1, 1)).toEqual({ r: 255, g: 0, b: 0 });
    expect(hsvToRgb(120, 1, 1)).toEqual({ r: 0, g: 255, b: 0 });
    expect(hsvToRgb(240, 1, 1)).toEqual({ r: 0, g: 0, b: 255 });
    expect(hsvToRgb(360, 1, 1)).toEqual({ r: 255, g: 0, b: 0 });
    expect(hsvToRgb(-120, 1, 1)).toEqual({ r: 0, g: 0, b: 255 });
    expect(hsvToRgb(0, 0, 1)).toEqual({ r: 255, g: 255, b: 255 });
    expect(hsvToRgb(0, 0, 0)).toEqual({ r: 0, g: 0, b: 0 });
  });

  it("clamps saturation and value", () => {
    expect(hsvToRgb(0, 5, 5)).toEqual({ r: 255, g: 0, b: 0 });
    expect(hsvToRgb(0, -1, 1)).toEqual({ r: 255, g: 255, b: 255 });
    expect(hsvToRgb(200, 0.5, 0.5)).toEqual({ r: 64, g: 106, b: 128 });
  });

  it("computes hue/saturation/value for known colours", () => {
    expect(rgbToHsv(255, 0, 0)).toEqual({ hue: 0, saturation: 1, value: 1 });
    expect(rgbToHsv(0, 255, 0)).toEqual({ hue: 120, saturation: 1, value: 1 });
    expect(rgbToHsv(0, 0, 255)).toEqual({ hue: 240, saturation: 1, value: 1 });
    expect(rgbToHsv(255, 255, 255)).toEqual({ hue: 0, saturation: 0, value: 1 });
    expect(rgbToHsv(0, 0, 0)).toEqual({ hue: 0, saturation: 0, value: 0 });
    expect(rgbToHsv(128, 128, 128).saturation).toBe(0);
    expect(rgbToHsv(255, 128, 0).hue).toBeCloseTo(30.1, 1);
    expect(rgbToHsv(255, 0, 128).hue).toBeCloseTo(329.9, 1);
    expect(rgbToHsv(128, 0, 255).hue).toBeCloseTo(270.1, 1);
  });

  it("round-trips arbitrary colours through HSV without visible drift", () => {
    for (const hex of [...PRESET_COLORS, "#123456", "#00ff7f", "#7f7f7f", "#fef3c7", "#6b7280"]) {
      const rgb = parseHexColor(hex);
      expect(rgb).not.toBeNull();
      if (!rgb) continue;
      const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
      const back = hsvToRgb(hsv.hue, hsv.saturation, hsv.value);
      expect(Math.abs(back.r - rgb.r)).toBeLessThanOrEqual(1);
      expect(Math.abs(back.g - rgb.g)).toBeLessThanOrEqual(1);
      expect(Math.abs(back.b - rgb.b)).toBeLessThanOrEqual(1);
    }
  });

  it("colorToHsv uses the shared default (pure red) for invalid input", () => {
    const red = colorToHsv("#ff0000");
    expect(red).toEqual({ hue: 0, saturation: 1, value: 1 });
    expect(colorToHsv("not-a-colour")).toEqual({ hue: 0, saturation: 1, value: 1 });
    const blue = colorToHsv("#2196f3");
    expect(blue.hue).toBeGreaterThan(200);
    expect(blue.hue).toBeLessThan(215);
  });
});
