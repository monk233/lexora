/* Taste 2.6 theme runtime.
 *
 * The catalogue is checked in from design-taste-frontend's library:
 *   - 76 style directions from `styles.json`
 *   - 64 colour systems from `palettes.json`
 *
 * A selection combines one style + one palette. It is stored in localStorage
 * (shared by every same-origin Tauri webview) and broadcast through a
 * BroadcastChannel so settings, picker, capture, pin and the translate windows
 * update immediately without touching the Rust settings schema.
 */
import raw from "./taste-data.json";

export type TasteFamily =
  | "photographic"
  | "print"
  | "space"
  | "objects"
  | "type"
  | "index"
  | "signal"
  | "character"
  | "workspace"
  | "operations";

export interface TasteStyle {
  id: string;
  family: TasteFamily;
  kinds: string[];
  media: string[];
  shape: string;
  nav: string;
  motion: string;
  hint: string;
  opening: string;
  turn: string;
  phone: string;
}

export interface TastePalette {
  id: string;
  name: string;
  tags: string[];
  trades: string[];
  fits: string[];
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  accent: string;
  accentInk: string;
  note?: string;
}

export interface TasteThemeSelection {
  styleId: string;
  paletteId: string;
}

export interface TasteStyleProfile {
  radius: number;
  space: number;
  displayScale: number;
  displayTracking: number;
  displayWeight: number;
  fontDisplay: string;
  fontText: string;
  motionMs: number;
}

export const TASTE_STYLES = raw.styles as TasteStyle[];
export const TASTE_PALETTES = raw.palettes as TastePalette[];
export const TASTE_FAMILIES: TasteFamily[] = [
  "photographic",
  "print",
  "space",
  "objects",
  "type",
  "index",
  "signal",
  "character",
  "workspace",
  "operations",
];

const styleById = new Map(TASTE_STYLES.map((style) => [style.id, style]));
const paletteById = new Map(TASTE_PALETTES.map((palette) => [palette.id, palette]));

export function getTasteStyle(id: string | null | undefined): TasteStyle | undefined {
  return id ? styleById.get(id) : undefined;
}

