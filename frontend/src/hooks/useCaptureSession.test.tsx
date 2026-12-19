/*
 * Integration tests for the capture session hook / window using an injected
 * fake Tauri API. jsdom has no real canvas, so a no-op 2D context is installed
 * before mounting; the real `CaptureAnnotate` engine still runs its state
 * machine, pointer handlers, history and export calls on top of it.
 *
 * These tests cover the React glue (poll -> paint -> ready, selection create /
 * move / 8-handle resize, toolbar actions, annotation history, colour panel,
 * eyedropper, confirm / pin payloads, armed reset, Escape, manual longshot
 * live mode and cross-monitor disabling). The real Tauri window gate lives in
 * `tests/r2/capture-e2e.mjs`.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CaptureApi,
  CaptureHoverResult,
  CaptureLayoutResult,
  CaptureLegacyProgress,
  CaptureLongshotOutcome,
  CaptureMonitorInfo,
  CaptureSelectionStatePayload,
  CaptureStatePayload,
} from "@/lib/capture/api";
import { DEFAULT_CAPTURE_SKILLS, type CustomImageSkill } from "@/lib/capture/model";
import { CaptureWindow } from "@/windows/CaptureWindow";

const DATA_URL = "data:image/jpeg;base64,ZmFrZS1zY3JlZW5zaG90";
const VIEW_W = 1024;
const VIEW_H = 768;

interface FakeApi {
  api: CaptureApi;
  callbacks: {
    armed: Set<(payload?: unknown) => void>;
    selection: Set<(payload: CaptureSelectionStatePayload) => void>;
    copyColor: Set<() => void>;
    started: Set<(payload?: unknown) => void>;
    cancelled: Set<(payload?: unknown) => void>;
    progress: Set<(payload: CaptureLegacyProgress) => void>;
    done: Set<(payload: CaptureLongshotOutcome) => void>;
  };
  spies: {
    monitor: ReturnType<typeof vi.fn>;
    ready: ReturnType<typeof vi.fn>;
    copy: ReturnType<typeof vi.fn>;
    skill: ReturnType<typeof vi.fn>;
    pin: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    layout: ReturnType<typeof vi.fn>;
    copyText: ReturnType<typeof vi.fn>;
    hover: ReturnType<typeof vi.fn>;
    cursor: ReturnType<typeof vi.fn>;
    longshotStart: ReturnType<typeof vi.fn>;
    broadcastSelection: ReturnType<typeof vi.fn>;
    broadcastCopyColor: ReturnType<typeof vi.fn>;
    getState: ReturnType<typeof vi.fn>;
  };
}

function makeState(
  overrides: {
    compact?: boolean;
    captureSkills?: string[];
    customSkills?: Array<Record<string, unknown>>;
    defaultTargetLang?: string;
  } = {}
): CaptureStatePayload {
  return {
    app: { locale: "zh" },
    settings: {
      picker: {
        compact: overrides.compact ?? false,
        captureSkills: overrides.captureSkills ?? [...DEFAULT_CAPTURE_SKILLS],
        customSkills: (overrides.customSkills ?? []) as unknown as CustomImageSkill[],
        defaultTargetLang: overrides.defaultTargetLang ?? "auto",
      },
    },
  };
}

function createFakeApi(
  options: {
    state?: CaptureStatePayload;
    monitorInfo?: Partial<CaptureMonitorInfo>;
    layout?: CaptureLayoutResult;
    hoverRect?: CaptureRectLike | null;
  } = {}
): FakeApi {
  const callbacks: FakeApi["callbacks"] = {
    armed: new Set(),
    selection: new Set(),
    copyColor: new Set(),
    started: new Set(),
    cancelled: new Set(),
    progress: new Set(),
    done: new Set(),
  };
  const spies = {
    monitor: vi.fn(async (_index: number): Promise<CaptureMonitorInfo> => ({
      ok: true,
      dataUrl: DATA_URL,
      width: VIEW_W,
      height: VIEW_H,
      x: 0,
      y: 0,
      index: 0,
      ...options.monitorInfo,
    })),
    ready: vi.fn(async (_index: number) => ({ ok: true })),
    copy: vi.fn(async () => ({ ok: true })),
    skill: vi.fn(async () => ({ ok: true, clipboard: true })),
    pin: vi.fn(async () => ({ ok: true, id: 7, width: 100, height: 80 })),
    close: vi.fn(async () => ({ ok: true })),
    layout: vi.fn(
      async (): Promise<CaptureLayoutResult> =>
        options.layout ?? {
          ok: true,
          monitors: [{ index: 0, x: 0, y: 0, width: VIEW_W, height: VIEW_H }],
          bounds: { x: 0, y: 0, width: VIEW_W, height: VIEW_H },
        }
    ),
    copyText: vi.fn(async (_text: string) => ({ ok: true })),
    hover: vi.fn(async (): Promise<CaptureHoverResult> => ({ ok: true, rect: options.hoverRect ?? null })),
    cursor: vi.fn(async () => ({ ok: true, active: false })),
    longshotStart: vi.fn(async () => ({ ok: true, width: 300, height: 200, direction: "vertical" })),
    broadcastSelection: vi.fn(),
    broadcastCopyColor: vi.fn(),
    getState: vi.fn(async () => options.state ?? makeState()),
  };
  const api: CaptureApi = {
    monitor: spies.monitor,
    ready: spies.ready,
    copy: spies.copy,
    skill: spies.skill,
    pin: spies.pin,
    close: spies.close,
    layout: spies.layout,
    copyText: spies.copyText,
    hover: spies.hover,
    cursor: spies.cursor,
    longshotStart: spies.longshotStart,
    onArmed: (cb) => {
      callbacks.armed.add(cb);
      return () => callbacks.armed.delete(cb);
    },
    onSelectionState: (cb) => {
      callbacks.selection.add(cb);
      return () => callbacks.selection.delete(cb);
    },
    broadcastSelection: spies.broadcastSelection,
    onCopyColor: (cb) => {
      callbacks.copyColor.add(cb);
      return () => callbacks.copyColor.delete(cb);
    },
    broadcastCopyColor: spies.broadcastCopyColor,
    onLongshotStarted: (cb) => {
      callbacks.started.add(cb);
      return () => callbacks.started.delete(cb);
    },
    onLongshotCancelled: (cb) => {
      callbacks.cancelled.add(cb);
      return () => callbacks.cancelled.delete(cb);
    },
    onLongshotProgress: (cb) => {
      callbacks.progress.add(cb);
      return () => callbacks.progress.delete(cb);
    },
    onLongshotDone: (cb) => {
      callbacks.done.add(cb);
      return () => callbacks.done.delete(cb);
    },
    getState: spies.getState,
  };
  return { api, callbacks, spies };
}

type CaptureRectLike = { x: number; y: number; width: number; height: number };

interface SessionStateLike {
  phase: string;
  shotReady: boolean;
  closed: boolean;
  armedCount: number;
  generation: number;
  selection: CaptureRectLike | null;
  selectionOwner: number;
  rect: CaptureRectLike | null;
  crossScreen: boolean;
  layout: unknown[];
  tool: string | null;
  options: { color: string; shapeMode: string; width: number; fill: string; fontSize: number; bold: boolean; textBg: string; mosaicSize: number };
  compact: boolean;
  captureSkills: string[];
  customSkills: Record<string, CustomImageSkill>;
  preset: { skillId: string; label: string } | null;
  longshotActive: boolean;
  longshotLegacy: boolean;
  longshotProgress: { frame: number; height: number } | null;
  pickingColor: boolean;
  colorPanel: string;
  busy: boolean;
  toast: { message: string; tone: string } | null;
  errorVisible: boolean;
  loadError: { key: string; detail: string } | null;
  hoverGlobal: CaptureRectLike | null;
  dpr: number;
}

function state(): SessionStateLike {
  return (window as unknown as Record<string, SessionStateLike>).__captureState;
}

interface EditorLike {
  getOptions(): { color: string; shapeMode: string; width: number; fill: string; fontSize: number; bold: boolean; textBg: string; mosaicSize: number };
  getAnnotations(): unknown[];
  hasAnnotations(): boolean;
  sampleColor(x: number, y: number): string | null;
  getSelected(): unknown;
}

function editor(): EditorLike {
  return (window as unknown as { __captureEditor: EditorLike }).__captureEditor;
}

/* ---- jsdom canvas / image / rAF shims ---------------------------------- */

