/* Annotation property palette for the capture overlay (contract §11.10).
 *
 * Groups shown per active tool:
 *   shape  → [rect|circle|line] [outline|fill]* width color
 *   arrow  → width color
 *   pen    → width color
 *   text   → font size bold [background] color
 *   number → font size bold color
 *   mosaic → block size
 * (* fill is hidden for the line shape.) Colour is always the last group and
 * opens the QQ-style preset popover → custom HSV/RGB panel → eyedropper.
 */
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, RefObject } from "react";
import { Bold, ChevronDown, Circle, Minus, Pipette, Square, X } from "lucide-react";

import type { AnnotationOptions } from "@/lib/annotation-editor";
import {
  PRESET_COLORS,
  PRESET_COLOR_LABEL_KEYS,
  TEXT_BACKGROUNDS,
  TEXT_BACKGROUND_LABEL_KEYS,
  hsvToRgb,
  parseHexColor,
  rgbToHex,
  rgbToHsv,
  type Hsv,
  type Rgb,
} from "@/lib/capture/color";
import { clamp } from "@/lib/capture/model";
import type { CaptureSnapshot } from "@/hooks/useCaptureSession";
import type { TranslateFunction } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface CapturePaletteProps {
  snapshot: CaptureSnapshot;
  t: TranslateFunction;
  paletteRef: RefObject<HTMLDivElement>;
  visible: boolean;
  onOption(key: keyof AnnotationOptions, value: unknown): void;
  onShapeMode(mode: string): void;
  onColorPanel(panel: "none" | "preset" | "custom"): void;
  onPickColor(): void;
}

const SHAPE_BUTTONS = [
  { mode: "rect", icon: Square, labelKey: "capture.shape.rect" },
  { mode: "circle", icon: Circle, labelKey: "capture.shape.circle" },
  { mode: "line", icon: Minus, labelKey: "capture.shape.line" },
] as const;

const RGB_FIELDS = [
  { channel: "r", labelKey: "capture.rgb.red" },
  { channel: "g", labelKey: "capture.rgb.green" },
  { channel: "b", labelKey: "capture.rgb.blue" },
] as const;

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || !element.tagName) return false;
  const tag = element.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select";
}

