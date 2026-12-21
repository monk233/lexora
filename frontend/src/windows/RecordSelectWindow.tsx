/* Free-form region picker (window label `record-select`, entry
 * record-select.html).
 *
 * The backend positions this transparent frameless window over the display
 * that currently hosts the mouse pointer (physical pixel bounds). The page
 * never paints the desktop: it only darkens everything outside the selection
 * with four transparent-window masks, draws an accent crop frame and reports
 * the selection back as GLOBAL physical pixels via `record_region_result`.
 *
 * Coordinate mapping: `originX/originY` are the display's top-left physical
 * position, local mouse coordinates are CSS pixels inside this window and
 * `dpr = scaleFactor || devicePixelRatio`. `global = origin + local * dpr`.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  Check,
  LoaderCircle,
  MousePointer2,
  RefreshCw,
  TriangleAlert,
  X,
} from "lucide-react";

import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { createRecordApi, type RecordApi } from "@/lib/record/api";
import { clamp, errorText } from "@/lib/record/format";
import { guessRecordLocale } from "@/lib/record/locale";
import { cn } from "@/lib/utils";

const selectRecordApi = createRecordApi("record-select");
/** Minimum selectable size in physical pixels (the unit reported to Rust). */
const MIN_SELECTION_PHYSICAL = 64;

interface RegionContext {
  originX: number;
  originY: number;
  width: number;
  height: number;
  scaleFactor?: number;
}

interface LocalRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

type ResizeDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const RESIZE_HANDLES: ResizeDir[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export interface RecordSelectWindowProps {
  api?: RecordApi;
  initialLocale?: Locale;
}

export function RecordSelectWindow({
  api = selectRecordApi,
  initialLocale,
}: RecordSelectWindowProps) {
  const [locale] = useState<Locale>(() =>
    normalizeLocale(initialLocale ?? guessRecordLocale())
  );
  return (
    <I18nProvider locale={locale}>
      <RecordSelectBody api={api} />
    </I18nProvider>
  );
}

function detailOf(error: string | undefined, hint: string | undefined, fallback: string): string {
  const main = String(error ?? "").trim() || fallback;
  const extra = String(hint ?? "").trim();
  return extra ? `${main} · ${extra}` : main;
}

function viewportSize(): { width: number; height: number } {
  const width =
    (typeof window !== "undefined" && window.innerWidth) ||
    (typeof document !== "undefined" ? document.documentElement.clientWidth : 0) ||
    1;
  const height =
    (typeof window !== "undefined" && window.innerHeight) ||
    (typeof document !== "undefined" ? document.documentElement.clientHeight : 0) ||
    1;
  return { width: Math.max(1, width), height: Math.max(1, height) };
}

function localRectFromPhysical(
  rect: { x: number; y: number; width: number; height: number },
  context: RegionContext,
  dpr: number,
  view: { width: number; height: number }
): LocalRect | null {
  const left = clamp((rect.x - context.originX) / dpr, 0, view.width);
  const top = clamp((rect.y - context.originY) / dpr, 0, view.height);
  const right = clamp((rect.x + rect.width - context.originX) / dpr, 0, view.width);
  const bottom = clamp((rect.y + rect.height - context.originY) / dpr, 0, view.height);
  if (right - left <= 0 || bottom - top <= 0) return null;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function cancelHoverRequest(
  timerRef: { current: number | null },
  pendingRef: { current: { x: number; y: number } | null },
  seqRef: { current: number }
) {
  if (timerRef.current !== null) {
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
  }
  pendingRef.current = null;
  seqRef.current += 1;
}

function RecordSelectBody({ api }: { api: RecordApi }) {
  const { t } = useI18n();

  const [context, setContext] = useState<RegionContext | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [contextError, setContextError] = useState("");
  const [selection, setSelection] = useState<LocalRect | null>(null);
  const [hoverRect, setHoverRect] = useState<LocalRect | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const dragStartRef = useRef<
    | {
        mode: "select";
        x: number;
        y: number;
        snap: LocalRect | null;
        moved: boolean;
      }
    | { mode: "move"; x: number; y: number; origin: LocalRect; moved: boolean }
    | {
        mode: "resize";
        x: number;
        y: number;
        origin: LocalRect;
        dir: ResizeDir;
        moved: boolean;
      }
    | null
  >(null);
  const hoverSeqRef = useRef(0);
  const hoverTimerRef = useRef<number | null>(null);
  const hoverPendingRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    document.title = t("record.select.windowTitle");
  }, [t]);

  const loadContext = useCallback(async () => {
    setContextLoading(true);
    setContextError("");
    try {
      const res = await api.regionContext();
      if (res && res.ok) {
        setContext({
          originX: res.originX ?? 0,
          originY: res.originY ?? 0,
          width: res.width ?? 0,
          height: res.height ?? 0,
          scaleFactor: res.scaleFactor,
        });
        setContextError("");
      } else {
        setContext(null);
        setContextError(detailOf(res?.error, res?.hint, t("common.unknownError")));
      }
    } catch (err) {
      setContext(null);
      setContextError(errorText(err) || t("common.unknownError"));
    } finally {
      setContextLoading(false);
    }
  }, [api, t]);

  useEffect(() => {
    void loadContext();
  }, [loadContext]);

  /* The overlay window is created hidden at app startup, so the mount-time
   * `record_region_context` has nothing pending yet. The backend shows and
   * focuses this static window for every region pick without emitting an
   * event; refresh the pending monitor context (and drop any stale selection)
   * whenever the window gains focus / becomes visible again. */
  useEffect(() => {
    const onShow = () => {
      dragStartRef.current = null;
      cancelHoverRequest(hoverTimerRef, hoverPendingRef, hoverSeqRef);
      setDragging(false);
      setSelection(null);
      setHoverRect(null);
      setError(null);
      setSubmitting(false);
      setSubmitted(false);
      setCancelling(false);
      setContext(null);
      setContextError("");
      void loadContext();
    };
    const onVisibility = () => {
      if (!document.hidden) onShow();
    };
    window.addEventListener("focus", onShow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onShow);
      document.removeEventListener("visibilitychange", onVisibility);
      cancelHoverRequest(hoverTimerRef, hoverPendingRef, hoverSeqRef);
    };
  }, [loadContext]);

  const dpr =
    context?.scaleFactor && context.scaleFactor > 0
      ? context.scaleFactor
      : typeof window !== "undefined" && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;

  const physical =
    context && selection
      ? {
          x: context.originX + selection.x * dpr,
          y: context.originY + selection.y * dpr,
          width: selection.w * dpr,
          height: selection.h * dpr,
        }
      : null;
  const valid = !!physical && physical.width >= MIN_SELECTION_PHYSICAL && physical.height >= MIN_SELECTION_PHYSICAL;
  const contextReady = !!context && !contextError;
  const busy = submitting || submitted || cancelling;

  /* Global mousemove / mouseup while a drag is active. Listeners stay attached
   * so a fast press → move never misses the first sample while React renders. */
  useEffect(() => {
    const requestHover = (localX: number, localY: number) => {
      if (!context || !contextReady || busy) return;
      hoverPendingRef.current = {
        x: Math.round(context.originX + localX * dpr),
        y: Math.round(context.originY + localY * dpr),
      };
      if (hoverTimerRef.current !== null) return;
      hoverTimerRef.current = window.setTimeout(() => {
        hoverTimerRef.current = null;
        const pending = hoverPendingRef.current;
        hoverPendingRef.current = null;
        if (!pending) return;
        const seq = ++hoverSeqRef.current;
        void api.regionHover(pending.x, pending.y).then(
          (res) => {
            if (seq !== hoverSeqRef.current) return;
            const local =
              res && res.ok !== false && res.rect
                ? localRectFromPhysical(res.rect, context, dpr, viewportSize())
                : null;
            setHoverRect(local);
          },
          () => {
            /* snapping is optional: keep the last hover until the next move */
          }
        );
      }, 36);
    };
    const onMove = (event: MouseEvent) => {
      const start = dragStartRef.current;
      const view = viewportSize();
      const x2 = clamp(event.clientX, 0, view.width);
      const y2 = clamp(event.clientY, 0, view.height);
      if (!start) {
        if (selection || busy) {
          setHoverRect(null);
          return;
        }
        requestHover(x2, y2);
        return;
      }
      if (start.mode === "resize") {
        const offsetX = x2 - start.x;
        const offsetY = y2 - start.y;
        if (!start.moved && Math.hypot(offsetX, offsetY) < 2) return;
        start.moved = true;
        const origin = start.origin;
        const minSide = MIN_SELECTION_PHYSICAL / dpr;
        let left = origin.x;
        let top = origin.y;
        let right = origin.x + origin.w;
        let bottom = origin.y + origin.h;
        if (start.dir.includes("w")) left = clamp(origin.x + offsetX, 0, right - minSide);
        if (start.dir.includes("e")) right = clamp(origin.x + origin.w + offsetX, left + minSide, view.width);
        if (start.dir.includes("n")) top = clamp(origin.y + offsetY, 0, bottom - minSide);
        if (start.dir.includes("s")) bottom = clamp(origin.y + origin.h + offsetY, top + minSide, view.height);
        setSelection({ x: left, y: top, w: right - left, h: bottom - top });
        return;
      }
      if (start.mode === "move") {
        const offsetX = x2 - start.x;
        const offsetY = y2 - start.y;
        if (!start.moved) {
          if (Math.hypot(offsetX, offsetY) < 2) return;
          start.moved = true;
        }
        const origin = start.origin;
        setSelection({
          x: clamp(origin.x + offsetX, 0, Math.max(0, view.width - origin.w)),
          y: clamp(origin.y + offsetY, 0, Math.max(0, view.height - origin.h)),
          w: origin.w,
          h: origin.h,
        });
        return;
      }
      const dx = Math.abs(x2 - start.x);
      const dy = Math.abs(y2 - start.y);
      if (!start.moved) {
        if (Math.hypot(dx, dy) < 4) return;
        start.moved = true;
        cancelHoverRequest(hoverTimerRef, hoverPendingRef, hoverSeqRef);
        setHoverRect(null);
      }
      setSelection({
        x: Math.min(start.x, x2),
        y: Math.min(start.y, y2),
        w: dx,
        h: dy,
      });
    };
    const onUp = (event: MouseEvent) => {
      const start = dragStartRef.current;
      if (!start) return;
      dragStartRef.current = null;
      setDragging(false);
      if (start.mode === "move" || start.mode === "resize") return;
      const view = viewportSize();
      const x2 = clamp(event.clientX, 0, view.width);
      const y2 = clamp(event.clientY, 0, view.height);
      if (!start.moved && start.snap) {
        if (
          start.snap.w * dpr < MIN_SELECTION_PHYSICAL ||
          start.snap.h * dpr < MIN_SELECTION_PHYSICAL
        ) {
          setSelection(null);
          setError(t("record.select.tooSmall"));
          return;
        }
        setSelection(start.snap);
        setError(null);
        return;
      }
      const w = Math.abs(x2 - start.x);
      const h = Math.abs(y2 - start.y);
      if (w * dpr < MIN_SELECTION_PHYSICAL || h * dpr < MIN_SELECTION_PHYSICAL) {
        setSelection(null);
        setError(t("record.select.tooSmall"));
        return;
      }
      setSelection({
        x: Math.min(start.x, x2),
        y: Math.min(start.y, y2),
        w,
        h,
      });
      setError(null);
    };
    const onBlur = () => {
      if (!dragStartRef.current) return;
      dragStartRef.current = null;
      setDragging(false);
      setSelection(null);
      setHoverRect(null);
      cancelHoverRequest(hoverTimerRef, hoverPendingRef, hoverSeqRef);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onBlur);
      cancelHoverRequest(hoverTimerRef, hoverPendingRef, hoverSeqRef);
    };
  }, [api, busy, context, contextReady, dpr, selection, t]);

  const onLayerMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (!contextReady || busy) return;
    const target = event.target as HTMLElement | null;
    if (target && typeof target.closest === "function" && target.closest("[data-rec-ui]")) {
      return;
    }
    event.preventDefault();
    setError(null);
    const view = viewportSize();
    const x = clamp(event.clientX, 0, view.width);
    const y = clamp(event.clientY, 0, view.height);
    cancelHoverRequest(hoverTimerRef, hoverPendingRef, hoverSeqRef);
    if (
      selection &&
      selection.w > 0 &&
      selection.h > 0 &&
      x >= selection.x &&
      x <= selection.x + selection.w &&
      y >= selection.y &&
      y <= selection.y + selection.h
    ) {
      dragStartRef.current = {
        mode: "move",
        x,
        y,
        origin: { ...selection },
        moved: false,
      };
      setDragging(true);
      setHoverRect(null);
      return;
    }
    const snap = hoverRect ? { ...hoverRect } : null;
    dragStartRef.current = { mode: "select", x, y, snap, moved: false };
    setDragging(true);
    setSelection(snap);
    setHoverRect(null);
  };

  const beginResize = (event: ReactMouseEvent<HTMLSpanElement>, dir: ResizeDir) => {
    if (event.button !== 0 || !contextReady || busy || !selection) return;
    event.preventDefault();
    event.stopPropagation();
    cancelHoverRequest(hoverTimerRef, hoverPendingRef, hoverSeqRef);
    dragStartRef.current = {
      mode: "resize",
      x: event.clientX,
      y: event.clientY,
      origin: { ...selection },
      dir,
      moved: false,
    };
    setDragging(true);
    setError(null);
    setHoverRect(null);
  };

  const confirmSelection = async () => {
    if (submitting || submitted || cancelling) return;
    if (!context || !physical || !valid) return;
    if (physical.width < MIN_SELECTION_PHYSICAL || physical.height < MIN_SELECTION_PHYSICAL) {
      setError(t("record.select.tooSmall"));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.regionResult({
        x: Math.round(physical.x),
        y: Math.round(physical.y),
        width: Math.round(physical.width),
        height: Math.round(physical.height),
      });
      if (res && res.ok === false) {
        setError(
          t("record.select.confirmError", {
            error: detailOf(res.error, res.hint, t("record.select.confirmErrorGeneric")),
          })
        );
        return;
      }
      setSubmitted(true);
    } catch (err) {
      setError(
        t("record.select.confirmError", {
          error: errorText(err) || t("record.select.confirmErrorGeneric"),
        })
      );
    } finally {
      setSubmitting(false);
    }
  };

  const cancelRegion = async () => {
    if (submitting || submitted || cancelling) return;
    setCancelling(true);
    setError(null);
    dragStartRef.current = null;
    setDragging(false);
    try {
      const res = await api.regionCancel();
      if (res && res.ok === false) {
        setError(
          t("record.select.cancelError", {
            error: detailOf(res.error, res.hint, t("record.select.cancelErrorGeneric")),
          })
        );
      }
    } catch (err) {
      setError(
        t("record.select.cancelError", {
          error: errorText(err) || t("record.select.cancelErrorGeneric"),
        })
      );
    } finally {
      setCancelling(false);
    }
  };

  /* Keyboard shortcuts always use the latest render's handlers. */
  const actionsRef = useRef<{ confirm: () => void; cancel: () => void }>({
    confirm: () => undefined,
    cancel: () => undefined,
  });
  actionsRef.current = {
    confirm: () => {
      void confirmSelection();
    },
    cancel: () => {
      void cancelRegion();
    },
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape" || event.key === "Esc") {
        event.preventDefault();
        event.stopPropagation();
        actionsRef.current.cancel();
        return;
      }
      if (event.key === "Enter") {
        const target = event.target as HTMLElement | null;
        /* A focused button handles Enter natively (avoid double activation). */
        if (target && typeof target.closest === "function" && target.closest("button")) return;
        event.preventDefault();
        actionsRef.current.confirm();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handle = selection && physical && selection.w > 0 && selection.h > 0;
  const sizeLabel = physical
    ? `${Math.round(physical.width)} × ${Math.round(physical.height)}`
    : "";
  const view = viewportSize();
  const actionsVisible = (!!selection && !dragging) || !!error;
  const actionsHeight = error ? 88 : 48;
  const actionsStyle: CSSProperties =
    selection && !dragging
      ? (() => {
          const below = selection.y + selection.h + 8;
          const above = selection.y - actionsHeight - 8;
          const top =
            below + actionsHeight <= view.height - 8
              ? below
              : above >= 8
                ? above
                : clamp(selection.y + selection.h - actionsHeight - 8, 8, Math.max(8, view.height - actionsHeight - 8));
          const right = clamp(selection.x + selection.w, 104, view.width - 8);
          return { left: right, top };
        })()
      : { left: view.width / 2, top: Math.max(16, view.height - 100), transform: "translateX(-50%)" };

  return (
    <div
      className={cn("rsel-layer", dragging && "is-dragging")}
      data-testid="record-select-layer"
      data-ready={contextReady ? "true" : "false"}
      data-selected={valid ? "true" : "false"}
      onMouseDown={onLayerMouseDown}
      role="application"
      aria-label={t("record.select.windowTitle")}
    >
      {/* Dim everything outside the live selection. The selection centre is
          never painted, so the real desktop shows through the transparent
          webview there. */}
      {selection ? (
        <>
          <div
            className="rsel-mask"
            aria-hidden="true"
            style={{ left: 0, top: 0, right: 0, height: Math.max(0, selection.y) }}
          />
          <div
            className="rsel-mask"
            aria-hidden="true"
            style={{
              left: 0,
              top: selection.y,
              width: Math.max(0, selection.x),
              height: selection.h,
            }}
          />
          <div
            className="rsel-mask"
            aria-hidden="true"
            style={{
              left: selection.x + selection.w,
              top: selection.y,
              right: 0,
              height: selection.h,
            }}
          />
          <div
            className="rsel-mask"
            aria-hidden="true"
            style={{ left: 0, top: selection.y + selection.h, right: 0, bottom: 0 }}
          />
        </>
      ) : (
        <div className="rsel-mask rsel-mask-full" aria-hidden="true" />
      )}

      {selection && selection.w > 0 && selection.h > 0 ? (
        <div
          className="rsel-selection"
          data-testid="record-select-box"
          data-valid={valid ? "true" : "false"}
          aria-hidden="true"
          style={{
            left: selection.x,
            top: selection.y,
            width: selection.w,
            height: selection.h,
          }}
        >
          {!dragging
            ? RESIZE_HANDLES.map((dir) => (
                <span
                  key={dir}
                  className={`rsel-handle rsel-handle-${dir}`}
                  data-rec-ui
                  data-testid={`record-select-handle-${dir}`}
                  aria-hidden="true"
                  onMouseDown={(event) => beginResize(event, dir)}
                />
              ))
            : null}
        </div>
      ) : null}

      {hoverRect && !selection && !dragging ? (
        <div
          className="rsel-hover"
          data-testid="record-select-hover"
          aria-hidden="true"
          style={{
            left: hoverRect.x,
            top: hoverRect.y,
            width: hoverRect.w,
            height: hoverRect.h,
          }}
        >
          <span className="rsel-hover-label">
            {`${Math.round(hoverRect.w * dpr)} × ${Math.round(hoverRect.h * dpr)}`}
          </span>
        </div>
      ) : null}

      {handle && !dragging ? (
        <div
          className="rsel-size"
          data-testid="record-select-size"
          aria-hidden="true"
          style={{
            left: Math.max(8, selection.x),
            top: selection.y >= 40 ? selection.y - 30 : selection.y + 8,
          }}
        >
          {sizeLabel}
        </div>
      ) : null}

      <div className="rsel-hint" data-rec-ui onMouseDown={(event) => event.stopPropagation()}>
        <MousePointer2 size={14} aria-hidden="true" />
        <span>{t("record.select.hint")}</span>
      </div>

      {contextLoading ? (
        <div
          className="rsel-toast"
          data-rec-ui
          role="status"
          data-testid="record-select-loading"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <LoaderCircle size={15} className="rec-spin" aria-hidden="true" />
          <span>{t("record.select.loading")}</span>
        </div>
      ) : contextError && !context ? (
        <div
          className="rsel-context-error"
          data-rec-ui
          role="alert"
          data-testid="record-select-context-error"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <span className="rsel-context-error-icon" aria-hidden="true">
            <TriangleAlert size={16} />
          </span>
          <span className="rsel-context-error-text">
            {t("record.select.contextError", { error: contextError })}
          </span>
          <button
            type="button"
            className="rsel-btn rsel-btn-ghost"
            data-testid="record-select-retry"
            onClick={() => void loadContext()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{t("common.retry")}</span>
          </button>
        </div>
      ) : null}

      {actionsVisible ? (
        <div
          className="rsel-actions-wrap"
          data-rec-ui
          data-testid="record-select-actions"
          style={actionsStyle}
          onMouseDown={(event) => event.stopPropagation()}
        >
        {error ? (
          <p className="rsel-error" role="alert" data-testid="record-select-error">
            <TriangleAlert size={13} aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : null}
        <div className="rsel-actions" role="group" aria-label={t("record.select.actionsAria")}>
          <button
            type="button"
            className="rsel-btn rsel-btn-ghost"
            data-testid="record-select-cancel"
            aria-label={t("common.cancel")}
            title={t("common.cancel")}
            disabled={submitting || cancelling}
            onClick={() => void cancelRegion()}
          >
            <X size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="rsel-btn rsel-btn-primary"
            data-testid="record-select-confirm"
            aria-label={t("record.select.confirm")}
            title={t("record.select.confirm")}
            disabled={!valid || !contextReady || busy}
            aria-busy={submitting || undefined}
            onClick={() => void confirmSelection()}
          >
            {submitting ? (
              <LoaderCircle size={14} className="rec-spin" aria-hidden="true" />
            ) : (
              <Check size={17} aria-hidden="true" />
            )}
          </button>
        </div>
        </div>
      ) : null}
    </div>
  );
}

export default RecordSelectWindow;