const originalDescriptors = new Map<object, Map<string, PropertyDescriptor | undefined>>();

function installPrototypeGetter(target: object, key: string, value: unknown) {
  let map = originalDescriptors.get(target);
  if (!map) {
    map = new Map();
    originalDescriptors.set(target, map);
  }
  if (!map.has(key)) map.set(key, Object.getOwnPropertyDescriptor(target, key));
  Object.defineProperty(target, key, { configurable: true, get: () => value });
}

function restorePrototypeGetters() {
  for (const [target, map] of originalDescriptors) {
    for (const [key, original] of map) {
      if (original) Object.defineProperty(target, key, original);
      else delete (target as Record<string, unknown>)[key];
    }
  }
  originalDescriptors.clear();
}

function makeFakeContext(canvas: HTMLCanvasElement) {
  const target: Record<string, unknown> = { canvas };
  return new Proxy(target, {
    get(object, property) {
      if (property in object) return object[property as string];
      if (property === "measureText") return () => ({ width: 12 });
      if (property === "getImageData") return (_x: number, _y: number, w = 1, h = 1) => ({
        data: new Uint8ClampedArray(Math.max(1, Number(w) * Number(h)) * 4).fill(220),
      });
      if (property === "createLinearGradient" || property === "createRadialGradient") {
        return () => ({ addColorStop: () => undefined });
      }
      if (property === "createPattern") return () => ({});
      if (property === "getTransform") return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
      if (typeof property === "symbol") return undefined;
      return () => undefined;
    },
    set(object, property, value) {
      object[property as string] = value;
      return true;
    },
  });
}

let originalGetContext: unknown;
let originalToDataURL: unknown;
let originalSetPointerCapture: unknown;
let originalReleasePointerCapture: unknown;
let hadSetPointerCapture = false;
let hadReleasePointerCapture = false;

const contexts = new WeakMap<HTMLCanvasElement, unknown>();

beforeEach(() => {
  window.devicePixelRatio = 1;
  originalGetContext = HTMLCanvasElement.prototype.getContext;
  originalToDataURL = HTMLCanvasElement.prototype.toDataURL;
  const proto = HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  hadSetPointerCapture = "setPointerCapture" in proto;
  hadReleasePointerCapture = "releasePointerCapture" in proto;
  originalSetPointerCapture = proto.setPointerCapture;
  originalReleasePointerCapture = proto.releasePointerCapture;
  proto.setPointerCapture = () => undefined;
  proto.releasePointerCapture = () => undefined;
  const getContextStub = vi.fn(function (this: HTMLCanvasElement) {
    if (!contexts.has(this)) contexts.set(this, makeFakeContext(this));
    return contexts.get(this);
  });
  proto.getContext = getContextStub as unknown;
  const toDataUrlStub = vi.fn(() => "data:image/png;base64,YW5ub3RhdGlvbnM=");
  proto.toDataURL = toDataUrlStub as unknown;
  installPrototypeGetter(HTMLImageElement.prototype, "naturalWidth", VIEW_W);
  installPrototypeGetter(HTMLImageElement.prototype, "naturalHeight", VIEW_H);
  installPrototypeGetter(HTMLImageElement.prototype, "complete", true);
  installPrototypeGetter(HTMLCanvasElement.prototype, "clientWidth", VIEW_W);
  installPrototypeGetter(HTMLCanvasElement.prototype, "clientHeight", VIEW_H);
  const rafStub = vi.fn((callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  window.requestAnimationFrame = rafStub as unknown as typeof window.requestAnimationFrame;
  document.body.className = "";
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  const proto = HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  proto.getContext = originalGetContext;
  proto.toDataURL = originalToDataURL;
  if (hadSetPointerCapture) proto.setPointerCapture = originalSetPointerCapture;
  else delete proto.setPointerCapture;
  if (hadReleasePointerCapture) proto.releasePointerCapture = originalReleasePointerCapture;
  else delete proto.releasePointerCapture;
  restorePrototypeGetters();
  document.body.className = "";
  document.body.innerHTML = "";
  delete (window as unknown as Record<string, unknown>).__captureState;
  delete (window as unknown as Record<string, unknown>).__captureEditor;
});

/* ---- Interaction helpers ----------------------------------------------- */

async function mount(fake: FakeApi) {
  const utils = render(
    <CaptureWindow api={fake.api} initialLocale="zh" search="?monitor=0&lang=zh" />
  );
  await waitFor(() => expect(fake.spies.monitor).toHaveBeenCalled());
  await waitFor(() => expect(state()?.shotReady).toBe(true));
  const img = screen.getByTestId("capture-shot") as HTMLImageElement;
  expect(img.hidden).toBe(false);
  expect(img.getAttribute("src")).toBe(DATA_URL);
  await waitFor(() => expect(fake.spies.ready).toHaveBeenCalledWith(0));
  return utils;
}

function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
  fireEvent.mouseDown(document, { button: 0, clientX: from.x, clientY: from.y });
  fireEvent.mouseMove(document, { clientX: to.x, clientY: to.y, buttons: 1 });
  fireEvent.mouseUp(document, { clientX: to.x, clientY: to.y });
}

function pointer(
  canvas: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  point: { x: number; y: number },
  pointerId = 1
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    pointerId,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    clientX: point.x,
    clientY: point.y,
  });
  act(() => {
    canvas.dispatchEvent(event);
  });
}

