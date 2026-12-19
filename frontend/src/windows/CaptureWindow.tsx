/* React capture overlay window (R2 P5).
 *
 * One instance runs per monitor (`capture.html?monitor=N`). The transparent
 * window is created once and reused; `capture-armed` asks the page to reload
 * the frozen screenshot, and `capture_ready` is only reported after the image
 * has been painted (contract §10.1 — no black/white flash).
 *
 * Layer order mirrors the legacy page: frozen screenshot → transparent
 * annotation canvas → dimming mask → hover highlight → selection outline and
 * handles → floating toolbar / palette / popovers / loupe / toast. All ids and
 * `data-*` hooks of `web/capture.html` are preserved so existing automation can
 * keep addressing the same controls.
 */
import { useLayoutEffect, useState } from "react";
import type { CSSProperties } from "react";

import { CaptureLoupe } from "@/components/capture/CaptureLoupe";
import { CapturePalette } from "@/components/capture/CapturePalette";
import { CaptureToolbar } from "@/components/capture/CaptureToolbar";
import { useCaptureSession, type CaptureSnapshot } from "@/hooks/useCaptureSession";
import { captureAPI, type CaptureApi } from "@/lib/capture/api";
import {
  HANDLE_DIRS,
  captureInitialLocale,
  handleVisible,
  hoverPreviewRect,
  layoutBarPosition,
  layoutFloatingPanelPosition,
  layoutPalettePosition,
  layoutSizeLabelPosition,
  maskCutoutRect,
  maskPiecesFor,
  ownerForRect,
  selectionOutlineFor,
  viewportSize,
  type CaptureRect,
  type HandleDir,
  type MonitorInfo,
  type Size,
} from "@/lib/capture/model";
import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface CaptureWindowProps {
  /** Injectable API for component tests / harnesses; defaults to real Tauri. */
  api?: CaptureApi;
  initialLocale?: string;
  search?: string;
}

function initialSearch(search?: string): string {
  if (typeof search === "string") return search;
  return typeof window !== "undefined" ? window.location.search : "";
}

export function CaptureWindow({ api, initialLocale, search }: CaptureWindowProps) {
  const [locale, setLocale] = useState<Locale>(() =>
    normalizeLocale(initialLocale || captureInitialLocale(initialSearch(search)))
  );
  return (
    <I18nProvider locale={locale}>
      <CaptureBody api={api ?? captureAPI} search={search} onLocale={setLocale} />
    </I18nProvider>
  );
}

function monitorForSnapshot(s: CaptureSnapshot): MonitorInfo {
  for (const monitor of s.layout) {
    if (monitor.index === s.monitor) return monitor;
  }
  return {
    index: s.monitor,
    x: s.originX,
    y: s.originY,
    width: s.imageWidth || Math.round(s.viewWidth * s.dpr),
    height: s.imageHeight || Math.round(s.viewHeight * s.dpr),
  };
}

function boxStyle(rect: CaptureRect): CSSProperties {
  return {
    left: `${Math.round(rect.x)}px`,
    top: `${Math.round(rect.y)}px`,
    width: `${Math.max(0, Math.round(rect.width))}px`,
    height: `${Math.max(0, Math.round(rect.height))}px`,
  };
}

const EDGE_THICKNESS = 2;