export function getTastePalette(id: string | null | undefined): TastePalette | undefined {
  return id ? paletteById.get(id) : undefined;
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const FAMILY_PALETTE_TAGS: Record<TasteFamily, string[][]> = {
  photographic: [["photographic-neutral"], ["earth"], ["light-neutral"], ["dark-neutral"]],
  print: [["light-neutral", "mono-accent"], ["light-neutral", "earth"], ["dark-neutral", "mono-accent"], ["light-neutral"]],
  space: [["light-neutral"], ["earth"], ["light-neutral", "mono-accent"]],
  objects: [["earth"], ["light-neutral", "earth"], ["light-neutral"], ["dark-neutral", "earth"]],
  type: [["mono-accent"], ["dark-neutral", "mono-accent"], ["light-neutral", "mono-accent"], ["flat-loud"]],
  index: [["light-neutral"], ["light-neutral", "mono-accent"], ["earth"], ["photographic-neutral"]],
  signal: [["dark-neutral"], ["dark-neutral", "mono-accent"], ["flat-loud"], ["two-tone"]],
  character: [["pastel-fields"], ["flat-loud"], ["light-neutral"], ["two-tone"]],
  workspace: [["light-neutral"], ["mono-accent"], ["photographic-neutral"], ["earth"]],
  operations: [["dark-neutral", "mono-accent"], ["dark-neutral"], ["light-neutral", "mono-accent"], ["mono-accent"]],
};

function palettePool(style: TasteStyle): TastePalette[] {
  const groups = FAMILY_PALETTE_TAGS[style.family] ?? [["light-neutral"]];
  for (const required of groups) {
    const pool = TASTE_PALETTES.filter((palette) =>
      required.every((tag) => palette.tags.includes(tag))
    );
    if (pool.length) return pool;
  }
  return TASTE_PALETTES;
}

const defaultPaletteCache = new Map<string, string>();

/** A deterministic, family-appropriate palette paired with a style direction. */
export function defaultPaletteForStyle(styleId: string): string {
  const cached = defaultPaletteCache.get(styleId);
  if (cached) return cached;
  const style = getTasteStyle(styleId) ?? TASTE_STYLES[0];
  const pool = palettePool(style);
  const index = TASTE_STYLES.findIndex((item) => item.id === style.id);
  const palette = pool[(index + hashString(style.id)) % pool.length];
  defaultPaletteCache.set(style.id, palette.id);
  return palette.id;
}

export function defaultStyleForPalette(paletteId: string): string {
  const matched = TASTE_STYLES.find((style) => defaultPaletteForStyle(style.id) === paletteId);
  return matched?.id ?? TASTE_STYLES[0].id;
}

const FONT_DISPLAY: Record<TasteFamily, string[]> = {
  photographic: ["Instrument Sans", "Familjen Grotesk"],
  print: ["Public Sans", "Instrument Sans"],
  space: ["Familjen Grotesk", "Instrument Sans"],
  objects: ["Figtree", "Instrument Sans"],
  type: ["Instrument Sans", "Public Sans"],
  index: ["Public Sans", "Instrument Sans"],
  signal: ["Instrument Sans", "Familjen Grotesk"],
  character: ["Figtree", "Familjen Grotesk"],
  workspace: ["Instrument Sans", "Public Sans", "Figtree"],
  operations: ["Public Sans", "Instrument Sans"],
};

const FONT_TEXT: Record<TasteFamily, string[]> = {
  photographic: ["Figtree", "Instrument Sans"],
  print: ["Public Sans", "Instrument Sans"],
  space: ["Instrument Sans", "Figtree"],
  objects: ["Instrument Sans", "Figtree"],
  type: ["Figtree", "Instrument Sans"],
  index: ["Instrument Sans", "Public Sans"],
  signal: ["Instrument Sans", "Figtree"],
  character: ["Figtree", "Instrument Sans"],
  workspace: ["Instrument Sans", "Figtree", "Public Sans"],
  operations: ["Public Sans", "Instrument Sans"],
};

const FAMILY_BASE: Record<
  TasteFamily,
  Pick<TasteStyleProfile, "radius" | "space" | "displayScale" | "displayTracking" | "displayWeight" | "motionMs">
> = {
  photographic: { radius: 4, space: 1.08, displayScale: 1.04, displayTracking: -0.03, displayWeight: 500, motionMs: 260 },
  print: { radius: 0, space: 0.98, displayScale: 1.08, displayTracking: -0.04, displayWeight: 600, motionMs: 180 },
  space: { radius: 2, space: 1.17, displayScale: 1.09, displayTracking: -0.026, displayWeight: 500, motionMs: 340 },
  objects: { radius: 12, space: 1.02, displayScale: 1.01, displayTracking: -0.018, displayWeight: 600, motionMs: 240 },
  type: { radius: 0, space: 1.03, displayScale: 1.16, displayTracking: -0.05, displayWeight: 700, motionMs: 220 },
  index: { radius: 0, space: 0.93, displayScale: 0.97, displayTracking: -0.012, displayWeight: 600, motionMs: 140 },
  signal: { radius: 6, space: 0.96, displayScale: 1.04, displayTracking: -0.024, displayWeight: 600, motionMs: 160 },
  character: { radius: 20, space: 1.08, displayScale: 1.07, displayTracking: -0.026, displayWeight: 700, motionMs: 300 },
  workspace: { radius: 10, space: 1.02, displayScale: 0.99, displayTracking: -0.016, displayWeight: 600, motionMs: 180 },
  operations: { radius: 3, space: 0.91, displayScale: 0.97, displayTracking: -0.008, displayWeight: 600, motionMs: 120 },
};

export function styleProfile(styleId: string): TasteStyleProfile {
  const style = getTasteStyle(styleId) ?? TASTE_STYLES[0];
  const base = FAMILY_BASE[style.family] ?? FAMILY_BASE.workspace;
  const seed = hashString(style.id);
  const index = TASTE_STYLES.findIndex((item) => item.id === style.id);
  const displayFonts = FONT_DISPLAY[style.family] ?? ["Instrument Sans"];
  const textFonts = FONT_TEXT[style.family] ?? ["Instrument Sans"];
  const round = (value: number, digits = 3) => Number(value.toFixed(digits));
  return {
    radius: Math.max(0, base.radius + ((index % 3) - 1) * 2 + (style.family === "character" ? seed % 5 : 0)),
    space: round(base.space + ((seed % 5) - 2) * 0.014),
    displayScale: round(base.displayScale + ((index % 7) - 3) * 0.012),
    displayTracking: round(base.displayTracking + ((seed % 5) - 2) * 0.003),
    displayWeight: Math.min(800, base.displayWeight + (seed % 3) * 50),
    fontDisplay: displayFonts[index % displayFonts.length],
    fontText: textFonts[index % textFonts.length],
    motionMs: base.motionMs + (seed % 4) * 30,
  };
}

/* ---- Colour utilities --------------------------------------------------- */

function parseHex(hex: string): [number, number, number] {
  let value = String(hex || "#000000").replace("#", "").trim();
  if (value.length === 3) value = value.split("").map((c) => c + c).join("");
  if (value.length !== 6) return [0, 0, 0];
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}

function toHex([r, g, b]: [number, number, number]): string {
  const part = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

export function mixColor(a: string, b: string, amountB: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  const t = Math.max(0, Math.min(1, amountB));
  return toHex([
    ca[0] + (cb[0] - ca[0]) * t,
    ca[1] + (cb[1] - ca[1]) * t,
    ca[2] + (cb[2] - ca[2]) * t,
  ]);
}

export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function paletteMode(palette: TastePalette): "light" | "dark" {
  return luminance(palette.bg) < 0.24 ? "dark" : "light";
}

/** Full set of CSS custom properties written for a palette. */
export function paletteVariables(palette: TastePalette): Record<string, string> {
  const mode = paletteMode(palette);
  const { bg, surface: rawSurface, ink, muted, accent, accentInk } = palette;
  const surface = mixColor(bg, rawSurface, 0.42);
  const surfaceMuted = mixColor(bg, rawSurface, 0.85);
  const inkSecondary = mixColor(ink, muted, 0.48);
  const border = mixColor(bg, ink, 0.2);
  const borderStrong = mixColor(bg, ink, 0.42);
  const inkDisabled = mixColor(muted, bg, 0.48);
  const accentHover = mixColor(accent, ink, 0.2);
  const accentSoft = mixColor(bg, accent, 0.16);
  const danger = mode === "dark" ? "#ff8274" : "#c3382c";
  const dangerHover = mode === "dark" ? "#ff9c90" : "#a62d23";
  const dangerSoft = mixColor(bg, danger, 0.16);
  const success = mixColor(accent, ink, 0.18);
  const warning = danger;
  const textOnAccent = accentInk || (luminance(accent) > 0.45 ? "#111111" : "#ffffff");

  return {
    "--lx-bg": bg,
    "--lx-surface": surface,
    "--lx-surface-muted": surfaceMuted,
    "--lx-ink": ink,
    "--lx-ink-secondary": inkSecondary,
    "--lx-ink-muted": muted,
    "--lx-ink-disabled": inkDisabled,
    "--lx-border": border,
    "--lx-border-strong": borderStrong,
    "--lx-accent": accent,
    "--lx-accent-hover": accentHover,
    "--lx-accent-ink": textOnAccent,
    "--lx-accent-soft": accentSoft,
    "--lx-hazard": danger,
    "--lx-danger": danger,
    "--lx-danger-hover": dangerHover,
    "--lx-danger-ink": "#fffaf7",
    "--lx-danger-soft": dangerSoft,
    "--lx-ring": accent,
    "--lx-shadow-float":
      mode === "dark"
        ? "0 12px 32px rgba(0, 0, 0, 0.45)"
        : "0 10px 28px rgba(22, 32, 36, 0.12)",
    "--rare-bg": bg,
    "--rare-bg-secondary": surface,
    "--rare-bg-tertiary": surfaceMuted,
    "--rare-bg-alt": surfaceMuted,
    "--rare-bg-hover": surfaceMuted,
    "--rare-bg-active": mixColor(bg, ink, 0.1),
    "--rare-bg-disabled": surfaceMuted,
    "--rare-bg-disabled-subtle": surface,
    "--rare-bg-overlay": mixColor(bg, ink, 0.36),
    "--rare-text": ink,
    "--rare-text-secondary": inkSecondary,
    "--rare-text-muted": muted,
    "--rare-text-disabled": inkDisabled,
    "--rare-text-on-brand": textOnAccent,
    "--rare-text-brand": accent,
    "--rare-text-success": ink,
    "--rare-text-warning": danger,
    "--rare-text-error": danger,
    "--rare-border": borderStrong,
    "--rare-border-secondary": border,
    "--rare-border-tertiary": border,
    "--rare-border-disabled": border,
    "--rare-border-brand-solid": accent,
    "--rare-bg-brand-solid": accent,
    "--rare-bg-brand-solid-hover": accentHover,
    "--rare-bg-brand": accentSoft,
    "--rare-bg-brand-secondary": accentSoft,
    "--rare-bg-brand-section": accentSoft,
    "--rare-bg-brand-section-subtle": mixColor(bg, accent, 0.08),
    "--rare-bg-error-solid": danger,
    "--rare-bg-error-solid-hover": dangerHover,
    "--rare-bg-error": dangerSoft,
    "--rare-border-error": danger,
    "--rare-bg-success": accentSoft,
    "--rare-border-success": accent,
    "--rare-bg-success-solid": success,
    "--rare-bg-warning": dangerSoft,
    "--rare-border-warning": danger,
    "--rare-bg-warning-solid": warning,
    "--rare-btn-primary-bg": accent,
    "--rare-btn-primary-bg-hover": accentHover,
    "--rare-btn-primary-fg": textOnAccent,
    "--rare-btn-primary-border": accent,
  };
}

export function styleVariables(styleId: string): Record<string, string> {
  const style = getTasteStyle(styleId) ?? TASTE_STYLES[0];
  const profile = styleProfile(style.id);
  return {
    "--taste-radius": `${profile.radius}px`,
    "--taste-space": String(profile.space),
    "--taste-display-scale": String(profile.displayScale),
    "--taste-display-tracking": `${profile.displayTracking}em`,
    "--taste-display-weight": String(profile.displayWeight),
    "--taste-font-display": `"${profile.fontDisplay}", "Instrument Sans", "Microsoft YaHei UI", sans-serif`,
    "--taste-font-text": `"${profile.fontText}", "Instrument Sans", "Microsoft YaHei UI", sans-serif`,
    "--taste-motion": `${profile.motionMs}ms`,
    "--taste-motion-ease": "cubic-bezier(0.2, 0.7, 0.2, 1)",
  };
}

/* ---- Persistence and cross-window sync ---------------------------------- */

export const TASTE_THEME_STORAGE_KEY = "lexora.taste.theme.v1";
const BROADCAST_CHANNEL = "lexora-taste-theme";
const APPEARANCE_KEYS = ["styleId", "paletteId"] as const;

/** The app opens on Horizon + Signal red, white (Taste 2.6 default). */
export const DEFAULT_TASTE_THEME: TasteThemeSelection = {
  styleId: "horizon",
  paletteId: "white-signal-red",
};

let currentSelection: TasteThemeSelection = { ...DEFAULT_TASTE_THEME };
let initialized = false;
let broadcastChannel: BroadcastChannel | null = null;
const listeners = new Set<(selection: TasteThemeSelection) => void>();
let appliedVariableNames: string[] = [];
const BASE_DA_ATTRS = ["tasteStyle", "tasteFamily", "tastePalette", "tasteMode", "tasteShape", "tasteNav", "tasteMotion"] as const;

function normalizeSelection(value: unknown): TasteThemeSelection | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const styleId = typeof record.styleId === "string" ? record.styleId : "";
  const paletteId = typeof record.paletteId === "string" ? record.paletteId : "";
  if (!styleById.has(styleId) || !paletteById.has(paletteId)) return null;
  return { styleId, paletteId };
}

function resolveSelection(value: unknown): TasteThemeSelection {
  return normalizeSelection(value) ?? { ...DEFAULT_TASTE_THEME };
}

function readStored(): TasteThemeSelection | null {
  try {
    const rawValue = window.localStorage.getItem(TASTE_THEME_STORAGE_KEY);
    if (!rawValue) return null;
    return normalizeSelection(JSON.parse(rawValue));
  } catch {
    return null;
  }
}

function notify(): void {
  for (const listener of listeners) {
    try {
      listener(currentSelection);
    } catch {
      /* a gallery listener must not break theme application */
    }
  }
}

function setRootAttribute(key: string, value: string | null): void {
  const root = document.documentElement;
  if (value === null) root.removeAttribute(`data-${key}`);
  else root.setAttribute(`data-${key}`, value);
}

function removeApplied(): void {
  const root = document.documentElement;
  for (const name of appliedVariableNames) root.style.removeProperty(name);
  appliedVariableNames = [];
  for (const attr of BASE_DA_ATTRS) setRootAttribute(camelToData(attr), null);
}

function camelToData(name: string): string {
  // dataset uses tasteStyle -> data-taste-style
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function writeVariables(values: Record<string, string>): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(values)) root.style.setProperty(name, value);
  appliedVariableNames = Array.from(new Set([...appliedVariableNames, ...Object.keys(values)]));
}