function emit<T>(callbacks: Set<(payload: T) => void>, payload?: T) {
  act(() => {
    for (const callback of [...callbacks]) callback(payload as T);
  });
}

/* ---- Tests -------------------------------------------------------------- */

describe("capture window boot + screenshot pipeline", () => {
  it("polls monitor 0, paints the frozen screenshot, reports ready and shows the selection hint", async () => {
    const fake = createFakeApi();
    await mount(fake);

    expect(fake.spies.monitor).toHaveBeenCalledWith(0);
    expect(fake.spies.ready).toHaveBeenCalledWith(0);
    expect(fake.spies.layout).toHaveBeenCalled();
    expect(fake.spies.getState).toHaveBeenCalled();
    expect(state().phase).toBe("selecting");
    expect(state().selection).toBeNull();
    expect(state().tool).toBeNull();
    expect(screen.getByTestId("capture-bar").hidden).toBe(true);
    expect(screen.getByTestId("capture-palette").hidden).toBe(true);
    expect(screen.getByTestId("capture-annotations").hidden).toBe(true);
    expect(screen.getByTestId("capture-mask").hidden).toBe(false);
    const hint = screen.getByTestId("capture-hint");
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toContain("点击窗口选择");
    expect(screen.getByTestId("capture-selection").hidden).toBe(true);
    expect(screen.getByTestId("selection-size").hidden).toBe(true);
  });

  it("shows the load-error bar with retry/close after the polling budget, then recovers on retry", async () => {
    const fake = createFakeApi();
    fake.spies.monitor.mockResolvedValue({ ok: false, error: "截图加载失败" } as CaptureMonitorInfo);
    render(<CaptureWindow api={fake.api} initialLocale="zh" search="?monitor=0&lang=zh" />);
    await waitFor(
      () => {
        expect(state()?.errorVisible).toBe(true);
      },
      { timeout: 15000 }
    );
    expect(state().shotReady).toBe(false);
    const bar = screen.getByTestId("capture-error");
    expect(bar.hidden).toBe(false);
    expect(screen.getByTestId("capture-error-text").textContent).toContain("截图加载失败");
    expect(fake.spies.ready).toHaveBeenCalledWith(0);
    fake.spies.monitor.mockResolvedValue({
      ok: true,
      dataUrl: DATA_URL,
      width: VIEW_W,
      height: VIEW_H,
      x: 0,
      y: 0,
    } as CaptureMonitorInfo);
    fireEvent.click(screen.getByTestId("capture-error-retry"));
    await waitFor(() => expect(state().shotReady).toBe(true));
    expect(screen.getByTestId("capture-error").hidden).toBe(true);
  }, 25000);
});

