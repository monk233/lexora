/* Colour math + shared palette constants for the capture annotation UI. */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** HSV with 0..360 hue and 0..1 saturation / value. */
export interface Hsv {
  hue: number;
  saturation: number;
  value: number;
}

/** QQ-style presets, identical to the old capture palette (§11.10.3). */
export const PRESET_COLORS = [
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
] as const;

/** i18n keys for the preset swatch labels. */
export const PRESET_COLOR_LABEL_KEYS = [
  "capture.color.red",
  "capture.color.orange",
  "capture.color.yellow",
  "capture.color.green",
  "capture.color.cyan",
  "capture.color.blue",
  "capture.color.purple",
  "capture.color.white",
  "capture.color.gray",
  "capture.color.black",
] as const;

/** Text backgrounds: none, white, warm yellow, ink. `""` means no background. */
export const TEXT_BACKGROUNDS = ["", "#ffffff", "#fef3c7", "#111827"] as const;

export const TEXT_BACKGROUND_LABEL_KEYS: Record<string, string> = {
  "": "pin.textBg.none",
  "#ffffff": "capture.bg.white",
  "#fef3c7": "capture.bg.yellow",
  "#111827": "capture.bg.black",
};

export function clampChannel(value: unknown): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(255, Math.round(number)));
}

/** Parses `#rgb` / `#rrggbb`; returns null for anything else. */
export function parseHexColor(value: unknown): Rgb | null {
  const hex = String(value == null ? "" : value).trim();
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return null;
  let body = hex.slice(1);
  if (body.length === 3) {
    body = body[0] + body[0] + body[1] + body[1] + body[2] + body[2];
  }
  return {
    r: parseInt(body.slice(0, 2), 16),
    g: parseInt(body.slice(2, 4), 16),
    b: parseInt(body.slice(4, 6), 16),
  };
}

export function rgbToHex(red: unknown, green: unknown, blue: unknown): string {
  const channel = (value: unknown) =>
    clampChannel(value === "" || value === null || value === undefined ? 0 : value)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(red)}${channel(green)}${channel(blue)}`;
}

export function rgbToHsv(red: unknown, green: unknown, blue: unknown): Hsv {
  const r = clampChannel(red) / 255;
  const g = clampChannel(green) / 255;
  const b = clampChannel(blue) / 255;
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  const delta = maximum - minimum;
  let hue = 0;
  if (delta > 0.00001) {
    if (maximum === r) hue = ((g - b) / delta) % 6;
    else if (maximum === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  return {
    hue,
    saturation: maximum === 0 ? 0 : delta / maximum,
    value: maximum,
  };
}

export function hsvToRgb(hue: unknown, saturation: unknown, value: unknown): Rgb {
  const rawHue = Number(hue);
  const h = (((Number.isFinite(rawHue) ? rawHue : 0) % 360) + 360) % 360;
  const rawS = Number(saturation);
  const rawV = Number(value);
  const s = Math.min(1, Math.max(0, Number.isFinite(rawS) ? rawS : 0));
  const v = Math.min(1, Math.max(0, Number.isFinite(rawV) ? rawV : 0));
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) {
    r = c;
    g = x;
  } else if (h < 120) {
    r = x;
    g = c;
  } else if (h < 180) {
    g = c;
    b = x;
  } else if (h < 240) {
    g = x;
    b = c;
  } else if (h < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

export function colorToHsv(color: unknown): Hsv {
  const rgb = parseHexColor(color);
  if (!rgb) return { hue: 0, saturation: 1, value: 1 };
  return rgbToHsv(rgb.r, rgb.g, rgb.b);
}

/** Normalised lowercase `#rrggbb`, or null when the input is not a colour. */
export function normalizeHex(value: unknown): string | null {
  const rgb = parseHexColor(value);
  if (!rgb) return null;
  return rgbToHex(rgb.r, rgb.g, rgb.b);
}