export function CapturePalette({
  snapshot,
  t,
  paletteRef,
  visible,
  onOption,
  onShapeMode,
  onColorPanel,
  onPickColor,
}: CapturePaletteProps) {
  const tool = snapshot.tool;
  const options = snapshot.options;
  const [hsv, setHsv] = useState<Hsv>(() => {
    const parsed = parseHexColor(options.color);
    return parsed ? rgbToHsv(parsed.r, parsed.g, parsed.b) : { hue: 0, saturation: 1, value: 1 };
  });
  const [rgb, setRgb] = useState<Rgb>(() => parseHexColor(options.color) || { r: 239, g: 68, b: 68 });
  const [rgbDrafts, setRgbDrafts] = useState<Partial<Record<keyof Rgb, string>>>({});
  const hsvDraggingRef = useRef(false);
  const hueDraggingRef = useRef(false);

  /* Opening the custom panel seeds HSV from the current colour; later edits
   * inside the panel keep their own HSV state (so dragging through grey/black
   * does not lose the hue). */
  useEffect(() => {
    setRgbDrafts({});
    if (snapshot.colorPanel === "custom") {
      const parsed = parseHexColor(snapshot.options.color) || { r: 239, g: 68, b: 68 };
      setRgb(parsed);
      setHsv(rgbToHsv(parsed.r, parsed.g, parsed.b));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.colorPanel]);

  const customHex = rgbToHex(rgb.r, rgb.g, rgb.b);
  const currentColor = String(options.color || "#ef4444").toLowerCase();

  const applyHsv = (next: Hsv) => {
    const clampedHsv: Hsv = {
      hue: ((next.hue % 360) + 360) % 360,
      saturation: clamp(next.saturation, 0, 1),
      value: clamp(next.value, 0, 1),
    };
    setHsv(clampedHsv);
    const nextRgb = hsvToRgb(clampedHsv.hue, clampedHsv.saturation, clampedHsv.value);
    setRgb(nextRgb);
    onOption("color", rgbToHex(nextRgb.r, nextRgb.g, nextRgb.b));
  };

  const updateHsvFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    applyHsv({
      hue: hsv.hue,
      saturation: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      value: 1 - clamp((event.clientY - rect.top) / rect.height, 0, 1),
    });
  };

  const updateHueFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    applyHsv({
      hue: clamp((event.clientX - rect.left) / rect.width, 0, 1) * 360,
      saturation: hsv.saturation,
      value: hsv.value,
    });
  };

  const capturePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is an optimisation only */
    }
  };

  const onHsvPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    hsvDraggingRef.current = true;
    capturePointer(event);
    updateHsvFromPointer(event);
  };

  const onHsvPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!hsvDraggingRef.current) return;
    event.preventDefault();
    updateHsvFromPointer(event);
  };

  const stopHsvDrag = () => {
    hsvDraggingRef.current = false;
  };

  const onHuePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    hueDraggingRef.current = true;
    capturePointer(event);
    updateHueFromPointer(event);
  };

  const onHuePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!hueDraggingRef.current) return;
    event.preventDefault();
    updateHueFromPointer(event);
  };

  const stopHueDrag = () => {
    hueDraggingRef.current = false;
  };

  const applyRgbChannel = (channel: keyof Rgb, raw: string) => {
    const parsed = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(parsed)) return;
    const value = Math.round(clamp(parsed, 0, 255));
    const next: Rgb = { ...rgb, [channel]: value };
    setRgb(next);
    setHsv(rgbToHsv(next.r, next.g, next.b));
    onOption("color", rgbToHex(next.r, next.g, next.b));
  };

  const hasShape = tool === "shape";
  const hasWidth = tool === "shape" || tool === "arrow" || tool === "pen";
  const hasFont = tool === "text" || tool === "number";
  const hasTextBg = tool === "text";
  const hasMosaic = tool === "mosaic";
  const hasColor = tool !== null && tool !== "mosaic";
  const showFill = hasShape && options.shapeMode !== "line";

  const hsvCursorStyle: CSSProperties = {
    left: `${hsv.saturation * 100}%`,
    top: `${(1 - hsv.value) * 100}%`,
  };
  const hueThumbStyle: CSSProperties = { left: `${(hsv.hue / 360) * 100}%` };

  return (
    <>
      <div
        ref={paletteRef}
        id="capture-palette"
        data-testid="capture-palette"
        className="capture-palette"
        role="toolbar"
        aria-label={t("capture.palette.aria")}
        hidden={!visible}
      >
        {hasShape ? (
          <div
            className="palette-group palette-shapes-group"
            id="palette-shapes"
            role="group"
            aria-label={t("capture.shape")}
          >
            {SHAPE_BUTTONS.map(({ mode, icon: Icon, labelKey }) => {
              const active = options.shapeMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  className={cn("palette-shape palette-icon-toggle", active && "is-active")}
                  data-shape={mode}
                  title={t(labelKey)}
                  aria-label={t(labelKey)}
                  aria-pressed={active}
                  onClick={() => onShapeMode(mode)}
                >
                  <Icon size={15} strokeWidth={1.8} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        ) : null}

        {showFill ? (
          <div
            className="palette-group palette-segmented"
            id="palette-fill"
            role="group"
            aria-label={t("capture.fillMode")}
          >
            {(["outline", "fill"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={cn("palette-seg", options.fill === mode && "is-active")}
                data-fill={mode}
                aria-pressed={options.fill === mode}
                onClick={() => onOption("fill", mode)}
              >
                {t(`capture.fill.${mode}`)}
              </button>
            ))}
          </div>
        ) : null}

        {hasWidth ? (
          <div
            className="palette-group palette-field"
            id="palette-width-group"
            role="group"
            aria-label={t("capture.width")}
          >
            <span className="palette-label">{t("capture.width")}</span>
            <input
              type="range"
              id="palette-width"
              min={1}
              max={20}
              step={1}
              value={options.width}
              aria-label={t("capture.widthAria")}
              onChange={(event) => onOption("width", Number(event.target.value))}
            />
            <span className="palette-value" id="palette-width-value">
              {options.width} px
            </span>
          </div>
        ) : null}

        {hasFont ? (
          <>
            <div
              className="palette-group palette-field"
              id="palette-font-size-group"
              role="group"
              aria-label={t("capture.fontSize")}
            >
              <span className="palette-label">{t("capture.fontSize")}</span>
              <input
                type="range"
                id="palette-font-size"
                min={12}
                max={72}
                step={1}
                value={options.fontSize}
                aria-label={t("capture.fontSize")}
                onChange={(event) => onOption("fontSize", Number(event.target.value))}
              />
              <span className="palette-value" id="palette-font-size-value">
                {options.fontSize} px
              </span>
            </div>
            <div className="palette-group" role="group" aria-label={t("capture.bold")}>
              <button
                type="button"
                className={cn("palette-toggle palette-icon-toggle", options.bold && "is-active")}
                id="palette-bold"
                aria-pressed={options.bold}
                title={t("capture.bold")}
                aria-label={t("capture.bold")}
                onClick={() => onOption("bold", !options.bold)}
              >
                <Bold size={14} strokeWidth={2} aria-hidden="true" />
                <span className="capture-sr-only">{t("capture.bold")}</span>
              </button>
            </div>
          </>
        ) : null}

        {hasTextBg ? (
          <div
            className="palette-group palette-bg-group"
            id="palette-text-bg"
            role="group"
            aria-label={t("capture.textBackground")}
          >
            <span className="palette-label">{t("capture.background")}</span>
            {TEXT_BACKGROUNDS.map((value) => {
              const active = (options.textBg || "") === value;
              const label = t(TEXT_BACKGROUND_LABEL_KEYS[value] || "pin.textBg.none");
              return (
                <button
                  key={value || "none"}
                  type="button"
                  className={cn("palette-bg", active && "is-active")}
                  data-bg-color={value}
                  aria-pressed={active}
                  title={label}
                  aria-label={label}
                  style={value ? { backgroundColor: value } : undefined}
                  onClick={() => onOption("textBg", value)}
                >
                  {value === "" ? <X size={10} aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        ) : null}

        {hasColor ? (
          <div
            className="palette-group palette-color-group"
            id="palette-color-group"
            role="group"
            aria-label={t("capture.color")}
          >
            <button
              type="button"
              className="palette-color-button"
              id="palette-color-button"
              data-testid="palette-color-button"
              title={t("capture.colorWithValue", { color: currentColor })}
              aria-label={t("capture.color")}
              aria-haspopup="dialog"
              aria-expanded={snapshot.colorPanel !== "none"}
              onClick={() => onColorPanel(snapshot.colorPanel === "preset" ? "none" : "preset")}
            >
              <span
                className="palette-color-swatch"
                id="palette-color-swatch"
                style={{ backgroundColor: currentColor }}
                aria-hidden="true"
              />
              <ChevronDown size={13} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        ) : null}

        {hasMosaic ? (
          <div
            className="palette-group palette-field"
            id="palette-mosaic-size-group"
            role="group"
            aria-label={t("capture.mosaicSize")}
          >
            <span className="palette-label">{t("capture.mosaic")}</span>
            <input
              type="range"
              id="palette-mosaic-size"
              min={2}
              max={30}
              step={1}
              value={options.mosaicSize}
              aria-label={t("capture.mosaicSize")}
              onChange={(event) => onOption("mosaicSize", Number(event.target.value))}
            />
            <span className="palette-value" id="palette-mosaic-size-value">
              {options.mosaicSize} px
            </span>
          </div>
        ) : null}
      </div>

      {visible && snapshot.colorPanel === "preset" ? (
        <div
          className="palette-color-popover capture-color-popover"
          id="palette-color-popover"
          data-testid="palette-color-popover"
          role="dialog"
          aria-label={t("capture.presetColors")}
        >
          <div className="palette-color-grid" role="group" aria-label={t("capture.presetColors")}>
            {PRESET_COLORS.map((color, index) => {
              const active = currentColor === color;
              const label = t(PRESET_COLOR_LABEL_KEYS[index]);
              return (
                <button
                  key={color}
                  type="button"
                  className={cn("palette-color", active && "is-active")}
                  data-color={color}
                  title={label}
                  aria-label={label}
                  aria-pressed={active}
                  style={{ backgroundColor: color }}
                  onClick={() => {
                    onOption("color", color);
                    onColorPanel("none");
                  }}
                />
              );
            })}
          </div>
          <button
            type="button"
            className="palette-color-custom"
            id="palette-color-custom"
            data-testid="palette-color-custom"
            title={t("capture.customColor")}
            aria-label={t("capture.customColor")}
            onClick={() => onColorPanel("custom")}
          >
            <span className="palette-color-custom-rainbow" aria-hidden="true" />
            <span className="palette-color-custom-label">{t("capture.custom")}</span>
          </button>
        </div>
      ) : null}

      {visible && snapshot.colorPanel === "custom" ? (
        <div
          className="palette-custom-color capture-custom-color"
          id="palette-custom-color"
          data-testid="palette-custom-color"
          role="dialog"
          aria-label={t("capture.customColor")}
        >
          <div
            className="palette-hsv"
            id="palette-hsv"
            aria-label={t("capture.saturationValue")}
            style={{ backgroundColor: `hsl(${Math.round(hsv.hue)}, 100%, 50%)` }}
            onPointerDown={onHsvPointerDown}
            onPointerMove={onHsvPointerMove}
            onPointerUp={stopHsvDrag}
            onPointerCancel={stopHsvDrag}
          >
            <span className="palette-hsv-cursor" id="palette-hsv-cursor" style={hsvCursorStyle} />
          </div>
          <div
            className="palette-hue"
            id="palette-hue"
            aria-label={t("capture.hue")}
            onPointerDown={onHuePointerDown}
            onPointerMove={onHuePointerMove}
            onPointerUp={stopHueDrag}
            onPointerCancel={stopHueDrag}
          >
            <span className="palette-hue-thumb" id="palette-hue-thumb" style={hueThumbStyle} />
          </div>
          <div className="palette-rgb-row">
            {RGB_FIELDS.map(({ channel, labelKey }) => (
              <label key={channel} className="palette-rgb-field">
                {channel.toUpperCase()}
                <input
                  type="number"
                  id={`palette-rgb-${channel}`}
                  min={0}
                  max={255}
                  step={1}
                  value={rgbDrafts[channel] ?? String(rgb[channel])}
                  aria-label={t(labelKey)}
                  onChange={(event) => {
                    const raw = event.target.value;
                    setRgbDrafts((previous) => ({ ...previous, [channel]: raw }));
                    applyRgbChannel(channel, raw);
                  }}
                  onBlur={(event) => {
                    /* out-of-range / empty input snaps back to the clamped value */
                    if (!isTypingTarget(event.target)) return;
                    applyRgbChannel(channel, event.target.value);
                    setRgbDrafts((previous) => {
                      const next = { ...previous };
                      delete next[channel];
                      return next;
                    });
                  }}
                />
              </label>
            ))}
          </div>
          <div className="palette-custom-footer">
            <span
              className="palette-custom-preview"
              id="palette-custom-preview"
              style={{ backgroundColor: customHex }}
              title={t("capture.currentColor")}
              aria-label={t("capture.currentColor")}
            />
            <span className="capture-color-hex" aria-hidden="true">
              {customHex}
            </span>
            <button
              type="button"
              className="palette-eyedropper"
              id="palette-eyedropper"
              data-testid="palette-eyedropper"
              title={t("capture.eyedropper")}
              aria-label={t("capture.eyedropper")}
              onClick={onPickColor}
            >
              <Pipette size={13} strokeWidth={1.9} aria-hidden="true" />
              <span>{t("capture.eyedropper")}</span>
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
