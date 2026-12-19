import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";
import {
  ArrowUpRight,
  Bold,
  Check,
  ChevronDown,
  Circle,
  Copy,
  Grid2X2,
  Hash,
  Image as ImageIcon,
  Languages,
  Minus,
  Pencil,
  PenLine,
  Pipette,
  Redo2,
  ScanText,
  Sparkles,
  Square,
  Type,
  Undo2,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  CaptureAnnotate,
  type AnnotationHistoryState,
  type AnnotationOptions,
  type AnnotationTool,
  type ShapeMode,
} from "@/lib/annotation-editor";
import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { pinAPI, readPinState } from "@/lib/pin/api";
import {
  clamp,
  makePinRequestId,
  nextZoom,
  orderedCustomImageSkills,
  pinFailureText,
  pinIdFromSearch,
  pinInitialLocale,
  positiveNumber,
  PIN_ZOOM_HINT_MS,
  type PinApi,
  type PinReadyResult,
  type PinSkill,
} from "@/lib/pin/model";
import { cn } from "@/lib/utils";

const PRESET_COLORS = [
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
];
const TEXT_BACKGROUNDS = ["", "#ffffff", "#fde047", "#111827"];

function hexToRgb(hex: string): [number, number, number] {
  const clean = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : "ef4444";
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function rgbToHex(red: number, green: number, blue: number): string {
  const h = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${h(red)}${h(green)}${h(blue)}`;
}

function rgbToHsv(red: number, green: number, blue: number) {
  const r = red / 255;
  const g = green / 255;
  const b = blue / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let hue = 0;
  if (delta > 0) {
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    else if (max === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  if (hue < 0) hue += 360;
  return { h: hue, s: max === 0 ? 0 : (delta / max) * 100, v: max * 100 };
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const saturation = clamp(s, 0, 100) / 100;
  const value = clamp(v, 0, 100) / 100;
  const c = value * saturation;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = value - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

export function PinWindow({
  api = pinAPI,
  id,
  initialLocale,
}: {
  api?: PinApi;
  id?: number;
  initialLocale?: Locale;
}) {
  const pinId = useRef(id ?? pinIdFromSearch()).current;
  const [locale, setLocale] = useState<Locale>(() =>
    normalizeLocale(initialLocale || pinInitialLocale())
  );
  return (
    <I18nProvider locale={locale}>
      <PinBody api={api} id={pinId} onLocale={setLocale} />
    </I18nProvider>
  );
}

function PinBody({
  api,
  id,
  onLocale,
}: {
  api: PinApi;
  id: number;
  onLocale: (locale: Locale) => void;
}) {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [dataUrl, setDataUrl] = useState("");
  const [sourceSize, setSourceSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [minZoom, setMinZoom] = useState(0.15);
  const [maxZoom, setMaxZoom] = useState(1);
  const [scrollable, setScrollable] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState<string>("");
  const [errorHint, setErrorHint] = useState("");
  const [zoomHint, setZoomHint] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: "info" | "success" | "error" } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [tool, setTool] = useState<AnnotationTool | null>(null);
  const [options, setOptions] = useState<AnnotationOptions>(() => ({ ...CaptureAnnotate.DEFAULT_OPTIONS }));
  const [history, setHistory] = useState<AnnotationHistoryState>({ canUndo: false, canRedo: false, hasAnnotations: false });
  const [compact, setCompact] = useState(false);
  const [forceCompact, setForceCompact] = useState(false);
  const [customSkills, setCustomSkills] = useState<PinSkill[]>([]);
  const [editBusy, setEditBusy] = useState(false);
  const [editImageWidth, setEditImageWidth] = useState(0);
  const [editImageHeight, setEditImageHeight] = useState(0);
  const [topPad, setTopPad] = useState(0);
  const [leftPad, setLeftPad] = useState(0);
  const [colorPanel, setColorPanel] = useState<"none" | "preset" | "custom">("none");
  const [pickingColor, setPickingColor] = useState(false);
  const [hsv, setHsv] = useState({ h: 0, s: 100, v: 100 });
  const [dragging, setDragging] = useState(false);

  const imageRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const paletteRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<ReturnType<typeof CaptureAnnotate.create> | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const toolRef = useRef<AnnotationTool | null>(tool);
  toolRef.current = tool;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const editSessionRef = useRef(0);
  const lastSignatureRef = useRef("");
  const toastTimerRef = useRef<number | null>(null);
  const zoomHintTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    x: number;
    y: number;
    pendingX: number;
    pendingY: number;
    frame: number | null;
  } | null>(null);
  const pendingZoomRef = useRef<number | null>(null);
  const zoomFrameRef = useRef<number | null>(null);
  const zoomSeqRef = useRef(0);

  const toastNow = useCallback((message: string, tone: "info" | "success" | "error" = "info") => {
    setToast({ message, tone });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const showError = useCallback((message: string, hint = "") => {
    setError(message);
    setErrorHint(hint);
    setPhase("error");
  }, []);

  const closePin = useCallback(() => {
    if (closed) return;
    setClosed(true);
    setMenu(null);
    dragRef.current = null;
    setDragging(false);
    void api.close(id).catch(() => undefined);
  }, [api, closed, id]);

  /* ---- Initial load: image + live UI language/custom image skills ---- */
  useEffect(() => {
    let alive = true;
    void api.ready(id).then(
      (result: PinReadyResult) => {
        if (!alive) return;
        if (result && result.ok && result.dataUrl) {
          setDataUrl(String(result.dataUrl));
          setSourceSize({
            width: positiveNumber(result.width) || 0,
            height: positiveNumber(result.height) || 0,
          });
          setZoom(positiveNumber(result.zoom) || 1);
          setMinZoom(positiveNumber(result.minZoom) || 0.15);
          setMaxZoom(positiveNumber(result.maxZoom) || 1);
          setScrollable(result.scrollable === true);
          setError("");
          setErrorHint("");
          setPhase("ready");
          return;
        }
        showError(pinFailureText(result, t("pin.loadFailed")), "");
      },
      (reason) => {
        if (alive) showError(t("pin.loadFailedDetail", { error: String(reason) }), "");
      }
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, id]);

  useEffect(() => {
    let alive = true;
    void readPinState().then((payload) => {
      if (!alive || !payload) return;
      const nextLocale = normalizeLocale(payload.app?.locale || locale);
      if (payload.app?.locale && nextLocale !== locale) onLocale(nextLocale);
      const picker = payload.settings?.picker;
      if (picker) {
        setCompact(picker.compact === true);
        setCustomSkills(orderedCustomImageSkills(picker));
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return api.onClose(id, () => setClosed(true));
  }, [api, id]);

  useEffect(() => {
    document.title = t("pin.windowTitle");
  }, [t]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (zoomHintTimerRef.current !== null) window.clearTimeout(zoomHintTimerRef.current);
      if (zoomFrameRef.current !== null) window.cancelAnimationFrame(zoomFrameRef.current);
    };
  }, []);

  /* ---- Editor lifecycle ---- */
  const layoutCanvas = useCallback(() => {
    const image = imageRef.current;
    const canvas = canvasRef.current;
    if (!image || !canvas) return;
    const width = Math.max(1, Math.round(image.clientWidth));
    const height = Math.max(1, Math.round(image.clientHeight));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }, []);

  useEffect(() => {
    if (!editing) {
      editorRef.current?.setTool(null);
      editorRef.current?.reset();
      return;
    }
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image || !image.naturalWidth) return;
    const editor = CaptureAnnotate.create({
      canvas,
      image,
      getSelection: () => ({
        x: 0,
        y: 0,
        width: Math.max(1, canvas.clientWidth),
        height: Math.max(1, canvas.clientHeight),
      }),
      onHistoryChange: (next) => setHistory(next),
    });
    editorRef.current = editor;
    layoutCanvas();
    editor.setSourceSize(
      sourceSize.width || image.naturalWidth,
      sourceSize.height || image.naturalHeight
    );
    for (const [key, value] of Object.entries(optionsRef.current)) {
      editor.setOption(key as keyof AnnotationOptions, value);
    }
    editor.setTool(toolRef.current);
    return () => {
      editorRef.current = null;
      editor.setTool(null);
      editor.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, dataUrl]);

  useEffect(() => {
    if (!editing || !loaded) return;
    layoutCanvas();
    window.addEventListener("resize", layoutCanvas);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined" && imageRef.current) {
      observer = new ResizeObserver(layoutCanvas);
      observer.observe(imageRef.current);
    }
    return () => {
      window.removeEventListener("resize", layoutCanvas);
      observer?.disconnect();
    };
  }, [editing, loaded, editImageWidth, editImageHeight, layoutCanvas]);

  const setOption = useCallback(
    <K extends keyof AnnotationOptions>(key: K, value: AnnotationOptions[K]) => {
      setOptions((current) => ({ ...current, [key]: value }));
      editorRef.current?.setOption(key, value);
    },
    []
  );

  const selectTool = useCallback((next: AnnotationTool | null) => {
    if (!editingRef.current) return;
    const actual = next === toolRef.current ? null : next;
    toolRef.current = actual;
    setTool(actual);
    editorRef.current?.setTool(actual);
    if (actual === "shape") {
      editorRef.current?.setOption("shapeMode", optionsRef.current.shapeMode);
    }
    setColorPanel("none");
  }, []);

  /* ---- Drag (screen-coordinate deltas, one IPC per animation frame) ---- */
  const flushDrag = useCallback(() => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.frame = null;
    const dx = drag.pendingX;
    const dy = drag.pendingY;
    drag.pendingX = 0;
    drag.pendingY = 0;
    if (dx || dy) void api.drag(id, dx, dy).catch(() => undefined);
  }, [api, id]);

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (event.buttons === 0) {
        const finish = (globalThis as unknown as { __pinEndDrag?: () => void }).__pinEndDrag;
        finish?.();
        return;
      }
      event.preventDefault();
      let x = Number(event.screenX) || 0;
      let y = Number(event.screenY) || 0;
      if (!x && !y) {
        x = Number(event.clientX) || 0;
        y = Number(event.clientY) || 0;
      }
      const dx = x - drag.x;
      const dy = y - drag.y;
      if (!dx && !dy) return;
      drag.x = x;
      drag.y = y;
      drag.pendingX += dx;
      drag.pendingY += dy;
      if (drag.frame === null) drag.frame = window.requestAnimationFrame(flushDrag);
    };
    const end = () => {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.frame !== null) window.cancelAnimationFrame(drag.frame);
      drag.frame = null;
      dragRef.current = null;
      setDragging(false);
      const dx = drag.pendingX;
      const dy = drag.pendingY;
      if (dx || dy) void api.drag(id, dx, dy).catch(() => undefined);
    };
    (globalThis as unknown as { __pinEndDrag?: () => void }).__pinEndDrag = end;
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", end);
    window.addEventListener("blur", end);
    return () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", end);
      window.removeEventListener("blur", end);
      delete (globalThis as unknown as { __pinEndDrag?: () => void }).__pinEndDrag;
    };
  }, [api, flushDrag, id]);

  const onRootMouseDown = (event: ReactMouseEvent) => {
    setMenu(null);
    if (event.button !== 0 || editing || closed || dragging || !loaded) return;
    const target = event.target as Element | null;
    if (target?.closest?.("[data-pin-ui]")) return;
    event.preventDefault();
    let x = Number(event.screenX) || 0;
    let y = Number(event.screenY) || 0;
    if (!x && !y) {
      x = Number(event.clientX) || 0;
      y = Number(event.clientY) || 0;
    }
    dragRef.current = { x, y, pendingX: 0, pendingY: 0, frame: null };
    setDragging(true);
  };

  /* ---- Wheel zoom ---- */
  const showZoom = useCallback((value: number) => {
    setZoomHint(`${Math.round(value * 100)}%`);
    if (zoomHintTimerRef.current !== null) window.clearTimeout(zoomHintTimerRef.current);
    zoomHintTimerRef.current = window.setTimeout(() => setZoomHint(null), PIN_ZOOM_HINT_MS);
  }, []);

  useEffect(() => {
    if (!loaded || phase !== "ready" || editing || dragging) return;
    const onWheel = (event: WheelEvent) => {
      const target = event.target as Element | null;
      if (target?.closest?.("[data-pin-ui]")) return;
      event.preventDefault();
      const next = nextZoom(zoom, event.deltaY, minZoom, maxZoom);
      if (Math.abs(next - zoom) < 0.001) return;
      pendingZoomRef.current = next;
      if (zoomFrameRef.current !== null) return;
      zoomFrameRef.current = window.requestAnimationFrame(() => {
        zoomFrameRef.current = null;
        const wanted = pendingZoomRef.current;
        pendingZoomRef.current = null;
        if (wanted === null) return;
        const seq = ++zoomSeqRef.current;
        void api.zoom(id, wanted).then(
          (result) => {
            if (seq !== zoomSeqRef.current || !result || result.ok === false) return;
            const applied = positiveNumber(result.zoom) || wanted;
            zoomRef.current = applied;
            setZoom(applied);
            if (typeof result.scrollable === "boolean") setScrollable(result.scrollable);
            showZoom(applied);
          },
          () => undefined
        );
      });
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, [api, dragging, editing, id, loaded, maxZoom, minZoom, phase, showZoom, zoom]);

  /* ---- Edit layout: ask Rust to add an external strip and preserve the image position ---- */
  useEffect(() => {
    if (!editing) return;
    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const bar = barRef.current;
      const palette = tool ? paletteRef.current : null;
      if (!bar || !api.editWindow) return;
      const barW = bar.offsetWidth;
      const barH = bar.offsetHeight;
      const paletteW = palette?.offsetWidth || 0;
      const paletteH = palette?.offsetHeight || 0;
      const width = Math.max(barW, paletteW) + 16;
      const height = scrollable ? 0 : barH + 12 + (palette ? paletteH + 12 : 0);
      const signature = `${width}x${height}`;
      if (signature === lastSignatureRef.current) return;
      lastSignatureRef.current = signature;
      const session = editSessionRef.current;
      void api
        .editWindow(id, true, height, width)
        .then((result) => {
          if (cancelled || session !== editSessionRef.current) return;
          if (!result || result.ok === false) {
            toastNow(pinFailureText(result, t("pin.editServiceUnavailable")), "error");
            return;
          }
          if (result.clamped && !forceCompact) {
            lastSignatureRef.current = "";
            setForceCompact(true);
            return;
          }
          setTopPad(positiveNumber(result.topPadding));
          setLeftPad(positiveNumber(result.leftPadding));
          if (Number.isFinite(Number(result.width)) && Number(result.width) > 0) {
            setEditImageWidth((current) => (current > 0 ? current : positiveNumber(result.width)));
          }
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, id, editing, tool, forceCompact, scrollable]);

  const enterEdit = useCallback(() => {
    if (!loaded || editing || closed || phase !== "ready") return;
    const image = imageRef.current;
    if (!image) return;
    setMenu(null);
    setColorPanel("none");
    setTool(null);
    toolRef.current = null;
    setForceCompact(false);
    lastSignatureRef.current = "";
    setTopPad(0);
    setLeftPad(0);
    setEditImageWidth(image.clientWidth);
    setEditImageHeight(image.clientHeight);
    editSessionRef.current += 1;
    setEditing(true);
  }, [closed, editing, loaded, phase]);

  const exitEdit = useCallback(() => {
    if (!editingRef.current) return;
    editingRef.current = false;
    const session = editSessionRef.current;
    setEditing(false);
    setTool(null);
    toolRef.current = null;
    setColorPanel("none");
    setPickingColor(false);
    setMenu(null);
    lastSignatureRef.current = "";
    void api.editWindow(id, false, 0, 0).finally(() => {
      if (session !== editSessionRef.current) return;
      setTopPad(0);
      setLeftPad(0);
      setEditImageWidth(0);
      setEditImageHeight(0);
      setForceCompact(false);
      setHistory({ canUndo: false, canRedo: false, hasAnnotations: false });
    });
  }, [api, id]);

  const annotationsPng = useCallback(() => {
    const editor = editorRef.current;
    const canvas = canvasRef.current;
    if (!editor || !canvas) return "";
    try {
      return (
        editor.renderToPng({
          x: 0,
          y: 0,
          width: Math.max(1, canvas.clientWidth),
          height: Math.max(1, canvas.clientHeight),
        }) || ""
      );
    } catch {
      return "";
    }
  }, []);

  const confirmEdit = useCallback(async () => {
    if (!editingRef.current || editBusy) return;
    setEditBusy(true);
    try {
      const result = await api.exportAnnotations(id, annotationsPng(), true);
      if (!result || result.ok === false) {
        toastNow(t("pin.toast.actionFailed", { error: pinFailureText(result, t("common.unknownError"), t("common.detailSeparator")) }), "error");
        return;
      }
      if (result.dataUrl) {
        setDataUrl(String(result.dataUrl));
        setLoaded(false);
      }
      const copied = result.clipboard !== false;
      exitEdit();
      toastNow(
        copied ? t("pin.toast.savedAndCopied") : t("pin.toast.savedCopyFailed"),
        copied ? "success" : "error"
      );
    } catch (reason) {
      toastNow(String(reason), "error");
    } finally {
      setEditBusy(false);
    }
  }, [api, annotationsPng, editBusy, exitEdit, id, t, toastNow]);

  const runSkill = useCallback(
    async (action: string, skillId = "") => {
      if (!editingRef.current || editBusy) return;
      setEditBusy(true);
      try {
        const result = await api.skill(id, makePinRequestId(), action, skillId, "auto", annotationsPng());
        if (!result || result.ok === false) {
          toastNow(t("pin.toast.actionFailed", { error: pinFailureText(result, t("common.unknownError"), t("common.detailSeparator")) }), "error");
          return;
        }
        toastNow(t("pin.toast.resultSent"), "info");
      } catch (reason) {
        toastNow(t("pin.toast.actionFailed", { error: String(reason) }), "error");
      } finally {
        setEditBusy(false);
      }
    },
    [annotationsPng, api, editBusy, id, t, toastNow]
  );

  const copyImage = useCallback(async () => {
    try {
      const result = await api.copy(id);
      if (result && result.ok) {
        toastNow(t("pin.toast.copied"), "success");
        return;
      }
      toastNow(t("pin.toast.copyFailedDetail", { error: pinFailureText(result, t("common.unknownError")) }), "error");
    } catch (reason) {
      toastNow(t("pin.toast.copyFailedDetail", { error: String(reason) }), "error");
    }
  }, [api, id, t, toastNow]);

  /* ---- Color panel / eyedropper ---- */
  const updateHsv = useCallback((next: { h: number; s: number; v: number }) => {
    setHsv(next);
    const [r, g, b] = hsvToRgb(next.h, next.s, next.v);
    setOption("color", rgbToHex(r, g, b));
  }, [setOption]);

  const updateRgb = (channel: 0 | 1 | 2, raw: string) => {
    const [r, g, b] = hexToRgb(options.color);
    const value = clamp(Number(raw) || 0, 0, 255);
    const next = channel === 0 ? [value, g, b] : channel === 1 ? [r, value, b] : [r, g, value];
    setOption("color", rgbToHex(next[0], next[1], next[2]));
    setHsv(rgbToHsv(next[0], next[1], next[2]));
  };

  useEffect(() => {
    if (!pickingColor) return;
    const onPick = (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = imageRef.current?.getBoundingClientRect();
      let color: string | null = null;
      if (rect && rect.width > 0 && editorRef.current) {
        try {
          color = editorRef.current.sampleColor(event.clientX - rect.left, event.clientY - rect.top);
        } catch {
          color = null;
        }
      }
      setPickingColor(false);
      if (color) {
        setOption("color", color);
        setHsv(rgbToHsv(...hexToRgb(color)));
        toastNow(t("pin.toast.colorPicked", { color }), "success");
      } else {
        toastNow(t("pin.toast.colorUnavailable"), "error");
      }
    };
    document.addEventListener("pointerdown", onPick, true);
    return () => document.removeEventListener("pointerdown", onPick, true);
  }, [pickingColor, setOption, t, toastNow]);

  useEffect(() => {
    if (colorPanel === "none") return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest?.(".pin-color-area")) setColorPanel("none");
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [colorPanel]);

  /* ---- Keyboard: undo/redo, Esc ladder ---- */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const active = event.target as HTMLElement | null;
      const typing = !!active?.matches?.("textarea, input, [contenteditable='true']");
      if (editing && !typing && (event.ctrlKey || event.metaKey) && !event.altKey) {
        const key = String(event.key || "").toLowerCase();
        if (key === "z" && !event.shiftKey) {
          event.preventDefault();
          editorRef.current?.undo();
          return;
        }
        if (key === "y" || (key === "z" && event.shiftKey)) {
          event.preventDefault();
          editorRef.current?.redo();
          return;
        }
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      if (editingRef.current) {
        if (pickingColor) setPickingColor(false);
        else if (colorPanel === "custom") setColorPanel("preset");
        else if (colorPanel === "preset") setColorPanel("none");
        else if (toolRef.current) selectTool(null);
        else exitEdit();
        return;
      }
      if (menu) {
        setMenu(null);
        return;
      }
      closePin();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [closePin, colorPanel, editing, exitEdit, menu, pickingColor, selectTool]);

  const isCompact = compact || forceCompact;
  const customSkillList = useMemo(() => customSkills, [customSkills]);
  const backgroundLabel = (color: string) =>
    color === ""
      ? t("pin.textBg.none")
      : color === "#ffffff"
        ? t("capture.bg.white")
        : color === "#fde047"
          ? t("capture.bg.yellow")
          : t("capture.bg.black");

  if (closed) return null;
  const paletteAbove = topPad > 0 || scrollable;
  const chromeStyle: CSSProperties | undefined = editing
    ? scrollable
      ? { position: "fixed", left: leftPad + 8, bottom: 10 }
      : { position: "absolute", left: leftPad + 8, top: topPad > 0 ? 4 : editImageHeight + 4 }
    : undefined;
  const stageStyle: CSSProperties = editing && editImageWidth > 0 ? { width: editImageWidth } : { width: "100%" };
  const toolStyleBase = "pin-tool";
  const [r, g, b] = hexToRgb(options.color);
  const popoverClass = topPad > 0 ? "pin-color-popover is-down" : "pin-color-popover is-up";

  const palette = tool ? (
    <div
      ref={paletteRef}
      className="pin-palette flex items-center gap-1.5 rounded-xl border border-border bg-card px-2 py-1.5 text-ink shadow-float"
      role="toolbar"
      aria-label={t("capture.palette.aria")}
      data-testid="capture-palette"
    >
      {tool === "shape" ? (
        <div className="flex items-center gap-1" role="group">
          {([
            ["rect", Square, "capture.shape.rect"],
            ["circle", Circle, "capture.shape.circle"],
            ["line", Minus, "capture.shape.line"],
          ] as const).map(([mode, Icon, key]) => (
            <button
              key={mode}
              type="button"
              data-shape={mode}
              title={t(key)}
              aria-label={t(key)}
              aria-pressed={options.shapeMode === mode}
              className={cn("pin-mini-toggle", options.shapeMode === mode && "is-active")}
              onClick={() => setOption("shapeMode", mode as ShapeMode)}
            >
              <Icon size={14} aria-hidden="true" />
            </button>
          ))}
          {options.shapeMode !== "line" ? (
            <>
              <span className="pin-sep" />
              {(["outline", "fill"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={options.fill === mode}
                  className={cn("pin-text-toggle", options.fill === mode && "is-active")}
                  onClick={() => setOption("fill", mode)}
                >
                  {t(`capture.fill.${mode}`)}
                </button>
              ))}
            </>
          ) : null}
        </div>
      ) : null}
      {tool === "shape" || tool === "arrow" || tool === "pen" ? (
        <label className="pin-range-group">
          <span>{t("capture.width")}</span>
          <input
            type="range"
            min={1}
            max={20}
            value={options.width}
            aria-label={t("capture.widthAria")}
            onChange={(event) => setOption("width", Number(event.target.value))}
          />
          <span className="pin-range-value">{options.width}</span>
        </label>
      ) : null}
      {tool === "text" || tool === "number" ? (
        <>
          <label className="pin-range-group">
            <span>{t("capture.fontSize")}</span>
            <input
              type="range"
              min={12}
              max={72}
              value={options.fontSize}
              aria-label={t("capture.fontSize")}
              onChange={(event) => setOption("fontSize", Number(event.target.value))}
            />
            <span className="pin-range-value">{options.fontSize}</span>
          </label>
          <button
            type="button"
            className={cn("pin-mini-toggle", options.bold && "is-active")}
            aria-label={t("capture.bold")}
            title={t("capture.bold")}
            aria-pressed={options.bold}
            onClick={() => setOption("bold", !options.bold)}
          >
            <Bold size={14} aria-hidden="true" />
          </button>
        </>
      ) : null}
      {tool === "text" ? (
        <div className="flex items-center gap-1" role="group" aria-label={t("capture.textBackground")}>
          <span className="px-0.5 text-[11px] font-medium text-ink-muted">{t("capture.background")}</span>
          {TEXT_BACKGROUNDS.map((color, index) => (
            <button
              key={color || "none"}
              type="button"
              title={backgroundLabel(color)}
              aria-label={backgroundLabel(color)}
              aria-pressed={options.textBg === color}
              className={cn("pin-bg-swatch", options.textBg === color && "is-active")}
              style={color ? { backgroundColor: color } : undefined}
              data-bg-color={color}
              onClick={() => setOption("textBg", color)}
            >
              {index === 0 ? <X size={10} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      ) : null}
      {tool === "mosaic" ? (
        <label className="pin-range-group">
          <span>{t("capture.mosaicSize")}</span>
          <input
            type="range"
            min={2}
            max={30}
            value={options.mosaicSize}
            aria-label={t("capture.mosaicSize")}
            onChange={(event) => setOption("mosaicSize", Number(event.target.value))}
          />
          <span className="pin-range-value">{options.mosaicSize}</span>
        </label>
      ) : null}
      {tool !== "mosaic" ? (
        <div className="pin-color-area relative">
          <button
            type="button"
            data-testid="palette-color-button"
            className="pin-color-button"
            aria-label={t("capture.currentColor")}
            title={t("capture.colorWithValue", { color: options.color })}
            aria-expanded={colorPanel !== "none"}
            onClick={() => {
              if (colorPanel === "none") {
                setColorPanel("preset");
              } else {
                setColorPanel("none");
              }
            }}
          >
            <span className="pin-swatch" style={{ backgroundColor: options.color }} />
            <ChevronDown size={12} aria-hidden="true" />
          </button>
          {colorPanel !== "none" ? (
            colorPanel === "preset" ? (
              <div className={popoverClass} role="dialog" aria-label={t("capture.presetColors")} data-testid="palette-color-popover">
                <div className="grid grid-cols-5 gap-1.5">
                  {PRESET_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      data-color={color}
                      aria-label={t("pin.colorWithValue", { color })}
                      aria-pressed={options.color === color}
                      className={cn("pin-preset-color", options.color.toLowerCase() === color && "is-active")}
                      style={{ backgroundColor: color }}
                      onClick={() => {
                        setOption("color", color);
                        setHsv(rgbToHsv(...hexToRgb(color)));
                        setColorPanel("none");
                      }}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  data-testid="palette-color-custom"
                  className="mt-2 flex h-7 w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-background text-[11px] font-medium text-ink hover:bg-muted"
                  onClick={() => {
                    setHsv(rgbToHsv(...hexToRgb(options.color)));
                    setColorPanel("custom");
                  }}
                >
                  <span className="pin-rainbow-dot" aria-hidden="true" />
                  {t("capture.custom")}
                </button>
              </div>
            ) : (
              <div className={cn(popoverClass, "pin-custom-color")} role="dialog" aria-label={t("capture.customColor")} data-testid="palette-custom-color">
                <label className="pin-custom-row">
                  <span>{t("capture.hue")}</span>
                  <input type="range" min={0} max={359} value={Math.round(hsv.h)} aria-label={t("capture.hue")} onChange={(event) => updateHsv({ ...hsv, h: Number(event.target.value) })} />
                </label>
                <label className="pin-custom-row">
                  <span>{t("pin.hsv.saturation")}</span>
                  <input type="range" min={0} max={100} value={Math.round(hsv.s)} aria-label={t("pin.hsv.saturation")} onChange={(event) => updateHsv({ ...hsv, s: Number(event.target.value) })} />
                </label>
                <label className="pin-custom-row">
                  <span>{t("pin.hsv.value")}</span>
                  <input type="range" min={0} max={100} value={Math.round(hsv.v)} aria-label={t("pin.hsv.value")} onChange={(event) => updateHsv({ ...hsv, v: Number(event.target.value) })} />
                </label>
                <div className="mt-1 flex items-center gap-1.5">
                  {([r, g, b] as const).map((value, index) => (
                    <input
                      key={index}
                      type="number"
                      min={0}
                      max={255}
                      value={value}
                      aria-label={[t("capture.rgb.red"), t("capture.rgb.green"), t("capture.rgb.blue")][index]}
                      className="h-7 w-[52px] rounded-md border border-border bg-background px-1.5 text-center font-mono text-[11px] text-foreground outline-none focus:border-border-strong"
                      onChange={(event) => updateRgb(index as 0 | 1 | 2, event.target.value)}
                    />
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[10px] text-ink-muted">
                    <span className="pin-custom-preview pin-swatch" style={{ backgroundColor: options.color }} aria-hidden="true" />
                    <span className="font-mono">{options.color}</span>
                  </span>
                  <button
                    type="button"
                    data-testid="palette-eyedropper"
                    className="flex h-7 items-center gap-1 rounded-lg border border-border bg-background px-2 text-[11px] font-medium text-ink hover:bg-muted"
                    onClick={() => {
                      setColorPanel("none");
                      setPickingColor(true);
                    }}
                  >
                    <Pipette size={13} aria-hidden="true" />
                    {t("capture.eyedropper")}
                  </button>
                </div>
              </div>
            )
          ) : null}
        </div>
      ) : null}
    </div>
  ) : null;

  const undoRedoDisabled = editBusy;

  return (
    <div
      data-testid="pin-root"
      className={cn(
        "pin-root relative h-full w-full select-none overflow-hidden font-ui",
        scrollable && "overflow-y-auto",
        dragging && "is-dragging",
        pickingColor && "is-picking-color",
        closed && "is-closing"
      )}
      style={{ paddingTop: editing ? topPad : 0, paddingLeft: editing ? leftPad : 0 }}
      onMouseDown={onRootMouseDown}
      onDoubleClick={(event) => {
        const target = event.target as Element | null;
        if (editing || target?.closest?.("[data-pin-ui]")) return;
        closePin();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (editing || closed) {
          setMenu(null);
          return;
        }
        const width = 132;
        const height = 84;
        setMenu({
          x: Math.max(4, Math.min(event.clientX, window.innerWidth - width - 4)),
          y: Math.max(4, Math.min(event.clientY, window.innerHeight - height - 4)),
        });
      }}
    >
      {phase === "error" ? (
        <div data-testid="pin-error" role="alert" data-pin-ui className="pin-error absolute inset-x-3 top-1/2 z-40 mx-auto max-w-md -translate-y-1/2 rounded-2xl border border-border-strong bg-card p-4 text-sm text-ink shadow-float">
          <p className="font-medium text-danger">{error || t("pin.loadFailed")}</p>
          {errorHint ? <p className="mt-1 text-xs leading-5 text-ink-muted">{errorHint}</p> : null}
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={closePin}>
            {t("common.close")}
          </Button>
        </div>
      ) : (
        <div
          className="pin-stage relative"
          style={stageStyle}
        >
          <img
            ref={imageRef}
            data-testid="pin-image"
            src={dataUrl || undefined}
            alt=""
            draggable={false}
            hidden={!dataUrl}
            className={cn("pin-image block h-auto w-full select-none", !editing && "cursor-grab")}
            style={editing && editImageWidth > 0 ? { width: editImageWidth } : undefined}
            onLoad={() => {
              setLoaded(true);
              const image = imageRef.current;
              if (image && (!sourceSize.width || !sourceSize.height)) {
                setSourceSize({ width: image.naturalWidth, height: image.naturalHeight });
              }
              if (editingRef.current) layoutCanvas();
            }}
            onError={() => {
              if (!loaded) showError(t("pin.loadFailed"), "");
            }}
          />
          {editing ? (
            <canvas
              ref={canvasRef}
              data-testid="pin-annotations"
              aria-hidden="true"
              className="pin-edit-canvas absolute left-0 top-0 z-10 block"
            />
          ) : null}
        </div>
      )}

      {phase === "ready" && !editing && loaded ? (
        <div
          data-testid="pin-toolbar"
          data-pin-ui
          className="pin-actions absolute right-1.5 top-1.5 z-20 flex items-center gap-0.5"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon"
            data-testid="pin-edit"
            className="pin-icon-action h-8 w-8"
            title={t("pin.edit")}
            aria-label={t("pin.edit")}
            onClick={enterEdit}
          >
            <Pencil size={17} aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            data-testid="pin-copy"
            className="pin-icon-action h-8 w-8"
            title={t("pin.copyImage")}
            aria-label={t("pin.copyImage")}
            onClick={() => void copyImage()}
          >
            <Copy size={17} aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            data-testid="pin-close"
            className="pin-icon-action h-8 w-8"
            title={t("pin.closeHint")}
            aria-label={t("pin.closeHint")}
            onClick={closePin}
          >
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      {editing ? (
        <div
          className={cn("pin-chrome z-30 flex w-max flex-col gap-2", isCompact && "is-compact")}
          data-pin-ui
          style={chromeStyle}
        >
          {paletteAbove ? palette : null}
          <div
            ref={barRef}
            role="toolbar"
            aria-label={t("pin.editBarAria")}
            data-testid="pin-edit-bar"
            className="pin-bar flex w-max items-center gap-0.5 rounded-xl border border-border bg-card px-1 py-1 text-ink shadow-float"
          >
            {([
              ["shape", Square, "capture.shape"],
              ["arrow", ArrowUpRight, "capture.arrow"],
              ["pen", PenLine, "capture.pen"],
              ["text", Type, "capture.text"],
              ["number", Hash, "capture.number"],
              ["mosaic", Grid2X2, "capture.mosaic"],
            ] as const).map(([id, Icon, key]) => (
              <button
                key={id}
                type="button"
                data-edit-tool={id}
                title={t(key)}
                aria-label={t(key)}
                aria-pressed={tool === id}
                disabled={editBusy}
                className={cn(toolStyleBase, tool === id && "is-active")}
                onClick={() => selectTool(id as AnnotationTool)}
              >
                <Icon size={15} aria-hidden="true" />
                <span className="pin-label">{t(key)}</span>
              </button>
            ))}
            <span className="pin-bar-sep" aria-hidden="true" />
            <button type="button" data-edit-skill="ocr" title={t("capture.ocr")} aria-label={t("capture.ocr")} disabled={editBusy} className={toolStyleBase} onClick={() => void runSkill("ocr")}>
              <ScanText size={15} aria-hidden="true" />
              <span className="pin-label">{t("capture.ocr")}</span>
            </button>
            <button type="button" data-edit-skill="translate" title={t("capture.translate")} aria-label={t("capture.translate")} disabled={editBusy} className={toolStyleBase} onClick={() => void runSkill("translate")}>
              <Languages size={15} aria-hidden="true" />
              <span className="pin-label">{t("capture.translate")}</span>
            </button>
            <button type="button" data-edit-skill="explain" title={t("capture.explain")} aria-label={t("capture.explain")} disabled={editBusy} className={toolStyleBase} onClick={() => void runSkill("explain")}>
              <ImageIcon size={15} aria-hidden="true" />
              <span className="pin-label">{t("capture.explain")}</span>
            </button>
            {customSkillList.map((skill) => (
              <button
                key={skill.id}
                type="button"
                data-edit-skill="custom"
                data-skill-id={skill.id}
                title={skill.label || skill.id}
                aria-label={skill.label || skill.id}
                disabled={editBusy}
                className={toolStyleBase}
                onClick={() => void runSkill("custom", skill.id)}
              >
                <Sparkles size={15} aria-hidden="true" />
                <span className="pin-label">{skill.label || skill.id}</span>
              </button>
            ))}
            <span className="pin-bar-sep" aria-hidden="true" />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-testid="pin-edit-undo"
              className="pin-bar-btn h-8 w-8"
              title={t("capture.undoHint")}
              aria-label={t("capture.undo")}
              disabled={editBusy || undoRedoDisabled || !history.canUndo}
              onClick={() => editorRef.current?.undo()}
            >
              <Undo2 size={16} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-testid="pin-edit-redo"
              className="pin-bar-btn h-8 w-8"
              title={t("capture.redoHint")}
              aria-label={t("capture.redo")}
              disabled={editBusy || undoRedoDisabled || !history.canRedo}
              onClick={() => editorRef.current?.redo()}
            >
              <Redo2 size={16} aria-hidden="true" />
            </Button>
            <span className="pin-bar-sep" aria-hidden="true" />
            <button type="button" data-testid="pin-edit-cancel" disabled={editBusy} title={t("pin.cancelEditHint")} aria-label={t("common.cancel")} className="pin-tool pin-cancel" onClick={exitEdit}>
              <X size={16} aria-hidden="true" />
              <span className="pin-label">{t("common.cancel")}</span>
            </button>
            <button type="button" data-testid="pin-edit-confirm" disabled={editBusy} title={t("pin.confirmHint")} aria-label={t("pin.confirmHint")} className="pin-tool pin-confirm" onClick={() => void confirmEdit()}>
              <Check size={16} aria-hidden="true" />
              <span className="pin-label">{t("pin.confirmHint")}</span>
            </button>
          </div>
          {paletteAbove ? null : palette}
        </div>
      ) : null}

      {zoomHint && !editing ? (
        <div
          data-testid="pin-zoom"
          role="status"
          className="pin-zoom-hint pointer-events-none absolute bottom-3 left-1/2 z-30 -translate-x-1/2 rounded-full bg-foreground px-3 py-1 font-mono text-[11px] font-semibold text-card shadow-float"
        >
          {zoomHint}
        </div>
      ) : null}

      {toast ? (
        <div
          data-testid="pin-toast"
          role="status"
          data-pin-ui
          data-tone={toast.tone}
          className={cn(
            "pin-toast absolute bottom-3 left-1/2 z-50 -translate-x-1/2 rounded-xl border px-3 py-1.5 text-xs shadow-float",
            toast.tone === "error"
              ? "border-danger bg-danger text-danger-foreground"
              : "border-border-strong bg-card text-ink"
          )}
        >
          {toast.message}
        </div>
      ) : null}

      {menu && !editing ? (
        <div
          data-testid="pin-context-menu"
          data-pin-ui
          role="menu"
          className="pin-menu absolute z-40 min-w-[124px] rounded-xl border border-border-strong bg-card p-1 text-xs text-ink shadow-float"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <button type="button" role="menuitem" data-pin-action="copy" className="pin-menu-item" onClick={() => { setMenu(null); void copyImage(); }}>
            <Copy size={14} aria-hidden="true" />
            {t("pin.menuCopy")}
          </button>
          <button type="button" role="menuitem" data-pin-action="close" className="pin-menu-item" onClick={() => { setMenu(null); closePin(); }}>
            <X size={14} aria-hidden="true" />
            {t("common.close")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