function CaptureBody({
  api,
  search,
  onLocale,
}: {
  api: CaptureApi;
  search?: string;
  onLocale: (locale: Locale) => void;
}) {
  const { t } = useI18n();
  const { snapshot: s, history, imageRef, canvasRef, barRef, paletteRef, sizeRef, actions } = useCaptureSession({
    api,
    t,
    onLocale,
    search,
  });
  const view: Size = { width: s.viewWidth, height: s.viewHeight };
  const monitor = monitorForSnapshot(s);
  const hoverPreview = hoverPreviewRect({
    phase: s.phase,
    drag: s.drag,
    hoverLocal: s.hoverLocal,
  });
  const rawCutout = maskCutoutRect({ selection: s.selection, rect: s.rect, hoverPreview });
  // Round once so the four mask pieces share the exact same pixel edges as the
  // selection outline. Rounding each piece independently overlapped the
  // cutout's bottom row by 1px and painted a dark line while dragging.
  const cutout = rawCutout
    ? {
        x: Math.round(rawCutout.x),
        y: Math.round(rawCutout.y),
        width: Math.max(0, Math.round(rawCutout.width)),
        height: Math.max(0, Math.round(rawCutout.height)),
      }
    : null;
  const pieces = maskPiecesFor(cutout, view);
  const outline = s.selection
    ? selectionOutlineFor({
        selection: s.selection,
        rect: s.rect,
        monitor,
        dpr: s.dpr,
        view,
      })
    : null;
  const owner = s.selection
    ? s.phase === "editing"
      ? s.selectionOwner
      : ownerForRect(s.selection, s.layout.length ? s.layout : [monitor])
    : -1;
  const showSize = !!s.rect && !!s.selection && owner === s.monitor && s.shotReady && !s.closed;
  const showBar =
    s.phase === "editing" &&
    s.selectionOwner === s.monitor &&
    !s.drag &&
    !s.longshotActive &&
    !s.closed &&
    s.shotReady &&
    s.selection !== null &&
    s.rect !== null;
  const showPalette = showBar && s.tool !== null;
  const hintVisible = !!s.hintKey && s.shotReady && !s.closed;
  const errorVisible = s.errorVisible && !!s.loadError && !s.closed;
  const errorText = s.loadError
    ? s.loadError.detail
      ? t("capture.loadFailedDetail", { error: s.loadError.detail })
      : t(s.loadError.key || "capture.loadFailed")
    : "";
  const progressVisible = s.longshotActive && s.longshotLegacy;
  const frameLabel = s.longshotProgress
    ? t("capture.longshotFrame").replace(/\d+/, String(s.longshotProgress.frame))
    : "";

  const edgeStyleFor = (edge: "top" | "bottom" | "left" | "right"): CSSProperties | undefined => {
    const inter = s.rect;
    if (!inter) return undefined;
    const x = Math.round(inter.x);
    const y = Math.round(inter.y);
    const width = Math.max(EDGE_THICKNESS, Math.round(inter.width));
    const height = Math.max(EDGE_THICKNESS, Math.round(inter.height));
    switch (edge) {
      case "top":
        return {
          left: `${x}px`,
          top: `${y}px`,
          width: `${width}px`,
          height: `${EDGE_THICKNESS}px`,
        };
      case "bottom":
        return {
          left: `${x}px`,
          top: `${y + height - EDGE_THICKNESS}px`,
          width: `${width}px`,
          height: `${EDGE_THICKNESS}px`,
        };
      case "left":
        return {
          left: `${x}px`,
          top: `${y}px`,
          width: `${EDGE_THICKNESS}px`,
          height: `${height}px`,
        };
      default:
        return {
          left: `${x + width - EDGE_THICKNESS}px`,
          top: `${y}px`,
          width: `${EDGE_THICKNESS}px`,
          height: `${height}px`,
        };
    }
  };

  const handleStyle = (dir: HandleDir): CSSProperties | undefined => {
    if (!outline) return undefined;
    const point = outline.handles[dir];
    return { left: `${Math.round(point.x)}px`, top: `${Math.round(point.y)}px` };
  };

  /* Position the floating chrome after every commit. Cheap layout reads only;
   * the bar lives outside the selection whenever there is room (right-aligned
   * below, flips above, never covers the selected content by default). */
  useLayoutEffect(() => {
    const viewNow = viewportSize();
    const bar = barRef.current;
    if (bar && showBar && s.rect) {
      const position = layoutBarPosition({
        rect: s.rect,
        view: viewNow,
        barWidth: bar.offsetWidth || 380,
        barHeight: bar.offsetHeight || 44,
      });
      bar.style.left = `${position.x}px`;
      bar.style.top = `${position.y}px`;
    }
    const palette = paletteRef.current;
    if (palette && showPalette && bar) {
      const barRect = bar.getBoundingClientRect();
      const position = layoutPalettePosition({
        barRect: { left: barRect.left, top: barRect.top, bottom: barRect.bottom },
        view: viewNow,
        paletteWidth: palette.offsetWidth || 420,
        paletteHeight: palette.offsetHeight || 44,
      });
      palette.style.left = `${position.x}px`;
      palette.style.top = `${position.y}px`;
    }
    const sizeEl = sizeRef.current;
    if (sizeEl && showSize && s.rect) {
      const position = layoutSizeLabelPosition({
        rect: s.rect,
        view: viewNow,
        labelWidth: sizeEl.offsetWidth || 80,
        labelHeight: sizeEl.offsetHeight || 24,
      });
      sizeEl.style.left = `${position.x}px`;
      sizeEl.style.top = `${position.y}px`;
    }
    if (palette && s.colorPanel !== "none" && showPalette) {
      const anchorEl = document.getElementById("palette-color-button") || palette || bar;
      if (!anchorEl) return;
      const anchorRect = anchorEl.getBoundingClientRect();
      for (const id of ["palette-color-popover", "palette-custom-color"]) {
        const panel = document.getElementById(id) as HTMLElement | null;
        if (!panel) continue;
        const position = layoutFloatingPanelPosition({
          anchor: { left: anchorRect.left, top: anchorRect.top, bottom: anchorRect.bottom },
          view: viewNow,
          panelWidth: panel.offsetWidth || 190,
          panelHeight: panel.offsetHeight || 160,
        });
        panel.style.left = `${position.x}px`;
        panel.style.top = `${position.y}px`;
      }
    }
  });

  return (
    <div
      id="capture"
      data-testid="capture-root"
      className={cn(
        "capture-root",
        s.closed && "is-closed",
        s.phase === "editing" && "is-editing",
        s.tool && "is-annotating",
        s.longshotActive && "is-longshot-active",
        s.longshotActive && !s.longshotLegacy && "is-longshot-live",
        s.crossScreen && "is-cross-screen"
      )}
      data-phase={s.phase}
      data-monitor={s.monitor}
      data-tool={s.tool || ""}
      data-closed={s.closed ? "true" : "false"}
    >
      <img
        className="capture-shot"
        id="capture-shot"
        data-testid="capture-shot"
        ref={imageRef}
        src={s.dataUrl || undefined}
        alt=""
        draggable={false}
        hidden={!s.shotReady}
        onLoad={actions.handleImageLoaded}
        onError={actions.handleImageError}
      />

      <canvas
        className="capture-annotations"
        id="capture-annotations"
        data-testid="capture-annotations"
        ref={canvasRef}
        aria-hidden="true"
      />

      <div
        className="capture-mask"
        id="capture-mask"
        data-testid="capture-mask"
        hidden={!s.shotReady}
        aria-hidden="true"
      >
        <div className="mask-piece" id="mask-top" style={boxStyle(pieces.top)} />
        <div className="mask-piece" id="mask-left" style={boxStyle(pieces.left)} />
        <div className="mask-piece" id="mask-right" style={boxStyle(pieces.right)} />
        <div className="mask-piece" id="mask-bottom" style={boxStyle(pieces.bottom)} />
      </div>

      <div
        className="capture-hover"
        id="capture-hover"
        data-testid="capture-hover"
        hidden={!hoverPreview || !s.shotReady}
        aria-hidden="true"
        style={hoverPreview ? boxStyle(hoverPreview) : undefined}
      />

      <div
        className="capture-selection"
        id="capture-selection"
        data-testid="capture-selection"
        hidden={!s.selection || !outline}
        aria-hidden="true"
        data-editing={s.phase === "editing" ? "true" : "false"}
        data-cross-screen={s.crossScreen ? "true" : "false"}
      >
        {(["top", "right", "bottom", "left"] as const).map((edge) => (
          <span
            key={edge}
            className="selection-edge"
            data-edge={edge}
            hidden={!outline || !outline.edges[edge]}
            style={edgeStyleFor(edge)}
          />
        ))}
        {HANDLE_DIRS.map((dir) => (
          <span
            key={dir}
            className="selection-handle"
            data-dir={dir}
            hidden={!outline || !handleVisible(outline.handles[dir], view, s.phase === "editing")}
            style={handleStyle(dir)}
            onMouseDown={(event) => actions.beginResize(event, dir)}
          />
        ))}
      </div>

      <div
        className="selection-size"
        id="selection-size"
        data-testid="selection-size"
        ref={sizeRef}
        hidden={!showSize}
      >
        {s.selection ? `${s.selection.width} × ${s.selection.height}` : "0 × 0"}
      </div>

      <CaptureLoupe snapshot={s} imageRef={imageRef} t={t} />

      <div
        className={cn("capture-hint", s.hintFading && "is-fading")}
        id="capture-hint"
        data-testid="capture-hint"
        role="status"
        aria-live="polite"
        hidden={!hintVisible}
      >
        {s.hintKey ? t(s.hintKey) : ""}
      </div>

      <CapturePalette
        snapshot={s}
        t={t}
        paletteRef={paletteRef}
        visible={showPalette}
        onOption={actions.setEditorOption}
        onShapeMode={actions.setShapeMode}
        onColorPanel={actions.setColorPanel}
        onPickColor={actions.startColorPicking}
      />

      <CaptureToolbar
        snapshot={s}
        history={history}
        t={t}
        barRef={barRef}
        visible={showBar}
        onAction={actions.handleBarAction}
        onSelectTool={actions.selectTool}
        onPreset={actions.handlePreset}
      />

      <div
        className="capture-longshot-progress"
        id="capture-longshot-progress"
        data-testid="capture-longshot-progress"
        role="status"
        aria-live="polite"
        hidden={!progressVisible}
      >
        <span className="capture-spinner" aria-hidden="true" />
        <span className="capture-longshot-text">{t("capture.longshotProgress")}</span>
        <span className="capture-longshot-frame" id="capture-longshot-frame">
          {frameLabel}
        </span>
      </div>

      <div
        className="capture-error-bar"
        id="capture-error"
        data-testid="capture-error"
        role="alert"
        hidden={!errorVisible}
      >
        <span className="capture-error-text" id="capture-error-text" data-testid="capture-error-text">
          {errorText}
        </span>
        <button
          type="button"
          className="capture-error-btn capture-error-btn-primary"
          id="capture-error-retry"
          data-testid="capture-error-retry"
          onClick={actions.retryLoad}
        >
          {t("common.retry")}
        </button>
        <button
          type="button"
          className="capture-error-btn"
          id="capture-error-close"
          data-testid="capture-error-close"
          onClick={actions.closeError}
        >
          {t("common.close")}
        </button>
      </div>

      <div
        className="capture-toast"
        id="capture-toast"
        data-testid="capture-toast"
        role="status"
        aria-live="polite"
        data-tone={s.toast ? s.toast.tone : "info"}
        hidden={!s.toast}
      >
        {s.toast ? s.toast.message : ""}
      </div>
    </div>
  );
}