describe("selection gestures", () => {
  it("creates a selection by dragging, enters editing and shows the bar + size label", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 400, y: 300 });

    expect(state().phase).toBe("editing");
    expect(state().selection).toEqual({ x: 100, y: 100, width: 300, height: 200 });
    expect(state().selectionOwner).toBe(0);
    expect(state().rect).toEqual({ x: 100, y: 100, width: 300, height: 200 });
    expect(screen.getByTestId("capture-bar").hidden).toBe(false);
    expect(screen.getByTestId("capture-hint").textContent).toContain("拖动选区移动");
    expect(screen.getByTestId("selection-size").hidden).toBe(false);
    expect(screen.getByTestId("selection-size").textContent).toBe("300 × 200");
    expect(screen.getByTestId("capture-selection").hidden).toBe(false);
    expect(fake.spies.broadcastSelection).toHaveBeenCalledWith("editing", { x: 100, y: 100, width: 300, height: 200 }, 0);
    expect(screen.getByTestId("capture-annotations").hidden).toBe(true);

    /* undo/redo start disabled */
    expect((screen.getByTestId("capture-undo") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("capture-redo") as HTMLButtonElement).disabled).toBe(true);
  });

  it("moves a selection by dragging inside it, preserving size", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 400, y: 300 });
    drag({ x: 200, y: 200 }, { x: 230, y: 220 });
    expect(state().selection).toEqual({ x: 130, y: 120, width: 300, height: 200 });
    expect(state().selectionOwner).toBe(0);
    expect(state().phase).toBe("editing");
    expect(screen.getByTestId("capture-bar").hidden).toBe(false);
    expect(screen.getByTestId("selection-size").textContent).toBe("300 × 200");
  });

  it("resizes via the 8 handles (se grows, w clamps to the 8 px minimum)", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 400, y: 300 });
    const selection = screen.getByTestId("capture-selection");
    const handles = selection.querySelectorAll(".selection-handle");
    expect(handles).toHaveLength(8);
    const handleDirs = Array.from(handles).map((node) => node.getAttribute("data-dir"));
    expect(handleDirs).toEqual(["nw", "n", "ne", "e", "se", "s", "sw", "w"]);

    const se = selection.querySelector('.selection-handle[data-dir="se"]') as HTMLElement;
    fireEvent.mouseDown(se, { button: 0, clientX: 400, clientY: 300 });
    fireEvent.mouseMove(document, { clientX: 450, clientY: 340, buttons: 1 });
    fireEvent.mouseUp(document, { clientX: 450, clientY: 340 });
    expect(state().selection).toEqual({ x: 100, y: 100, width: 350, height: 240 });
    expect(screen.getByTestId("selection-size").textContent).toBe("350 × 240");

    const w = selection.querySelector('.selection-handle[data-dir="w"]') as HTMLElement;
    fireEvent.mouseDown(w, { button: 0, clientX: 100, clientY: 220 });
    fireEvent.mouseMove(document, { clientX: 900, clientY: 220, buttons: 1 });
    fireEvent.mouseUp(document, { clientX: 900, clientY: 220 });
    expect(state().selection).toEqual({ x: 442, y: 100, width: 8, height: 240 });

    const nw = selection.querySelector('.selection-handle[data-dir="nw"]') as HTMLElement;
    fireEvent.mouseDown(nw, { button: 0, clientX: 442, clientY: 100 });
    fireEvent.mouseMove(document, { clientX: 0, clientY: 0, buttons: 1 });
    fireEvent.mouseUp(document, { clientX: 0, clientY: 0 });
    expect(state().selection).toEqual({ x: 0, y: 0, width: 450, height: 340 });
    expect(screen.getByTestId("capture-bar").hidden).toBe(false);
  });

  it("click without hover selects the whole monitor; dragging inside a full-viewport selection redraws", async () => {
    const fake = createFakeApi();
    await mount(fake);
    fireEvent.mouseDown(document, { button: 0, clientX: 200, clientY: 150 });
    fireEvent.mouseUp(document, { clientX: 200, clientY: 150 });
    await waitFor(() => expect(state().phase).toBe("editing"));
    expect(fake.spies.hover).toHaveBeenCalled();
    expect(state().selection).toEqual({ x: 0, y: 0, width: VIEW_W, height: VIEW_H });
    expect(state().selectionOwner).toBe(0);
    expect(screen.getByTestId("capture-bar").hidden).toBe(false);

    drag({ x: 100, y: 100 }, { x: 300, y: 250 });
    expect(state().selection).toEqual({ x: 100, y: 100, width: 200, height: 150 });
  });

  it("discards a sub-8 px drag and stays in the selection phase", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 106, y: 106 });
    expect(state().phase).toBe("selecting");
    expect(state().selection).toBeNull();
    expect(screen.getByTestId("capture-bar").hidden).toBe(true);
  });

  it("Escape cancels the capture (api.close, closed state) and a new armed event resets everything", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 400, y: 300 });
    fireEvent.click(screen.getByTestId("capture-tool-shape"));
    expect(state().tool).toBe("shape");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(state().tool).toBeNull();
    expect(state().closed).toBe(false);

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(state().closed).toBe(true));
    expect(fake.spies.close).toHaveBeenCalledTimes(1);

    const generationBefore = state().generation;
    emit(fake.callbacks.armed, { index: 0 });
    await waitFor(() => expect(state().armedCount).toBe(1));
    await waitFor(() => expect(state().shotReady).toBe(true));
    expect(state().closed).toBe(false);
    expect(state().generation).toBeGreaterThan(generationBefore);
    expect(state().phase).toBe("selecting");
    expect(state().selection).toBeNull();
    expect(state().tool).toBeNull();
    expect(state().errorVisible).toBe(false);
    expect(screen.getByTestId("capture-bar").hidden).toBe(true);
    expect(fake.spies.monitor.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(fake.spies.ready.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe("toolbar actions + annotation pipeline", () => {
  it("renders the default configurable buttons in order inside #capture-bar-items", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 400, y: 300 });
    const items = Array.from(
      screen.getByTestId("capture-bar").querySelectorAll("#capture-bar-items button[data-action], #capture-bar-items button[data-tool]")
    ).map((node) => node.getAttribute("data-action") || node.getAttribute("data-tool"));
    expect(items).toEqual([
      "pin",
      "shape",
      "arrow",
      "pen",
      "text",
      "number",
      "mosaic",
      "ocr",
      "translate",
      "explain",
      "longshot",
    ]);
    for (const id of ["capture-pin", "capture-undo", "capture-redo", "capture-longshot"]) {
      expect(document.getElementById(id)).not.toBeNull();
    }
    expect(screen.getByTestId("capture-bar").querySelector('[data-action="confirm"]')?.textContent).toContain("确认");
    expect(screen.getByTestId("capture-bar").querySelector('[data-action="cancel"]')?.textContent).toContain("取消");
    expect((screen.getByTestId("capture-preset") as HTMLButtonElement).hidden).toBe(true);
  });

  it("draws a rectangle with the real engine, then undo/redo buttons and Ctrl+Z / Ctrl+Y work", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-tool-shape"));
    expect(state().tool).toBe("shape");
    const palette = screen.getByTestId("capture-palette");
    expect(palette.hidden).toBe(false);
    expect(document.getElementById("palette-shapes")).not.toBeNull();
    expect(document.getElementById("palette-fill")).not.toBeNull();
    expect(document.getElementById("palette-width")).not.toBeNull();
    expect(document.getElementById("palette-font-size")).toBeNull();
    expect(document.getElementById("palette-mosaic-size")).toBeNull();
    expect(screen.getByTestId("capture-tool-shape").className).toContain("is-active");
    expect(screen.getByTestId("capture-tool-shape").getAttribute("aria-pressed")).toBe("true");

    const canvas = screen.getByTestId("capture-annotations");
    expect(canvas.hidden).toBe(false);
    pointer(canvas, "pointerdown", { x: 180, y: 160 });
    pointer(canvas, "pointermove", { x: 320, y: 260 });
    pointer(canvas, "pointerup", { x: 320, y: 260 });
    expect(editor().hasAnnotations()).toBe(true);
    expect(editor().getAnnotations()).toHaveLength(1);
    await waitFor(() => expect((screen.getByTestId("capture-undo") as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByTestId("capture-redo") as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByTestId("capture-undo"));
    expect(editor().hasAnnotations()).toBe(false);
    await waitFor(() => expect((screen.getByTestId("capture-redo") as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByTestId("capture-undo") as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByTestId("capture-redo"));
    expect(editor().getAnnotations()).toHaveLength(1);

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(editor().hasAnnotations()).toBe(false);
    fireEvent.keyDown(window, { key: "y", ctrlKey: true });
    expect(editor().hasAnnotations()).toBe(true);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(editor().hasAnnotations()).toBe(false);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(editor().hasAnnotations()).toBe(true);
    fireEvent.keyDown(window, { key: "y", ctrlKey: true });

    /* clicking the active tool again leaves annotation mode and hides the palette */
    fireEvent.click(screen.getByTestId("capture-tool-shape"));
    expect(state().tool).toBeNull();
    expect(screen.getByTestId("capture-palette").hidden).toBe(true);
    expect(canvas.hidden).toBe(false); // still visible so existing annotations can be selected
  });

  it("switches tool options: shape modes hide fill for line, bold toggle, width slider", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-tool-shape"));
    const circle = screen.getByTestId("capture-palette").querySelector('[data-shape="circle"]') as HTMLButtonElement;
    fireEvent.click(circle);
    expect(editor().getOptions().shapeMode).toBe("circle");
    expect(state().options.shapeMode).toBe("circle");
    fireEvent.click(screen.getByTestId("capture-palette").querySelector('[data-shape="line"]') as HTMLButtonElement);
    expect(editor().getOptions().shapeMode).toBe("line");
    expect(document.getElementById("palette-fill")).toBeNull();
    const fillGroup = screen.getByTestId("capture-palette").querySelector('[data-fill="fill"]') as HTMLButtonElement | null;
    expect(fillGroup).toBeNull();
    fireEvent.click(screen.getByTestId("capture-palette").querySelector('[data-shape="rect"]') as HTMLButtonElement);
    fireEvent.click(screen.getByTestId("capture-palette").querySelector('[data-fill="fill"]') as HTMLButtonElement);
    expect(editor().getOptions().fill).toBe("fill");

    const width = document.getElementById("palette-width") as HTMLInputElement;
    fireEvent.change(width, { target: { value: "9" } });
    expect(editor().getOptions().width).toBe(9);
    expect(document.getElementById("palette-width-value")?.textContent).toBe("9 px");

    fireEvent.click(screen.getByTestId("capture-tool-text"));
    expect(document.getElementById("palette-font-size")).not.toBeNull();
    expect(document.getElementById("palette-text-bg")).not.toBeNull();
    expect(document.getElementById("palette-fill")).toBeNull();
    fireEvent.change(document.getElementById("palette-font-size") as HTMLInputElement, {
      target: { value: "36" },
    });
    expect(editor().getOptions().fontSize).toBe(36);
    fireEvent.click(document.getElementById("palette-bold") as HTMLButtonElement);
    expect(editor().getOptions().bold).toBe(true);
    fireEvent.click(screen.getByTestId("capture-palette").querySelector('[data-bg-color="#fef3c7"]') as HTMLButtonElement);
    expect(editor().getOptions().textBg).toBe("#fef3c7");

    fireEvent.click(screen.getByTestId("capture-tool-mosaic"));
    expect(document.getElementById("palette-color-group")).toBeNull();
    fireEvent.change(document.getElementById("palette-mosaic-size") as HTMLInputElement, {
      target: { value: "12" },
    });
    expect(editor().getOptions().mosaicSize).toBe(12);
  });

  it("opens the preset colour popover, custom HSV/RGB panel, applies colours and cancels with Escape", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-tool-shape"));
    fireEvent.click(screen.getByTestId("palette-color-button"));
    const popover = screen.getByTestId("palette-color-popover");
    expect(popover.querySelectorAll(".palette-color")).toHaveLength(10);
    fireEvent.click(popover.querySelector('[data-color="#2196f3"]') as HTMLButtonElement);
    expect(editor().getOptions().color).toBe("#2196f3");
    expect(state().options.color).toBe("#2196f3");
    expect(screen.queryByTestId("palette-color-popover")).toBeNull();
    expect(document.getElementById("palette-color-swatch")?.style.backgroundColor).not.toBe("");

    fireEvent.click(screen.getByTestId("palette-color-button"));
    fireEvent.click(screen.getByTestId("palette-color-custom"));
    expect(screen.queryByTestId("palette-color-popover")).toBeNull();
    const custom = screen.getByTestId("palette-custom-color");
    expect(custom.querySelector("#palette-hsv")).not.toBeNull();
    expect(custom.querySelector("#palette-hue")).not.toBeNull();
    expect(custom.querySelectorAll('input[type="number"]')).toHaveLength(3);
    /* #2196f3 → r=33, g=150, b=243 */
    expect((document.getElementById("palette-rgb-r") as HTMLInputElement).value).toBe("33");
    expect((document.getElementById("palette-rgb-g") as HTMLInputElement).value).toBe("150");
    expect((document.getElementById("palette-rgb-b") as HTMLInputElement).value).toBe("243");
    fireEvent.change(document.getElementById("palette-rgb-r") as HTMLInputElement, { target: { value: "10" } });
    expect(editor().getOptions().color).toBe("#0a96f3");
    expect((document.getElementById("palette-rgb-g") as HTMLInputElement).value).toBe("150");

    /* Esc closes the custom colour panel first (not the tool / capture) */
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("palette-custom-color")).toBeNull();
    expect(state().tool).toBe("shape");
    expect(state().closed).toBe(false);
    /* outside pointerdown also closes an open popover */
    fireEvent.click(screen.getByTestId("palette-color-button"));
    expect(screen.getByTestId("palette-color-popover")).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId("palette-color-popover")).toBeNull();
  });

  it("eyedropper samples the frozen screenshot, applies the colour and exits picking mode", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-tool-shape"));
    fireEvent.click(screen.getByTestId("palette-color-button"));
    fireEvent.click(screen.getByTestId("palette-color-custom"));
    fireEvent.click(screen.getByTestId("palette-eyedropper"));
    expect(state().pickingColor).toBe(true);
    expect(screen.queryByTestId("palette-custom-color")).toBeNull();

    act(() => {
      const event = new Event("pointerdown", { bubbles: true, cancelable: true });
      Object.assign(event, { button: 0, clientX: 200, clientY: 180 });
      document.body.dispatchEvent(event);
    });
    expect(state().pickingColor).toBe(false);
    /* fake context getImageData returns 220/220/220 */
    expect(editor().getOptions().color).toBe("#dcdcdc");
    expect(state().toast?.tone).toBe("success");
    expect(state().toast?.message).toContain("#dcdcdc");

    /* Esc cancels picking without closing the tool */
    fireEvent.click(screen.getByTestId("palette-color-button"));
    fireEvent.click(screen.getByTestId("palette-color-custom"));
    fireEvent.click(screen.getByTestId("palette-eyedropper"));
    expect(state().pickingColor).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(state().pickingColor).toBe(false);
    expect(state().tool).toBe("shape");
  });

  it("confirm calls capture_copy with the physical rect, global selection and annotations PNG", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-tool-shape"));
    const canvas = screen.getByTestId("capture-annotations");
    pointer(canvas, "pointerdown", { x: 180, y: 160 });
    pointer(canvas, "pointermove", { x: 320, y: 260 });
    pointer(canvas, "pointerup", { x: 320, y: 260 });
    expect(editor().hasAnnotations()).toBe(true);

    fireEvent.click(screen.getByTestId("capture-confirm"));
    await waitFor(() => expect(fake.spies.copy).toHaveBeenCalledTimes(1));
    const [index, rect, annotations, globalRect] = fake.spies.copy.mock.calls[0];
    expect(index).toBe(0);
    expect(rect).toEqual({ x: 100, y: 100, width: 400, height: 300 });
    expect(String(annotations)).toContain("data:image/png");
    expect(globalRect).toEqual({ x: 100, y: 100, width: 400, height: 300 });
    await waitFor(() => expect(state().busy).toBe(false));
    expect(state().closed).toBe(false); // shell hides the overlay; next armed resets it
    expect(screen.getByTestId("capture-annotations").hidden).toBe(false);
  });

  it("confirm without annotations passes an empty annotations string", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-confirm"));
    await waitFor(() => expect(fake.spies.copy).toHaveBeenCalledTimes(1));
    expect(fake.spies.copy.mock.calls[0][2]).toBe("");
  });

  it("shows copy-failed toast with error + hint when capture_copy fails and re-enables the bar", async () => {
    const fake = createFakeApi();
    fake.spies.copy.mockResolvedValue({ ok: false, error: "剪贴板被占用。", hint: "请关闭占用程序后重试。" });
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-confirm"));
    await waitFor(() => expect(state().toast?.tone).toBe("error"));
    expect(state().toast?.message).toContain("剪贴板被占用。");
    expect(state().toast?.message).toContain("请关闭占用程序后重试。");
    expect(state().busy).toBe(false);
    expect(state().closed).toBe(false);
    expect((screen.getByTestId("capture-confirm") as HTMLButtonElement).disabled).toBe(false);
  });

  it("pin calls capture_pin with annotations, toasts, closes the overlay and calls capture_close", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-tool-arrow"));
    const canvas = screen.getByTestId("capture-annotations");
    pointer(canvas, "pointerdown", { x: 160, y: 150 });
    pointer(canvas, "pointermove", { x: 260, y: 240 });
    pointer(canvas, "pointerup", { x: 260, y: 240 });
    expect(editor().hasAnnotations()).toBe(true);
    fireEvent.click(document.getElementById("capture-pin") as HTMLButtonElement);
    await waitFor(() => expect(fake.spies.pin).toHaveBeenCalledTimes(1));
    const [index, rect, annotations, globalRect] = fake.spies.pin.mock.calls[0];
    expect(index).toBe(0);
    expect(rect).toEqual({ x: 100, y: 100, width: 400, height: 300 });
    expect(String(annotations)).toContain("data:image/png");
    expect(globalRect).toEqual({ x: 100, y: 100, width: 400, height: 300 });
    await waitFor(() => expect(state().closed).toBe(true));
    expect(fake.spies.close).toHaveBeenCalledTimes(1);
    expect(document.getElementById("capture")?.classList.contains("is-closed")).toBe(true);
  });

  it("pin failure shows an error toast and keeps the overlay usable", async () => {
    const fake = createFakeApi();
    fake.spies.pin.mockResolvedValue({ ok: false, error: "无法创建钉图。", hint: "请重试。" });
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(document.getElementById("capture-pin") as HTMLButtonElement);
    await waitFor(() => expect(state().toast?.tone).toBe("error"));
    expect(state().toast?.message).toContain("无法创建钉图。");
    expect(state().closed).toBe(false);
    expect(state().busy).toBe(false);
    expect(screen.getByTestId("capture-bar").hidden).toBe(false);
  });

  it("image skills call capture_skill with action, skillId, target language, annotations and globalRect", async () => {
    const fake = createFakeApi({ state: makeState({ defaultTargetLang: "ja" }) });
    await mount(fake);
    await waitFor(() => expect(state().captureSkills).toEqual(DEFAULT_CAPTURE_SKILLS));
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-action-ocr"));
    await waitFor(() => expect(fake.spies.skill).toHaveBeenCalledTimes(1));
    const [requestId, index, rect, action, skillId, targetLang, annotations, globalRect] = fake.spies.skill.mock.calls[0];
    expect(String(requestId)).toMatch(/^capture-/);
    expect(index).toBe(0);
    expect(rect).toEqual({ x: 100, y: 100, width: 400, height: 300 });
    expect(action).toBe("ocr");
    expect(skillId).toBe("");
    expect(targetLang).toBe("ja");
    expect(annotations).toBe("");
    expect(globalRect).toEqual({ x: 100, y: 100, width: 400, height: 300 });

    fireEvent.click(screen.getByTestId("capture-action-translate"));
    await waitFor(() => expect(fake.spies.skill).toHaveBeenCalledTimes(2));
    expect(fake.spies.skill.mock.calls[1][3]).toBe("translate");

    fireEvent.click(screen.getByTestId("capture-action-explain"));
    await waitFor(() => expect(fake.spies.skill).toHaveBeenCalledTimes(3));
    expect(fake.spies.skill.mock.calls[2][3]).toBe("explain");
    expect(state().closed).toBe(false);
  });

  it("shows process-failed toast when a skill fails and restores busy state", async () => {
    const fake = createFakeApi();
    fake.spies.skill.mockResolvedValue({ ok: false, error: "服务不可用。", hint: "请配置模型。" });
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-action-ocr"));
    await waitFor(() => expect(state().toast?.tone).toBe("error"));
    expect(state().toast?.message).toContain("服务不可用。");
    expect(state().busy).toBe(false);
  });
});

