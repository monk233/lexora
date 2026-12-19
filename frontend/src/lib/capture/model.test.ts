import { describe, expect, it } from "vitest";

import {
  ANNOTATION_TOOLS,
  CLICK_SLOP,
  DEFAULT_CAPTURE_SKILLS,
  HANDLE_DIRS,
  MIN_SELECTION_PHYSICAL,
  captureInitialLocale,
  captureWindowLabel,
  clamp,
  clampMovingSelection,
  collectCustomImageSkills,
  configGroup,
  dprFrom,
  globalIntersect,
  globalToLocalRect,
  handleVisible,
  hoverPreviewRect,
  isConfigEnabled,
  isCrossScreenSelection,
  layoutBarPosition,
  layoutBoundsFor,
  layoutFloatingPanelPosition,
  layoutLoupePosition,
  layoutPalettePosition,
  layoutSizeLabelPosition,
  localToPhysicalPoint,
  maskCutoutRect,
  maskPiecesFor,
  normalizeCaptureSkills,
  normalizeGlobalRect,
  ownerForRect,
  physicalRect,
  pointFromEvent,
  pointInRect,
  readMonitorIndex,
  rectArea,
  resizeGlobalSelection,
  selectionBoundsFor,
  selectionCoversViewport,
  selectionOutlineFor,
  toolbarDisabledState,
  toolbarEntries,
  positiveNumber,
  sameGlobalRect,
  type CaptureRect,
  type MonitorInfo,
} from "./model";

const MON_A: MonitorInfo = { index: 0, x: 0, y: 0, width: 1920, height: 1080 };
const MON_B: MonitorInfo = { index: 1, x: 1920, y: 0, width: 2560, height: 1440 };
const SINGLE: MonitorInfo[] = [MON_A];
const DUAL: MonitorInfo[] = [MON_A, MON_B];

describe("capture URL / environment helpers", () => {
  it("reads the monitor index from the query string only", () => {
    expect(readMonitorIndex("?monitor=2&lang=zh")).toBe(2);
    expect(readMonitorIndex("?lang=en&monitor=0")).toBe(0);
    expect(readMonitorIndex("?monitor=abc")).toBe(0);
    expect(readMonitorIndex("?monitor=-3")).toBe(0);
    expect(readMonitorIndex("")).toBe(0);
  });

  it("prefers ?lang= then the document language then navigator language", () => {
    expect(captureInitialLocale("?lang=en&monitor=1", "zh-CN", "zh-CN")).toBe("en");
    expect(captureInitialLocale("?monitor=1", "zh-CN", "en-US")).toBe("zh-CN");
    expect(captureInitialLocale("", "", "en-US")).toBe("en-US");
    expect(captureInitialLocale("", "", "")).toBe("zh");
  });

  it("builds the pinned window label and numeric guards", () => {
    expect(captureWindowLabel(0)).toBe("capture-0");
    expect(captureWindowLabel(3)).toBe("capture-3");
    expect(captureWindowLabel(-2)).toBe("capture-0");
    expect(positiveNumber("1920")).toBe(1920);
    expect(positiveNumber(0)).toBe(0);
    expect(positiveNumber(-5)).toBe(0);
    expect(positiveNumber("abc")).toBe(0);
    expect(dprFrom(1.5)).toBe(1.5);
    expect(dprFrom(0)).toBe(1);
    expect(dprFrom("x")).toBe(1);
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
  });
});

