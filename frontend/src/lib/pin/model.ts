export const PIN_ZOOM_STEP = 1.1;
export const PIN_MIN_ZOOM = 0.15;
export const PIN_ZOOM_HINT_MS = 900;

export interface PinReadyResult {
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  scrollable?: boolean;
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  error?: string;
  hint?: string;
}

export interface PinEditWindowResult {
  ok: boolean;
  editing?: boolean;
  topPadding?: number;
  leftPadding?: number;
  toolbarHeight?: number;
  toolbarWidth?: number;
  width?: number;
  height?: number;
  clamped?: boolean;
  error?: string;
  hint?: string;
}

export interface PinSkill {
  id: string;
  label?: string;
  kind?: string;
  icon?: string;
}

export interface PinStatePayload {
  app?: { locale?: string };
  settings?: {
    picker?: {
      compact?: boolean;
      captureSkills?: string[];
      customSkills?: PinSkill[];
      capturePrompts?: unknown;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface PinApi {
  ready(id: number): Promise<PinReadyResult>;
  drag(id: number, dx: number, dy: number): Promise<{ ok: boolean; error?: string }>;
  copy(id: number): Promise<{ ok: boolean; error?: string; hint?: string }>;
  close(id: number): Promise<{ ok: boolean; error?: string }>;
  zoom(id: number, zoom: number): Promise<PinReadyResult>;
  editWindow(
    id: number,
    editing: boolean,
    toolbarHeight: number,
    toolbarWidth: number
  ): Promise<PinEditWindowResult>;
  skill(
    id: number,
    requestId: string,
    action: string,
    skillId: string,
    targetLang: string,
    annotations: string
  ): Promise<{ ok: boolean; clipboard?: boolean; error?: string; hint?: string }>;
  exportAnnotations(
    id: number,
    annotations: string,
    apply: boolean
  ): Promise<{
    ok: boolean;
    clipboard?: boolean;
    dataUrl?: string;
    error?: string;
    hint?: string;
  }>;
  onClose(id: number, callback: (payload?: unknown) => void): () => void;
}

export function pinIdFromSearch(search: string = window.location.search): number {
  try {
    const id = Number(new URLSearchParams(search).get("id"));
    return Number.isFinite(id) && id > 0 ? Math.floor(id) : 0;
  } catch {
    return 0;
  }
}

export function pinInitialLocale(search: string = window.location.search): string {
  try {
    const lang = new URLSearchParams(search).get("lang") || "";
    if (lang) return lang;
  } catch {
    /* ignore */
  }
  return document.documentElement.lang || navigator.language || "zh";
}

export function positiveNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function makePinRequestId(): string {
  return `pin-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** One wheel notch scales by 10%, clamped to the bounds returned by pin_ready/pin_zoom. */
export function nextZoom(current: number, deltaY: number, minZoom: number, maxZoom: number): number {
  const factor = Math.pow(PIN_ZOOM_STEP, deltaY < 0 ? 1 : -1);
  const minimum = minZoom > 0 ? minZoom : PIN_MIN_ZOOM;
  const maximum = maxZoom >= minimum ? maxZoom : Math.max(minimum, 1);
  return Math.min(maximum, Math.max(minimum, current * factor));
}

export function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function pinFailureText(
  result: { error?: string; hint?: string } | null | undefined,
  fallback: string,
  separator = ": "
): string {
  const message = (result && result.error) || fallback;
  const hint = (result && result.hint) || "";
  return hint ? `${message}${separator}${hint}` : message;
}

/** Enabled custom image skills in the same order as picker.captureSkills. */
export function orderedCustomImageSkills(picker: {
  captureSkills?: string[];
  customSkills?: PinSkill[];
} | undefined): PinSkill[] {
  if (!picker) return [];
  const byId = new Map<string, PinSkill>();
  for (const entry of picker.customSkills || []) {
    if (!entry || typeof entry !== "object") continue;
    const id = String(entry.id == null ? "" : entry.id).trim();
    const kind = String(entry.kind == null ? "" : entry.kind).trim().toLowerCase();
    if (id && kind === "image") byId.set(id, entry);
  }
  const ordered: PinSkill[] = [];
  for (const rawId of picker.captureSkills || []) {
    const id = String(rawId == null ? "" : rawId).trim();
    const skill = byId.get(id);
    if (skill) ordered.push(skill);
  }
  return ordered;
}