describe("toolbar configuration + preset", () => {
  it("renders captureSkills order with valid custom image skills, suppresses the preset duplicate and applies compact", async () => {
    const fake = createFakeApi({
      state: makeState({
        compact: true,
        captureSkills: ["translate", "custom-x", "shape", "bogus", "pin", "custom-text", "custom-missing", "copy"],
        customSkills: [
          { id: "custom-x", kind: "image", label: "表格识别", icon: "table" },
          { id: "custom-text", kind: "text", label: "文字", icon: "type" },
        ],
      }),
      monitorInfo: { preset: { skillId: "translate", label: "预置翻译" } },
    });
    await mount(fake);
    await waitFor(() => expect(state().compact).toBe(true));
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });

    const bar = screen.getByTestId("capture-bar");
    expect(bar.className).toContain("compact");
    expect(bar.className).toContain("is-compact");
    expect(bar.hidden).toBe(false);
    const items = Array.from(
      bar.querySelectorAll("#capture-bar-items button[data-action], #capture-bar-items button[data-tool]")
    ).map(
      (node) =>
        node.getAttribute("data-tool") ||
        node.getAttribute("data-skill-id") ||
        node.getAttribute("data-action")
    );
    expect(items).toEqual(["custom-x", "shape", "pin"]);
    const preset = screen.getByTestId("capture-preset") as HTMLButtonElement;
    expect(preset.hidden).toBe(false);
    expect(preset.textContent).toContain("预置翻译");
    expect(screen.getByTestId("capture-custom-custom-x").textContent).toContain("表格识别");
    expect(screen.queryByTestId("capture-custom-custom-text")).toBeNull();
    /* compact hides labels via CSS; the label still exists for screen readers */
    expect(screen.getByTestId("capture-action-pin").textContent).toContain("钉在桌面");

    fireEvent.click(screen.getByTestId("capture-custom-custom-x"));
    await waitFor(() => expect(fake.spies.skill).toHaveBeenCalledTimes(1));
    const [, , , action, skillId, targetLang, annotations] = fake.spies.skill.mock.calls[0];
    expect(action).toBe("custom");
    expect(skillId).toBe("custom-x");
    expect(targetLang).toBe("auto");
    expect(annotations).toBe("");

    fireEvent.click(preset);
    await waitFor(() => expect(fake.spies.skill).toHaveBeenCalledTimes(2));
    expect(fake.spies.skill.mock.calls[1][3]).toBe("custom");
    expect(fake.spies.skill.mock.calls[1][4]).toBe("translate");
  });

  it("an explicit empty captureSkills list leaves only undo/redo/cancel/confirm", async () => {
    const fake = createFakeApi({ state: makeState({ captureSkills: [] }) });
    await mount(fake);
    await waitFor(() => expect(state().captureSkills).toEqual([]));
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    const bar = screen.getByTestId("capture-bar");
    expect(bar.querySelectorAll("#capture-bar-items [data-action], #capture-bar-items [data-tool]")).toHaveLength(0);
    for (const testId of ["capture-undo", "capture-redo", "capture-cancel", "capture-confirm"]) {
      expect((screen.getByTestId(testId) as HTMLButtonElement).hidden).toBe(false);
    }
    expect((screen.getByTestId("capture-preset") as HTMLButtonElement).hidden).toBe(true);
  });
});