describe("toolbar configuration", () => {
  const custom = collectCustomImageSkills(
    [
      { id: "custom-a", kind: "image", label: "识别表格", icon: "table" },
      { id: "custom-b", kind: "image", label: "   ", icon: "sparkles" },
      { id: "custom-c", kind: "text", label: "文字技能", icon: "type" },
      { id: "other", kind: "image", label: "不是自定义", icon: "globe" },
      { id: "custom-a", kind: "image", label: "重复覆盖", icon: "table" },
      { id: "custom-long", kind: "IMAGE", label: "123456789012345678901234567890", icon: "book" },
    ],
    "图片技能"
  );

  it("collects only custom-* kind=image skills with fallback labels and 20-char labels", () => {
    expect(Object.keys(custom).sort()).toEqual(["custom-a", "custom-b", "custom-long"]);
    expect(custom["custom-a"].label).toBe("重复覆盖");
    expect(custom["custom-b"].label).toBe("图片技能");
    expect(custom["custom-long"].label).toHaveLength(20);
    expect(custom["custom-c"]).toBeUndefined();
    expect(custom["other"]).toBeUndefined();
    expect(collectCustomImageSkills(null, "x")).toEqual({});
  });

  it("falls back to all defaults when the configured list is missing or invalid", () => {
    expect(normalizeCaptureSkills(undefined, custom)).toEqual(DEFAULT_CAPTURE_SKILLS);
    expect(normalizeCaptureSkills("pin", custom)).toEqual(DEFAULT_CAPTURE_SKILLS);
    expect(normalizeCaptureSkills({}, custom)).toEqual(DEFAULT_CAPTURE_SKILLS);
    expect(DEFAULT_CAPTURE_SKILLS).toEqual([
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
    expect(ANNOTATION_TOOLS).toEqual(["shape", "arrow", "pen", "text", "number", "mosaic"]);
  });

  it("keeps configured order, drops unknown/retired entries and duplicates, accepts existing custom ids", () => {
    const normalized = normalizeCaptureSkills(
      [" Translate ", "pin", "pin", "bogus", "custom-a", "custom-missing", "copy", "longshot"],
      custom
    );
    expect(normalized).toEqual(["translate", "pin", "custom-a", "longshot"]);
    /* An explicit empty list means only undo/redo/cancel/confirm remain. */
    expect(normalizeCaptureSkills([], custom)).toEqual([]);
  });

  it("excludes the preset skill from the configured entries and suppresses duplicates", () => {
    expect(toolbarEntries(["pin", "ocr", "translate", "pin", "custom-a", "bogus"], "OCR", custom)).toEqual([
      "pin",
      "translate",
      "pin",
      "custom-a",
    ]);
    expect(toolbarEntries(normalizeCaptureSkills(["ocr", "translate"], custom), "ocr", custom)).toEqual([
      "translate",
    ]);
    expect(toolbarEntries([], "", custom)).toEqual([]);
  });

  it("groups entries for separators: pin | drawing tools | actions/custom | longshot", () => {
    expect(configGroup("pin")).toBe("pin");
    expect(configGroup("shape")).toBe("tools");
    expect(configGroup("mosaic")).toBe("tools");
    expect(configGroup("ocr")).toBe("actions");
    expect(configGroup("custom-a")).toBe("actions");
    expect(configGroup("longshot")).toBe("longshot");
  });

  it("enables only entries present in the normalized list", () => {
    expect(isConfigEnabled(["pin", "longshot"], "PIN")).toBe(true);
    expect(isConfigEnabled(["pin"], "longshot")).toBe(false);
    expect(isConfigEnabled(null, "pin")).toBe(false);
  });

  it("computes disabled states: busy disables every action, cross-screen disables tools + longshot", () => {
    const base = { busy: false, longshotActive: false, crossScreen: false, canUndo: false, canRedo: false };
    expect(toolbarDisabledState(base)).toEqual({
      actions: false,
      tools: false,
      longshot: false,
      preset: false,
      undo: true,
      redo: true,
    });
    const cross = toolbarDisabledState({ ...base, crossScreen: true, canUndo: true, canRedo: true });
    expect(cross.tools).toBe(true);
    expect(cross.longshot).toBe(true);
    expect(cross.actions).toBe(false);
    expect(cross.undo).toBe(false);
    expect(cross.redo).toBe(false);
    const busy = toolbarDisabledState({ ...base, busy: true, canUndo: true, canRedo: true });
    expect(busy).toMatchObject({ actions: true, tools: true, longshot: true, preset: true, undo: true, redo: true });
  });
});

describe("global selection geometry", () => {
  it("normalises a drag in any direction with rounded physical edges", () => {
    expect(normalizeGlobalRect({ x: 300.4, y: 400.6 }, { x: 100.2, y: 200.1 })).toEqual({
      x: 100,
      y: 200,
      width: 200,
      height: 201,
    });
    expect(normalizeGlobalRect({ x: 10, y: 10 }, { x: 20, y: 30 })).toEqual({ x: 10, y: 10, width: 10, height: 20 });
  });

  it("computes intersections, areas and layout bounds", () => {
    expect(globalIntersect({ x: 0, y: 0, width: 100, height: 100 }, { x: 50, y: 80, width: 100, height: 100 })).toEqual({
      x: 50,
      y: 80,
      width: 50,
      height: 20,
    });
    expect(globalIntersect({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 10, width: 10, height: 10 })).toBeNull();
    expect(rectArea({ x: 0, y: 0, width: 10, height: 5 })).toBe(50);
    expect(layoutBoundsFor([])).toBeNull();
    expect(layoutBoundsFor(DUAL)).toEqual({ x: 0, y: 0, width: 4480, height: 1440 });
  });

  it("owner is the monitor under the selection's bottom-right corner, else the largest intersection", () => {
    expect(ownerForRect({ x: 100, y: 100, width: 200, height: 100 }, SINGLE)).toBe(0);
    expect(ownerForRect({ x: 1800, y: 100, width: 500, height: 200 }, DUAL)).toBe(1);
    /* bottom-right in the gap below monitor B (y=1440+) -> largest intersection fallback */
    expect(ownerForRect({ x: 100, y: 1000, width: 300, height: 1000 }, DUAL)).toBe(0);
    expect(ownerForRect(null, SINGLE)).toBe(-1);
    expect(ownerForRect({ x: 0, y: 0, width: 10, height: 10 }, [])).toBe(-1);
  });

  it("clamps a moved selection to the layout bounds without changing its size", () => {
    const bounds = { x: 0, y: 0, width: 4480, height: 1440 };
    const moved = clampMovingSelection({ x: -100, y: 1400, width: 500, height: 200 }, bounds);
    expect(moved).toEqual({ x: 0, y: 1240, width: 500, height: 200 });
    const far = clampMovingSelection({ x: 99999, y: -50, width: 500, height: 200 }, bounds);
    expect(far).toEqual({ x: 3980, y: 0, width: 500, height: 200 });
    /* A selection larger than the bounds stays anchored at the origin. */
    expect(clampMovingSelection({ x: 10, y: 10, width: 5000, height: 3000 }, bounds)).toEqual({
      x: 0,
      y: 0,
      width: 5000,
      height: 3000,
    });
  });

  it("resizes from all 8 handles with the 8 px physical minimum and bounds clamp", () => {
    const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
    const origin: CaptureRect = { x: 100, y: 100, width: 300, height: 200 };
    const run = (
      dir: Parameters<typeof resizeGlobalSelection>[0]["dir"],
      from: { x: number; y: number },
      to: { x: number; y: number }
    ) =>
      resizeGlobalSelection(
        { origin, start: from, dir },
        { x: from.x + (to.x - from.x), y: from.y + (to.y - from.y) },
        bounds,
        MIN_SELECTION_PHYSICAL
      );
    expect(run("se", { x: 400, y: 300 }, { x: 450, y: 350 })).toEqual({
      x: 100,
      y: 100,
      width: 350,
      height: 250,
    });
    expect(run("nw", { x: 100, y: 100 }, { x: 50, y: 60 })).toEqual({ x: 50, y: 60, width: 350, height: 240 });
    expect(run("e", { x: 400, y: 200 }, { x: 1000, y: 200 })).toEqual({
      x: 100,
      y: 100,
      width: 900,
      height: 200,
    });
    /* dragging the north edge far down clamps at the 8 px minimum */
    expect(run("n", { x: 250, y: 100 }, { x: 250, y: 400 })).toEqual({
      x: 100,
      y: 292,
      width: 300,
      height: 8,
    });
    /* dragging the west edge far right clamps at the 8 px minimum */
    expect(run("w", { x: 100, y: 200 }, { x: 600, y: 200 })).toEqual({
      x: 392,
      y: 100,
      width: 8,
      height: 200,
    });
    /* south-west corner dragged past the bounds is clamped to the virtual desktop */
    expect(run("sw", { x: 100, y: 300 }, { x: -500, y: 2000 })).toEqual({
      x: 0,
      y: 100,
      width: 400,
      height: 980,
    });
    /* north-east corner past the right / top bounds */
    expect(run("ne", { x: 400, y: 100 }, { x: 5000, y: -500 })).toEqual({
      x: 100,
      y: 0,
      width: 1820,
      height: 300,
    });
    expect(run("s", { x: 250, y: 300 }, { x: 250, y: 1000 })).toEqual({
      x: 100,
      y: 100,
      width: 300,
      height: 900,
    });
    /* edge handles only change one axis */
    expect(run("e", { x: 400, y: 200 }, { x: 500, y: 900 })).toEqual({
      x: 100,
      y: 100,
      width: 400,
      height: 200,
    });
  });

  it("detects selections spanning more than one monitor", () => {
    expect(isCrossScreenSelection({ x: 100, y: 100, width: 200, height: 200 }, DUAL)).toBe(false);
    expect(isCrossScreenSelection({ x: 1800, y: 100, width: 300, height: 200 }, DUAL)).toBe(true);
    expect(isCrossScreenSelection(null, DUAL)).toBe(false);
    expect(isCrossScreenSelection({ x: 0, y: 0, width: 300, height: 300 }, SINGLE)).toBe(false);
  });
});

describe("DPR / CSS <-> physical mapping", () => {
  it("interpolates the local CSS intersection of a global selection", () => {
    expect(
      globalToLocalRect({ x: 1800, y: 100, width: 500, height: 200 }, { x: 1920, y: 0 }, 1, {
        width: 2560,
        height: 1440,
      })
    ).toEqual({ x: 0, y: 100, width: 380, height: 200 });
    expect(
      globalToLocalRect({ x: 1800, y: 100, width: 100, height: 200 }, { x: 1920, y: 0 }, 1, {
        width: 2560,
        height: 1440,
      })
    ).toBeNull();
    expect(globalToLocalRect(null, { x: 0, y: 0 }, 1, { width: 100, height: 100 })).toBeNull();
    /* local rect is clipped to the right / bottom viewport edges */
    expect(
      globalToLocalRect({ x: 100, y: 100, width: 500, height: 500 }, { x: 0, y: 0 }, 1, {
        width: 320,
        height: 280,
      })
    ).toEqual({ x: 100, y: 100, width: 220, height: 180 });
  });

  it("maps local CSS points to global physical points at 150% DPI", () => {
    expect(localToPhysicalPoint({ x: 100, y: 50 }, { x: 1920, y: 0 }, 1.5)).toEqual({ x: 2070, y: 75 });
    expect(localToPhysicalPoint({ x: 0.4, y: 0.4 }, { x: 0, y: 0 }, 1)).toEqual({ x: 0, y: 0 });
  });

  it("physicalRect maps a local CSS rect through the original screenshot size", () => {
    const image = { width: 3840, height: 2160 };
    const view = { width: 2560, height: 1440 };
    expect(physicalRect({ x: 100, y: 200, width: 300, height: 400 }, image, view)).toEqual({
      x: 150,
      y: 300,
      width: 450,
      height: 600,
    });
    /* session size missing: falls back to the viewport (1:1 CSS px) */
    expect(physicalRect({ x: 10, y: 20, width: 30, height: 40 }, { width: 0, height: 0 }, view)).toEqual({
      x: 10,
      y: 20,
      width: 30,
      height: 40,
    });
    /* clamps to the image edges: width >= 1 and never past the right/bottom edge */
    const edge = physicalRect({ x: view.width - 0.2, y: view.height - 0.2, width: 50, height: 50 }, image, view);
    expect(edge.x).toBeLessThanOrEqual(image.width - 1);
    expect(edge.x + edge.width).toBeLessThanOrEqual(image.width);
    expect(edge.y + edge.height).toBeLessThanOrEqual(image.height);
    expect(edge.width).toBeGreaterThanOrEqual(1);
  });

  it("point helpers clamp for clicks but keep raw pointer values for drags", () => {
    const view = { width: 800, height: 600 };
    expect(pointFromEvent({ clientX: -5, clientY: 9999 }, view)).toEqual({ x: 0, y: 600 });
    expect(pointInRect({ x: 5, y: 5 }, { x: 0, y: 0, width: 10, height: 10 })).toBe(true);
    expect(pointInRect({ x: 11, y: 5 }, { x: 0, y: 0, width: 10, height: 10 })).toBe(false);
    expect(CLICK_SLOP).toBe(4);
  });

  it("detects full-viewport selections (drag inside redraws instead of panning)", () => {
    const view = { width: 800, height: 600 };
    expect(selectionCoversViewport({ x: 0, y: 0, width: 800, height: 600 }, view)).toBe(true);
    expect(selectionCoversViewport({ x: 0, y: 0, width: 799, height: 600 }, view)).toBe(true);
    expect(selectionCoversViewport({ x: 1, y: 0, width: 799, height: 600 }, view)).toBe(true);
    expect(selectionCoversViewport({ x: 0, y: 0, width: 700, height: 600 }, view)).toBe(false);
    expect(selectionCoversViewport(null, view)).toBe(false);
  });

  it("sameGlobalRect distinguishes nulls and compares all four fields", () => {
    const a = { x: 1, y: 2, width: 3, height: 4 };
    expect(sameGlobalRect(a, { ...a })).toBe(true);
    expect(sameGlobalRect(a, { ...a, height: 5 })).toBe(false);
    expect(sameGlobalRect(null, null)).toBe(true);
    expect(sameGlobalRect(a, null)).toBe(false);
    expect(sameGlobalRect(null, a)).toBe(false);
  });

  it("selection bounds use the layout bounds, else the current monitor", () => {
    expect(selectionBoundsFor({ x: 0, y: 0, width: 10, height: 10 }, MON_A)).toEqual({
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
    expect(selectionBoundsFor(null, MON_A)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(selectionBoundsFor(null, null)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });
});

describe("floating chrome layout", () => {
  it("bar sits right-aligned below the selection, flips above, then inside", () => {
    const rect = { x: 400, y: 300, width: 300, height: 200 };
    expect(
      layoutBarPosition({ rect, view: { width: 1280, height: 720 }, barWidth: 420, barHeight: 44 })
    ).toEqual({ x: 280, y: 508 });
    /* near bottom -> above */
    const low = { x: 400, y: 500, width: 300, height: 180 };
    expect(layoutBarPosition({ rect: low, view: { width: 1280, height: 720 }, barWidth: 420, barHeight: 44 })).toEqual({
      x: 280,
      y: 448,
    });
    /* fills the viewport -> inside bottom-right, clamped */
    const full = { x: 0, y: 0, width: 1280, height: 720 };
    const inside = layoutBarPosition({ rect: full, view: { width: 1280, height: 720 }, barWidth: 420, barHeight: 44 });
    expect(inside).toEqual({ x: 850, y: 666 });
    /* narrow viewport clamps the left edge to the 10 px pad */
    expect(
      layoutBarPosition({
        rect: { x: 100, y: 100, width: 300, height: 100 },
        view: { width: 400, height: 600 },
        barWidth: 380,
        barHeight: 44,
      })
    ).toEqual({ x: 10, y: 208 });
  });

  it("palette sits below the bar and flips above when space runs out", () => {
    expect(
      layoutPalettePosition({
        barRect: { left: 100, top: 500, bottom: 544 },
        view: { width: 1280, height: 720 },
        paletteWidth: 420,
        paletteHeight: 46,
      })
    ).toEqual({ x: 100, y: 552 });
    expect(
      layoutPalettePosition({
        barRect: { left: 100, top: 640, bottom: 684 },
        view: { width: 1280, height: 720 },
        paletteWidth: 420,
        paletteHeight: 46,
      })
    ).toEqual({ x: 100, y: 586 });
    expect(
      layoutPalettePosition({
        barRect: { left: 5, top: 20, bottom: 64 },
        view: { width: 500, height: 720 },
        paletteWidth: 420,
        paletteHeight: 46,
      })
    ).toEqual({ x: 10, y: 72 });
  });

  it("colour panels open below their trigger, flip above, and clamp horizontally", () => {
    const anchor = { left: 100, top: 300, bottom: 332 };
    expect(
      layoutFloatingPanelPosition({ anchor, view: { width: 1280, height: 720 }, panelWidth: 200, panelHeight: 160 })
    ).toEqual({ x: 100, y: 338 });
    expect(
      layoutFloatingPanelPosition({
        anchor: { left: 100, top: 600, bottom: 632 },
        view: { width: 1280, height: 720 },
        panelWidth: 200,
        panelHeight: 160,
      })
    ).toEqual({ x: 100, y: 434 });
    expect(
      layoutFloatingPanelPosition({
        anchor: { left: 1200, top: 300, bottom: 332 },
        view: { width: 1280, height: 720 },
        panelWidth: 200,
        panelHeight: 160,
      })
    ).toEqual({ x: 1070, y: 338 });
    expect(
      layoutFloatingPanelPosition({
        anchor: { left: 0, top: 300, bottom: 332 },
        view: { width: 1280, height: 720 },
        panelWidth: 200,
        panelHeight: 160,
      })
    ).toEqual({ x: 10, y: 338 });
  });

  it("size label sits above the selection and flips inside near the top", () => {
    expect(
      layoutSizeLabelPosition({
        rect: { x: 100, y: 200, width: 300, height: 200 },
        view: { width: 1280, height: 720 },
        labelWidth: 80,
        labelHeight: 24,
      })
    ).toEqual({ x: 100, y: 168 });
    expect(
      layoutSizeLabelPosition({
        rect: { x: 100, y: 2, width: 300, height: 200 },
        view: { width: 1280, height: 720 },
        labelWidth: 80,
        labelHeight: 24,
      })
    ).toEqual({ x: 100, y: 10 });
    expect(
      layoutSizeLabelPosition({
        rect: { x: 100, y: 500, width: 300, height: 200 },
        view: { width: 1280, height: 720 },
        labelWidth: 80,
        labelHeight: 24,
      })
    ).toEqual({ x: 100, y: 468 });
  });

  it("loupe follows bottom-right of the pointer and flips near edges", () => {
    expect(
      layoutLoupePosition({ point: { x: 100, y: 100 }, view: { width: 1280, height: 720 }, width: 132, height: 188 })
    ).toEqual({ x: 118, y: 118 });
    expect(
      layoutLoupePosition({ point: { x: 1250, y: 700 }, view: { width: 1280, height: 720 }, width: 132, height: 188 })
    ).toEqual({ x: 1100, y: 494 });
    expect(
      layoutLoupePosition({ point: { x: 5, y: 5 }, view: { width: 100, height: 100 }, width: 132, height: 188 })
    ).toEqual({ x: 4, y: 4 });
  });
});

describe("mask / hover preview helpers", () => {
  it("splits the viewport into four mask pieces around the cutout", () => {
    const view = { width: 800, height: 600 };
    const cut = { x: 100, y: 80, width: 300, height: 200 };
    const pieces = maskPiecesFor(cut, view);
    expect(pieces.top).toEqual({ x: 0, y: 0, width: 800, height: 80 });
    expect(pieces.left).toEqual({ x: 0, y: 80, width: 100, height: 200 });
    expect(pieces.right).toEqual({ x: 400, y: 80, width: 400, height: 200 });
    expect(pieces.bottom).toEqual({ x: 0, y: 280, width: 800, height: 320 });
    expect(maskPiecesFor(null, view)).toEqual({
      top: { x: 0, y: 0, width: 800, height: 600 },
      left: { x: 0, y: 0, width: 0, height: 0 },
      right: { x: 0, y: 0, width: 0, height: 0 },
      bottom: { x: 0, y: 0, width: 0, height: 0 },
    });
    expect(maskPiecesFor({ x: 0, y: 0, width: 0, height: 10 }, view).top.height).toBe(600);
  });

  it("cutout follows the confirmed selection, otherwise the hover preview", () => {
    const selection = { x: 10, y: 10, width: 100, height: 100 };
    const rect = { x: 0, y: 0, width: 50, height: 50 };
    const preview = { x: 30, y: 30, width: 80, height: 80 };
    expect(maskCutoutRect({ selection, rect, hoverPreview: preview })).toBe(rect);
    expect(maskCutoutRect({ selection: null, rect: null, hoverPreview: preview })).toBe(preview);
    expect(maskCutoutRect({ selection: null, rect: null, hoverPreview: { x: 0, y: 0, width: 0, height: 0 } })).toBeNull();
  });

  it("hover preview is visible only in the selection phase", () => {
    const hoverLocal = { x: 10, y: 10, width: 100, height: 80 };
    expect(hoverPreviewRect({ phase: "selecting", drag: null, hoverLocal })).toBe(hoverLocal);
    expect(hoverPreviewRect({ phase: "editing", drag: null, hoverLocal })).toBeNull();
    const snapLocal = { x: 20, y: 20, width: 200, height: 100 };
    expect(
      hoverPreviewRect({
        phase: "selecting",
        drag: { mode: "select", start: { x: 0, y: 0 }, snapGlobal: null, snapLocal, moved: false },
        hoverLocal: null,
      })
    ).toBe(snapLocal);
    expect(
      hoverPreviewRect({
        phase: "selecting",
        drag: { mode: "select", start: { x: 0, y: 0 }, snapGlobal: null, snapLocal, moved: true },
        hoverLocal: null,
      })
    ).toBeNull();
    expect(
      hoverPreviewRect({
        phase: "selecting",
        drag: { mode: "move", start: { x: 0, y: 0 }, origin: { x: 0, y: 0, width: 10, height: 10 } },
        hoverLocal,
      })
    ).toBeNull();
  });
});

describe("selection outline (edges + handles in CSS px)", () => {
  it("renders all four real borders and all eight handles for a selection inside the monitor", () => {
    const outline = selectionOutlineFor({
      selection: { x: 100, y: 100, width: 300, height: 200 },
      rect: { x: 100, y: 100, width: 300, height: 200 },
      monitor: MON_A,
      dpr: 1,
      view: { width: 1920, height: 1080 },
    });
    expect(outline.edgeVisible).toBe(true);
    expect(outline.edges).toEqual({ top: true, bottom: true, left: true, right: true });
    expect(outline.handles.nw).toEqual({ x: 100, y: 100 });
    expect(outline.handles.n).toEqual({ x: 250, y: 100 });
    expect(outline.handles.ne).toEqual({ x: 400, y: 100 });
    expect(outline.handles.e).toEqual({ x: 400, y: 200 });
    expect(outline.handles.se).toEqual({ x: 400, y: 300 });
    expect(outline.handles.s).toEqual({ x: 250, y: 300 });
    expect(outline.handles.sw).toEqual({ x: 100, y: 300 });
    expect(outline.handles.w).toEqual({ x: 100, y: 200 });
    expect(HANDLE_DIRS).toHaveLength(8);
  });

  it("only draws the border/handles that belong to this monitor for a cross-monitor slice", () => {
    const outline = selectionOutlineFor({
      selection: { x: 1800, y: 100, width: 500, height: 200 },
      rect: { x: 0, y: 100, width: 380, height: 200 },
      monitor: MON_B,
      dpr: 1,
      view: { width: 2560, height: 1440 },
    });
    expect(outline.edges).toEqual({ top: true, bottom: true, left: false, right: true });
    expect(outline.handles.e).toEqual({ x: 380, y: 200 });
    expect(outline.handles.w).toEqual({ x: -120, y: 200 });
    expect(handleVisible(outline.handles.e, { width: 2560, height: 1440 }, true)).toBe(true);
    expect(handleVisible(outline.handles.w, { width: 2560, height: 1440 }, true)).toBe(false);
    expect(handleVisible(outline.handles.w, { width: 2560, height: 1440 }, false)).toBe(false);
    expect(handleVisible({ x: -8, y: -8 }, { width: 2560, height: 1440 }, true)).toBe(true);
    expect(handleVisible({ x: -9, y: 0 }, { width: 2560, height: 1440 }, true)).toBe(false);
  });

  it("hides all edges when the selection does not intersect this overlay", () => {
    const outline = selectionOutlineFor({
      selection: { x: 100, y: 100, width: 300, height: 200 },
      rect: null,
      monitor: MON_B,
      dpr: 1,
      view: { width: 2560, height: 1440 },
    });
    expect(outline.edgeVisible).toBe(false);
    expect(outline.edges).toEqual({ top: false, bottom: false, left: false, right: false });
  });

  it("converts physical edges/handles to CSS at 150% DPI", () => {
    const outline = selectionOutlineFor({
      selection: { x: 150, y: 300, width: 600, height: 450 },
      rect: { x: 100, y: 200, width: 400, height: 300 },
      monitor: { x: 0, y: 0, width: 2880, height: 1620 },
      dpr: 1.5,
      view: { width: 1920, height: 1080 },
    });
    expect(outline.handles.nw).toEqual({ x: 100, y: 200 });
    expect(outline.handles.se).toEqual({ x: 500, y: 500 });
    expect(outline.handles.e).toEqual({ x: 500, y: 350 });
    expect(outline.edges).toEqual({ top: true, bottom: true, left: true, right: true });
  });

  it("treats an edge sitting exactly on the viewport boundary as visible", () => {
    const outline = selectionOutlineFor({
      selection: { x: 0, y: 0, width: 1920, height: 1080 },
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      monitor: MON_A,
      dpr: 1,
      view: { width: 1920, height: 1080 },
    });
    expect(outline.edges).toEqual({ top: true, bottom: true, left: true, right: true });
    expect(outline.handles.se).toEqual({ x: 1920, y: 1080 });
    expect(handleVisible(outline.handles.se, { width: 1920, height: 1080 }, true)).toBe(true);
  });
});
