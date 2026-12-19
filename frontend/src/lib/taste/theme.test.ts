import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  TASTE_PALETTES,
  TASTE_STYLES,
  TASTE_THEME_STORAGE_KEY,
  DEFAULT_TASTE_THEME,
  applyTasteTheme,
  defaultPaletteForStyle,
  getTastePalette,
  getTasteStyle,
  getTasteTheme,
  paletteVariables,
  setTasteTheme,
  styleProfile,
  styleVariables,
} from "./theme";

describe("Taste 2.6 theme catalogue", () => {
  beforeEach(() => {
    window.localStorage.clear();
    setTasteTheme(null, { broadcast: false });
  });

  afterEach(() => {
    setTasteTheme(null, { broadcast: false });
    window.localStorage.clear();
  });

  it("ships all 76 styles and 64 palettes from design-taste-frontend", () => {
    expect(TASTE_STYLES).toHaveLength(76);
    expect(TASTE_PALETTES).toHaveLength(64);
    expect(new Set(TASTE_STYLES.map((s) => s.id)).size).toBe(76);
    expect(new Set(TASTE_PALETTES.map((p) => p.id)).size).toBe(64);
    expect(TASTE_STYLES.some((s) => s.family === "photographic")).toBe(true);
    expect(TASTE_STYLES.some((s) => s.family === "operations")).toBe(true);
  });

  it("uses Horizon + Signal red, white as the default theme", () => {
    expect(DEFAULT_TASTE_THEME).toEqual({ styleId: "horizon", paletteId: "white-signal-red" });
    expect(getTasteTheme()).toEqual(DEFAULT_TASTE_THEME);
    applyTasteTheme(undefined);
    const root = document.documentElement;
    expect(root.dataset.tasteStyle).toBe("horizon");
    expect(root.dataset.tasteFamily).toBe("photographic");
    expect(root.dataset.tastePalette).toBe("white-signal-red");
    expect(root.dataset.theme).toBe("light");
    expect(root.style.getPropertyValue("--lx-bg")).toBe("#fdfdfd");
    expect(root.style.getPropertyValue("--lx-accent")).toBe("#d1150a");
  });

  it("pairs every style with a valid, family-appropriate palette", () => {
    for (const style of TASTE_STYLES) {
      const paletteId = defaultPaletteForStyle(style.id);
      expect(getTastePalette(paletteId), style.id).toBeTruthy();
      const palette = getTastePalette(paletteId)!;
      expect(palette.bg).toMatch(/^#[0-9a-f]{6}$/i);
      expect(palette.accent).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(new Set(TASTE_STYLES.map((s) => defaultPaletteForStyle(s.id))).size).toBeGreaterThan(16);
  });

  it("derives a distinct profile and type stack per style", () => {
    const profiles = TASTE_STYLES.map((s) => styleProfile(s.id));
    expect(new Set(profiles.map((p) => JSON.stringify(p))).size).toBeGreaterThan(30);
    for (const p of profiles) {
      expect(p.radius).toBeGreaterThanOrEqual(0);
      expect(p.radius).toBeLessThanOrEqual(32);
      expect(p.space).toBeGreaterThan(0.8);
      expect(p.displayWeight).toBeGreaterThanOrEqual(500);
      expect(p.displayWeight).toBeLessThanOrEqual(800);
      expect(p.fontDisplay.length).toBeGreaterThan(3);
      expect(p.motionMs).toBeGreaterThanOrEqual(120);
    }
    expect(new Set(profiles.map((p) => p.fontDisplay)).size).toBeGreaterThan(1);
  });

  it("maps palette tokens into Lexora and Rare variables with valid contrast", () => {
    const palette = getTastePalette("cool-white-slate")!;
    const vars = paletteVariables(palette);
    expect(vars["--lx-bg"]).toBe(palette.bg);
    expect(vars["--lx-ink"]).toBe(palette.ink);
    expect(vars["--lx-accent"]).toBe(palette.accent);
    expect(vars["--lx-accent-ink"]).toBe(palette.accentInk);
    expect(vars["--rare-bg-brand-solid"]).toBe(palette.accent);
    expect(vars["--lx-border"]).not.toBe(palette.bg);

    const dark = paletteVariables(getTastePalette("black-crimson")!);
    expect(dark["--lx-bg"]).toBe("#0a0a0a");
    expect(dark["--lx-accent"]).toBe("#f74b60");
  });

  it("applies style + palette to <html> and persists the selection", () => {
    setTasteTheme({ styleId: "horizon", paletteId: "black-crimson" }, { broadcast: false });
    const root = document.documentElement;
    expect(root.dataset.tasteStyle).toBe("horizon");
    expect(root.dataset.tasteFamily).toBe("photographic");
    expect(root.dataset.tastePalette).toBe("black-crimson");
    expect(root.dataset.tasteMode).toBe("dark");
    expect(root.dataset.theme).toBe("dark");
    expect(root.style.getPropertyValue("--lx-bg")).toBe("#0a0a0a");
    expect(root.style.getPropertyValue("--taste-font-display")).toContain("Instrument Sans");
    expect(root.style.getPropertyValue("--taste-display-tracking")).toContain("em");
    expect(JSON.parse(window.localStorage.getItem(TASTE_THEME_STORAGE_KEY)!)).toEqual({
      styleId: "horizon",
      paletteId: "black-crimson",
    });
    expect(getTasteTheme()).toEqual({ styleId: "horizon", paletteId: "black-crimson" });
    expect(getTasteStyle("horizon")?.family).toBe("photographic");
  });

  it("resets to Horizon + Signal red, white when cleared", () => {
    setTasteTheme({ styleId: "steps", paletteId: "white-signal-red" }, { broadcast: false });
    setTasteTheme(null, { broadcast: false });
    const root = document.documentElement;
    expect(root.dataset.tasteStyle).toBe("horizon");
    expect(root.dataset.tastePalette).toBe("white-signal-red");
    expect(root.dataset.theme).toBe("light");
    expect(root.style.getPropertyValue("--lx-bg")).toBe("#fdfdfd");
    expect(root.style.getPropertyValue("--taste-radius")).toBeTruthy();
    expect(window.localStorage.getItem(TASTE_THEME_STORAGE_KEY)).toBeNull();
    expect(getTasteTheme()).toEqual(DEFAULT_TASTE_THEME);
  });

  it("falls back to the default theme for invalid ids", () => {
    applyTasteTheme({ styleId: "missing", paletteId: "black-crimson" });
    expect(document.documentElement.dataset.tasteStyle).toBe("horizon");
    expect(document.documentElement.dataset.tastePalette).toBe("white-signal-red");
    setTasteTheme({ styleId: "horizon", paletteId: "missing" }, { broadcast: false });
    expect(getTasteTheme()).toEqual(DEFAULT_TASTE_THEME);
  });

  it("exposes style variables for radius, spacing, type and motion", () => {
    const vars = styleVariables("playbill");
    expect(vars["--taste-radius"]).toMatch(/px$/);
    expect(Number(vars["--taste-space"])).toBeGreaterThan(0.8);
    expect(vars["--taste-font-display"]).toContain("Public Sans");
    expect(vars["--taste-motion"]).toMatch(/ms$/);
  });
});