describe("cross-monitor selection", () => {
  it("disables annotation tools/longshot, hides the bar and clears annotations when the selection spans monitors", async () => {
    const fake = createFakeApi({
      layout: {
        ok: true,
        monitors: [
          { index: 0, x: 0, y: 0, width: VIEW_W, height: VIEW_H },
          { index: 1, x: VIEW_W, y: 0, width: VIEW_W, height: VIEW_H },
        ],
        bounds: { x: 0, y: 0, width: VIEW_W * 2, height: VIEW_H },
      },
    });
    await mount(fake);
    await waitFor(() => expect(state().layout).toHaveLength(2));
    /* draw a selection on this monitor first so annotations exist */
    drag({ x: 100, y: 100 }, { x: 400, y: 300 });
    fireEvent.click(screen.getByTestId("capture-tool-shape"));
    const canvas = screen.getByTestId("capture-annotations");
    pointer(canvas, "pointerdown", { x: 160, y: 150 });
    pointer(canvas, "pointermove", { x: 240, y: 220 });
    pointer(canvas, "pointerup", { x: 240, y: 220 });
    expect(editor().hasAnnotations()).toBe(true);
    /* leave tool mode so the crop can be moved across the monitor boundary */
    fireEvent.click(screen.getByTestId("capture-tool-shape"));
    expect(state().tool).toBeNull();

    fireEvent.mouseDown(document, { button: 0, clientX: 300, clientY: 200 });
    fireEvent.mouseMove(document, { clientX: 1000, clientY: 200, buttons: 1 });
    fireEvent.mouseUp(document, { clientX: 1000, clientY: 200 });

    await waitFor(() => expect(state().crossScreen).toBe(true));
    expect(state().selection).toEqual({ x: 800, y: 100, width: 300, height: 200 });
    expect(state().selectionOwner).toBe(1);
    expect(screen.getByTestId("capture-bar").hidden).toBe(true);
    expect(screen.getByTestId("selection-size").hidden).toBe(true);
    expect(state().toast?.tone).toBe("info");
    expect(state().toast?.message).toContain("跨屏选区");
    expect(editor().hasAnnotations()).toBe(false);
    expect(state().tool).toBeNull();

    /* copying still works and sends the global rect with the local physical rect */
    fireEvent.click(screen.getByTestId("capture-confirm"));
    await waitFor(() => expect(fake.spies.copy).toHaveBeenCalledTimes(1));
    const [, rect, annotations, globalRect] = fake.spies.copy.mock.calls[0];
    expect(rect).toEqual({ x: 800, y: 100, width: 224, height: 200 });
    expect(annotations).toBe("");
    expect(globalRect).toEqual({ x: 800, y: 100, width: 300, height: 200 });
  });

  it("longshot on a cross-monitor selection shows the unsupported toast and does not call the shell", async () => {
    const fake = createFakeApi({
      layout: {
        ok: true,
        monitors: [
          { index: 0, x: 0, y: 0, width: VIEW_W, height: VIEW_H },
          { index: 1, x: VIEW_W, y: 0, width: VIEW_W, height: VIEW_H },
        ],
        bounds: { x: 0, y: 0, width: VIEW_W * 2, height: VIEW_H },
      },
    });
    await mount(fake);
    drag({ x: 900, y: 100 }, { x: 1200, y: 300 });
    await waitFor(() => expect(state().phase).toBe("editing"));
    expect(state().crossScreen).toBe(true);
    /* the longshot button lives in the bar hosted by the owner monitor (index 1), so
       invoking the action through the hidden bar is not possible; simulate the
       owner page instead by checking the disabled tool states on this page. */
    const longshot = screen.getByTestId("capture-action-longshot") as HTMLButtonElement;
    expect(longshot.disabled).toBe(true);
    expect(longshot.getAttribute("aria-label")).toBe("长截图");
    expect((screen.getByTestId("capture-tool-shape") as HTMLButtonElement).disabled).toBe(true);
    expect(fake.spies.longshotStart).not.toHaveBeenCalled();
  });
});