/** Apply the active selection to <html>. Invalid/empty values resolve to the default. */
export function applyTasteTheme(selection: TasteThemeSelection | null | undefined = currentSelection): void {
  if (typeof document === "undefined" || !document.documentElement) return;
  const normalized = resolveSelection(selection);
  const style = styleById.get(normalized.styleId)!;
  const palette = paletteById.get(normalized.paletteId)!;
  removeApplied();
  writeVariables(paletteVariables(palette));
  writeVariables(styleVariables(style.id));
  const root = document.documentElement;
  root.dataset.theme = paletteMode(palette);
  setRootAttribute("taste-style", style.id);
  setRootAttribute("taste-family", style.family);
  setRootAttribute("taste-palette", palette.id);
  setRootAttribute("taste-mode", paletteMode(palette));
  setRootAttribute("taste-shape", style.shape);
  setRootAttribute("taste-nav", style.nav);
  setRootAttribute("taste-motion", style.motion);
}

export function getTasteTheme(): TasteThemeSelection {
  return { ...currentSelection };
}

export function subscribeTasteTheme(listener: (selection: TasteThemeSelection) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function acceptExternal(value: unknown): void {
  const next = resolveSelection(value);
  currentSelection = next;
  applyTasteTheme(next);
  notify();
}

export function setTasteTheme(selection: TasteThemeSelection | null, options: { broadcast?: boolean } = {}): void {
  const explicit = normalizeSelection(selection);
  const next = explicit ?? { ...DEFAULT_TASTE_THEME };
  currentSelection = next;
  try {
    if (explicit) window.localStorage.setItem(TASTE_THEME_STORAGE_KEY, JSON.stringify(next));
    else window.localStorage.removeItem(TASTE_THEME_STORAGE_KEY);
  } catch {
    /* storage can be unavailable in private jsdom environments */
  }
  applyTasteTheme(next);
  notify();
  if (options.broadcast !== false) {
    try {
      broadcastChannel?.postMessage(next);
    } catch {
      /* BroadcastChannel is optional */
    }
  }
}

export function clearTasteTheme(): void {
  setTasteTheme(null);
}

/** Idempotent per-window bootstrap. Called from initSystemTheme. */
export function initTasteTheme(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => undefined;
  if (!initialized) {
    initialized = true;
    currentSelection = readStored() ?? { ...DEFAULT_TASTE_THEME };
    try {
      window.addEventListener("storage", (event) => {
        if (event.key !== TASTE_THEME_STORAGE_KEY) return;
        try {
          acceptExternal(event.newValue ? JSON.parse(event.newValue) : null);
        } catch {
          acceptExternal(null);
        }
      });
    } catch {
      /* ignore */
    }
    try {
      if (typeof BroadcastChannel !== "undefined") {
        broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL);
        broadcastChannel.onmessage = (event) => acceptExternal(event.data);
      }
    } catch {
      broadcastChannel = null;
    }
  }
  applyTasteTheme(currentSelection);
  return () => undefined;
}

/** Re-export useful predicates for the gallery and tests. */
export function isTasteStyleId(id: string): boolean {
  return styleById.has(id);
}

export function isTastePaletteId(id: string): boolean {
  return paletteById.has(id);
}

export const TASTE_APPEARANCE_KEYS = APPEARANCE_KEYS;