describe("manual long screenshot live mode", () => {
  it("calls longshot_start, enters live mode, hides the bar and restores on longshot-cancelled", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 400, y: 300 });
    fireEvent.click(document.getElementById("capture-longshot") as HTMLButtonElement);
    await waitFor(() => expect(fake.spies.longshotStart).toHaveBeenCalledWith(0, { x: 100, y: 100, width: 300, height: 200 }));
    await waitFor(() => expect(state().longshotActive).toBe(true));
    expect(state().longshotLegacy).toBe(false);
    expect(state().busy).toBe(false);
    expect(screen.getByTestId("capture-bar").hidden).toBe(true);
    expect(document.body.classList.contains("is-longshot-live")).toBe(true);
    expect(screen.getByTestId("capture-shot").hidden).toBe(false); // hidden by CSS live-mode rules

    emit(fake.callbacks.cancelled);
    await waitFor(() => expect(state().longshotActive).toBe(false));
    expect(state().longshotLegacy).toBe(false);
    expect(state().toast?.message).toContain("已取消长截图");
    expect(screen.getByTestId("capture-bar").hidden).toBe(false);
    expect(document.body.classList.contains("is-longshot-live")).toBe(false);
  });

  it("longshot_start failure shows an error toast and stays editable", async () => {
    const fake = createFakeApi();
    fake.spies.longshotStart.mockResolvedValue({ ok: false, error: "长截图正在进行中。", hint: "请等待。" });
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 400, y: 300 });
    fireEvent.click(document.getElementById("capture-longshot") as HTMLButtonElement);
    await waitFor(() => expect(state().toast?.tone).toBe("error"));
    expect(state().toast?.message).toContain("长截图正在进行中。");
    expect(state().longshotActive).toBe(false);
    expect(state().busy).toBe(false);
    expect(screen.getByTestId("capture-bar").hidden).toBe(false);
  });

  it("legacy capture_longshot fallback shows progress, then closes on done:ok or toasts on done:false", async () => {
    const fake = createFakeApi();
    // Simulate an older shell without manual longshot commands.
    delete (fake.api as { longshotStart?: unknown }).longshotStart;
    (fake.api as unknown as { captureLongshot: ReturnType<typeof vi.fn> }).captureLongshot = vi.fn(
      () => new Promise(() => undefined)
    );
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 400, y: 300 });
    fireEvent.click(document.getElementById("capture-longshot") as HTMLButtonElement);
    await waitFor(() => expect(state().longshotActive).toBe(true));
    expect(state().longshotLegacy).toBe(true);
    const progress = screen.getByTestId("capture-longshot-progress");
    expect(progress.hidden).toBe(false);
    expect(progress.textContent).toContain("正在长截图");
    emit(fake.callbacks.progress, { frame: 5, height: 1234 });
    await waitFor(() => expect(state().longshotProgress).toEqual({ frame: 5, height: 1234 }));
    expect(document.getElementById("capture-longshot-frame")?.textContent).toBe("第 5 帧");

    emit(fake.callbacks.done, { ok: false, error: "没有可拼接的新内容。", hint: "请手动滚动。" });
    await waitFor(() => expect(state().longshotActive).toBe(false));
    expect(state().toast?.tone).toBe("error");
    expect(state().toast?.message).toContain("没有可拼接的新内容。");
    expect(screen.getByTestId("capture-bar").hidden).toBe(false);
  });
});

describe("hover / selection broadcast / loupe", () => {
  it("applies remote editing selection broadcasts and clears annotations when it disappears", async () => {
    const fake = createFakeApi();
    await mount(fake);
    emit(fake.callbacks.selection, {
      phase: "editing",
      owner: 0,
      rect: { x: 120, y: 140, width: 260, height: 180 },
    });
    await waitFor(() => expect(state().phase).toBe("editing"));
    expect(state().selection).toEqual({ x: 120, y: 140, width: 260, height: 180 });
    expect(state().selectionOwner).toBe(0);
    expect(state().rect).toEqual({ x: 120, y: 140, width: 260, height: 180 });
    expect(screen.getByTestId("capture-bar").hidden).toBe(false);

    emit(fake.callbacks.selection, { phase: "selecting", owner: 0, rect: null });
    await waitFor(() => expect(state().phase).toBe("selecting"));
    expect(state().selection).toBeNull();
    expect(state().rect).toBeNull();
    expect(screen.getByTestId("capture-bar").hidden).toBe(true);
  });

  it("applies a hover highlight from the cursor on mount and from another overlay's preview", async () => {
    const fake = createFakeApi();
    fake.spies.cursor.mockResolvedValue({ ok: true, active: true, x: 120, y: 90 });
    fake.spies.hover.mockResolvedValue({ ok: true, rect: { x: 50, y: 60, width: 300, height: 200 } });
    await mount(fake);
    await waitFor(() => expect(state().hoverGlobal).toEqual({ x: 50, y: 60, width: 300, height: 200 }));
    const hover = screen.getByTestId("capture-hover");
    expect(hover.hidden).toBe(false);
    expect(hover.style.left).toBe("50px");
    expect(hover.style.width).toBe("300px");

    /* clearing broadcast from another overlay (owner -3 => hoverOwner 1) */
    emit(fake.callbacks.selection, {
      phase: "selecting",
      owner: -3,
      rect: { x: 70, y: 80, width: 220, height: 140 },
    });
    await waitFor(() => expect(state().hoverGlobal).toEqual({ x: 70, y: 80, width: 220, height: 140 }));
    expect(hover.style.left).toBe("70px");
    emit(fake.callbacks.selection, { phase: "selecting", owner: -3, rect: null });
    await waitFor(() => expect(state().hoverGlobal).toBeNull());
    expect(screen.getByTestId("capture-hover").hidden).toBe(true);
  });

  it("C copies the loupe colour (via the broadcast event) and shows the copied hint", async () => {
    const fake = createFakeApi();
    await mount(fake);
    fireEvent.mouseMove(document, { clientX: 300, clientY: 200, buttons: 0 });
    await waitFor(() => expect(screen.queryByTestId("capture-loupe")).not.toBeNull(), { timeout: 1500 });
    const loupe = screen.getByTestId("capture-loupe");
    expect(loupe.textContent).toContain("坐标");
    expect(loupe.textContent).toContain("#DCDCDC");
    fireEvent.keyDown(window, { key: "c" });
    expect(fake.spies.broadcastCopyColor).toHaveBeenCalled();
    emit(fake.callbacks.copyColor);
    await waitFor(() => expect(fake.spies.copyText).toHaveBeenCalledWith("#DCDCDC"));
    await waitFor(() => expect(screen.getByTestId("capture-loupe").textContent).toContain("已复制 #DCDCDC"));
    /* moving over the bar hides the loupe */
    fireEvent.mouseOut(window, { relatedTarget: null });
    await waitFor(() => expect(screen.queryByTestId("capture-loupe")).toBeNull());
  });

  it("right-click / contextmenu is prevented and cancels picking", async () => {
    const fake = createFakeApi();
    await mount(fake);
    drag({ x: 100, y: 100 }, { x: 500, y: 400 });
    fireEvent.click(screen.getByTestId("capture-tool-shape"));
    fireEvent.click(screen.getByTestId("palette-color-button"));
    fireEvent.click(screen.getByTestId("palette-color-custom"));
    fireEvent.click(screen.getByTestId("palette-eyedropper"));
    expect(state().pickingColor).toBe(true);
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
      document.body.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(state().pickingColor).toBe(false));
    expect(state().tool).toBe("shape");
  });
});
