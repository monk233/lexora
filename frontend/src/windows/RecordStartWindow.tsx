/* Pre-recording floating capsule (window label `record-start`, entry
 * record-start.html). The backend shows this transparent frameless 660×72
 * window bottom-centered on the primary display and keeps its bottom edge
 * fixed while `record_start_set_height` resizes it for open popovers.
 *
 * Controls, left to right: close icon, source trigger → source popover
 * (displays / windows / region), quality trigger → quality popover
 * (resolution · frame rate · quality · countdown), a divider, microphone and
 * system-audio toggles, and the accent icon-only "start recording" button.
 * Audio used to be a dropdown; it is now two independent boolean toggles
 * (`microphoneEnabled` / `systemAudioEnabled`), persisted with the rest of the
 * patch on submit. The global microphone device (`microphoneId`) is left
 * untouched so the backend keeps using the saved/default device.
 *
 * Mount (and every `record-start-open`) reloads `get_state` + `record_sources`
 * + `record_status`; `record-region-selected` updates the chosen area and
 * closes the popover. Submit writes `update_settings` first, then calls
 * `record_start` with the resolved source override. Esc closes an open popover
 * before it falls back to `record_start_close`.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  AppWindow,
  Check,
  ChevronDown,
  Circle,
  Crosshair,
  Focus,
  Globe2,
  GripVertical,
  LoaderCircle,
  Mic,
  MicOff,
  Monitor,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TriangleAlert,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

import { SegmentedControl } from "@/components/settings/ui";
import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { createRecordStartApi, type RecordStartApi } from "@/lib/record/api";
import { errorText, parseRegionSize } from "@/lib/record/format";
import { guessRecordLocale } from "@/lib/record/locale";
import {
  DEFAULT_RECORD_SETTINGS,
  resolveRecordSettings,
  type RecordAudioMode,
  type RecordFps,
  type RecordFocusStrength,
  type RecordQuality,
  type RecordResolution,
  type RecordSettings,
  type RecordSourceKind,
  type RecordSourcesResult,
  type RecordWindowSource,
} from "@/lib/record/types";
import { recordWindowControls, runRecordWindowAction } from "@/lib/record/window";
import { cn } from "@/lib/utils";

const startRecordApi = createRecordStartApi();

/** Native window heights requested from the backend (bottom edge stays fixed). */
export const RECORD_START_HEIGHTS = {
  collapsed: 72,
  sourceMenu: 500,
  qualityMenu: 460,
  focusMenu: 260,
  bubble: 140,
} as const;

type MenuId = "source" | "quality" | "focus";
type FocusMode = "off" | RecordFocusStrength;
const FOCUS_MODES: FocusMode[] = ["subtle", "standard", "strong", "off"];

function FocusModeIcon({ mode }: { mode: FocusMode }) {
  const strokeWidth = mode === "subtle" ? 1.5 : mode === "standard" ? 2.05 : mode === "strong" ? 2.7 : 1.7;
  const fillOpacity = mode === "subtle" ? 0.08 : mode === "standard" ? 0.16 : mode === "strong" ? 0.3 : 0;
  return (
    <span className="rst-focus-icon" data-mode={mode} aria-hidden="true">
      <Focus size={18} strokeWidth={strokeWidth} fill="currentColor" fillOpacity={fillOpacity} />
      {mode === "off" ? <span className="rst-focus-off-slash" /> : null}
    </span>
  );
}

type StartDraft = Pick<
  RecordSettings,
  | "sourceKind"
  | "sourceId"
  | "sourceLabel"
  | "fps"
  | "resolution"
  | "quality"
  | "countdownSecs"
  | "microphoneEnabled"
  | "systemAudioEnabled"
  | "autoFocus"
  | "focusStrength"
>;

function draftFrom(record: RecordSettings): StartDraft {
  return {
    sourceKind: record.sourceKind,
    sourceId: record.sourceId,
    sourceLabel: record.sourceLabel,
    fps: record.fps,
    resolution: record.resolution,
    quality: record.quality,
    countdownSecs: record.countdownSecs,
    microphoneEnabled: record.microphoneEnabled,
    systemAudioEnabled: record.systemAudioEnabled,
    autoFocus: record.autoFocus,
    focusStrength: record.focusStrength,
  };
}

/** Legacy single-selector fallback derived from the two independent toggles.
 * System audio wins when both are on; microphone wins when it is the only one. */
export function deriveRecordAudioMode(
  microphoneEnabled: boolean,
  systemAudioEnabled: boolean
): RecordAudioMode {
  if (!microphoneEnabled && !systemAudioEnabled) return "mute";
  return systemAudioEnabled ? "system" : "microphone";
}

function messageOf(error: string | undefined, hint: string | undefined, fallback: string): string {
  const main = String(error ?? "").trim() || fallback;
  const extra = String(hint ?? "").trim();
  return extra ? `${main} · ${extra}` : main;
}

function TabLabel({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="rst-tab">
      {icon}
      <span>{children}</span>
    </span>
  );
}

export interface RecordStartWindowProps {
  api?: RecordStartApi;
  initialLocale?: Locale;
}

export function RecordStartWindow({ api = startRecordApi, initialLocale }: RecordStartWindowProps) {
  const [locale, setLocale] = useState<Locale>(() =>
    normalizeLocale(initialLocale ?? guessRecordLocale())
  );
  const handleLocale = useCallback((next: string) => {
    setLocale(normalizeLocale(next));
  }, []);
  return (
    <I18nProvider locale={locale}>
      <RecordStartBody api={api} onLocale={initialLocale ? undefined : handleLocale} />
    </I18nProvider>
  );
}

interface StartBodyProps {
  api: RecordStartApi;
  onLocale?: (locale: string) => void;
}

function RecordStartBody({ api, onLocale }: StartBodyProps) {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion() === true;

  const [draft, setDraft] = useState<StartDraft>(() => draftFrom(DEFAULT_RECORD_SETTINGS));
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sources, setSources] = useState<RecordSourcesResult | null>(null);
  const [sourcesLoading, setSourcesLoading] = useState(true);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [windowQuery, setWindowQuery] = useState("");
  const [regionRect, setRegionRect] = useState<{ width: number; height: number } | null>(null);
  const [regionBusy, setRegionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [openMenu, setOpenMenu] = useState<MenuId | null>(null);
  const [revealedMenuKey, setRevealedMenuKey] = useState<string | null>(null);
  const [focusMenuOffset, setFocusMenuOffset] = useState(0);
  const [measuredLayout, setMeasuredLayout] = useState<{
    key: string;
    width: number;
    height: number;
  } | null>(null);

  const loadedRef = useRef(false);
  const loadSeqRef = useRef(0);
  const sourcesRef = useRef<RecordSourcesResult | null>(null);
  sourcesRef.current = sources;
  const menuOpenRef = useRef(false);
  menuOpenRef.current = openMenu !== null;
  const actionsRef = useRef<{ close: () => void; closeMenu: () => void }>({
    close: () => undefined,
    closeMenu: () => undefined,
  });
  const stackRef = useRef<HTMLDivElement | null>(null);
  const capsuleInnerRef = useRef<HTMLDivElement | null>(null);
  const focusTriggerRef = useRef<HTMLButtonElement | null>(null);
  const focusMenuRef = useRef<HTMLDivElement | null>(null);

  /* A submission error or a failed initial load gets a compact pill above the
   * capsule; the native window grows just enough to show it. */
  const loadFailed = !loading && !loaded;
  const bubbleVisible = !!error || loadFailed;
  const layoutKey = `${openMenu ?? "none"}:${bubbleVisible ? "bubble" : "plain"}`;
  const fallbackHeight =
    openMenu === "source"
      ? RECORD_START_HEIGHTS.sourceMenu
      : openMenu === "quality"
        ? RECORD_START_HEIGHTS.qualityMenu
        : openMenu === "focus"
          ? RECORD_START_HEIGHTS.focusMenu
        : bubbleVisible
          ? RECORD_START_HEIGHTS.bubble
          : RECORD_START_HEIGHTS.collapsed;
  const measured =
    measuredLayout?.key === layoutKey
      ? {
          width: Math.min(660, Math.max(240, measuredLayout.width)),
          height: Math.min(540, Math.max(RECORD_START_HEIGHTS.collapsed, measuredLayout.height)),
        }
      : null;
  // Real webviews size the native window to the exact rendered stack (menu +
  // capsule) so no transparent margin exists; jsdom (zero layout height) keeps
  // the fixed fallback heights asserted by tests.
  const desiredHeight = measured?.height ?? fallbackHeight;
  const desiredWidth = measured?.width ?? 660;

  useLayoutEffect(() => {
    const element = stackRef.current;
    if (!element) return;
    const measure = () => {
      const height = Math.ceil(element.getBoundingClientRect().height);
      const inner = capsuleInnerRef.current;
      const capsule = inner?.parentElement;
      if (height <= 0 || !inner || !capsule) return;
      const style = window.getComputedStyle(capsule);
      const chrome =
        (parseFloat(style.paddingLeft) || 0) +
        (parseFloat(style.paddingRight) || 0) +
        (parseFloat(style.borderLeftWidth) || 0) +
        (parseFloat(style.borderRightWidth) || 0);
      const menu = element.querySelector<HTMLElement>(".rst-menu");
      const pill = element.querySelector<HTMLElement>(".rst-error-pill");
      const capsuleWidth = Math.ceil(inner.getBoundingClientRect().width + chrome);
      const width = Math.ceil(
        Math.max(
          capsuleWidth,
          menu?.getBoundingClientRect().width ?? 0,
          (pill?.getBoundingClientRect().width ?? 0) + 2
        )
      );
      if (width <= 0) return;
      const hitRects = Array.from(
        element.querySelectorAll<HTMLElement>(".rst-capsule, .rst-menu, .rst-error-pill")
      )
        .map((node) => node.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map((rect) => ({
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        }));
      void api.setHitRegions(hitRects).catch(() => undefined);
      if (openMenu === "focus" && focusTriggerRef.current && focusMenuRef.current) {
        const triggerRect = focusTriggerRef.current.getBoundingClientRect();
        const menuRect = focusMenuRef.current.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const triggerCenter = triggerRect.left + triggerRect.width / 2;
        const desiredLeft = triggerCenter - menuRect.width / 2;
        const clampedLeft = Math.max(0, Math.min(desiredLeft, Math.max(0, viewportWidth - menuRect.width)));
        const centeredLeft = (viewportWidth - menuRect.width) / 2;
        const offset = Math.round((clampedLeft - centeredLeft) * 10) / 10;
        setFocusMenuOffset((previous) => (Math.abs(previous - offset) > 0.5 ? offset : previous));
      } else {
        setFocusMenuOffset(0);
      }
      setMeasuredLayout((previous) =>
        previous?.key === layoutKey &&
        previous.width === width &&
        previous.height === height
          ? previous
          : { key: layoutKey, width, height }
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (capsuleInnerRef.current) observer.observe(capsuleInnerRef.current);
    return () => observer.disconnect();
  }, [api, layoutKey]);

  // Two-phase reveal: first resize the transparent native window with the
  // menu occupying layout but invisible, then fade the card in after the
  // WebView has repainted at its final size. This avoids the one-frame
  // transparent/flash artifact caused by resizing a visible popover.
  useEffect(() => {
    if (!openMenu) {
      setRevealedMenuKey(null);
      return;
    }
    let cancelled = false;
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => {
        if (!cancelled) setRevealedMenuKey(layoutKey);
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(first);
      if (second) window.cancelAnimationFrame(second);
    };
  }, [openMenu, layoutKey]);

  const menuRevealed = revealedMenuKey === layoutKey;

  useEffect(() => {
    document.title = t("record.start.windowTitle");
  }, [t]);

  useEffect(() => {
    const element = stackRef.current;
    const hasRealLayout = !!element && element.getBoundingClientRect().height > 0;
    if (hasRealLayout && measuredLayout?.key !== layoutKey) return;
    void api
      .setHeight(desiredHeight, desiredWidth, false)
      .catch(() => undefined);
  }, [api, desiredHeight, desiredWidth, layoutKey, measuredLayout]);

  const reload = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const initial = !loadedRef.current;
    if (initial) {
      setLoading(true);
      setLoadError(null);
    }
    if (!sourcesRef.current) {
      setSourcesLoading(true);
      setSourcesError(null);
    }
    try {
      const [stateRes, sourcesRes] = await Promise.all([
        api.getState(),
        api.sources(),
        api.status(),
      ]);
      if (seq !== loadSeqRef.current) return;

      if (stateRes && stateRes.ok && stateRes.state) {
        const state = stateRes.state;
        setDraft(draftFrom(resolveRecordSettings(state.settings?.record)));
        loadedRef.current = true;
        setLoaded(true);
        setLoadError(null);
        if (onLocale) {
          const nextLocale = state.app?.locale;
          if (nextLocale) onLocale(nextLocale);
        }
      } else if (!loadedRef.current) {
        setLoadError(stateRes?.error || "");
      }

      if (sourcesRes && sourcesRes.ok) {
        setSources(sourcesRes);
        setSourcesError(null);
      } else {
        setSources(null);
        setSourcesError(sourcesRes?.error || "");
      }
      setSourcesLoading(false);

      if (loadedRef.current) {
        setWindowQuery("");
        setRegionRect(null);
      }
      setError(null);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      const message = errorText(err);
      if (!loadedRef.current) setLoadError(message);
      else setSourcesError(message);
      setSourcesLoading(false);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [api, onLocale]);

  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    void reloadRef.current();
    const offOpen = api.onOpen(() => {
      setOpenMenu(null);
      setError(null);
      setWindowQuery("");
      void api.setHeight(RECORD_START_HEIGHTS.collapsed).catch(() => undefined);
      void reloadRef.current();
    });
    const offRegion = api.onRegionSelected((info) => {
      setDraft((previous) => ({
        ...previous,
        sourceKind: "region",
        sourceId: info.sourceId || previous.sourceId,
        sourceLabel: info.sourceLabel || previous.sourceLabel,
      }));
      if (info.width !== undefined && info.height !== undefined) {
        setRegionRect({ width: info.width, height: info.height });
      } else {
        setRegionRect(parseRegionSize(info.sourceLabel));
      }
      setError(null);
      setWindowQuery("");
      setOpenMenu(null);
    });
    return () => {
      offOpen();
      offRegion();
    };
  }, [api]);

  const monitors = sources?.monitors ?? [];
  const primaryMonitor = monitors.find((item) => item.primary) ?? monitors[0];
  const selectedMonitorId = monitors.some((monitor) => monitor.id === draft.sourceId)
    ? draft.sourceId
    : primaryMonitor?.id || "";
  const allWindows = sources?.windows ?? [];
  const query = windowQuery.trim().toLowerCase();
  const filteredWindows = query
    ? allWindows.filter((item) =>
        `${item.title} ${item.app}`.toLowerCase().includes(query)
      )
    : allWindows;
  const hasBrowserWindow = allWindows.some((item) => item.kind === "browser");

  const regionSelected =
    draft.sourceKind === "region" && !!(draft.sourceId || draft.sourceLabel);
  const regionSizeText = regionRect
    ? `${Math.round(regionRect.width)} × ${Math.round(regionRect.height)}`
    : "";
  const regionDisplay = draft.sourceLabel || regionSizeText || draft.sourceId;

  const selectedMonitor =
    monitors.find((monitor) => monitor.id === draft.sourceId) ?? primaryMonitor;
  const sourceSummary =
    draft.sourceKind === "window"
      ? draft.sourceId
        ? draft.sourceLabel ||
          allWindows.find((item) => item.id === draft.sourceId)?.title ||
          allWindows.find((item) => item.id === draft.sourceId)?.app ||
          draft.sourceId
        : t("record.start.source.chooseWindow")
      : draft.sourceKind === "region"
        ? regionSelected
          ? regionDisplay
          : t("record.start.source.chooseRegion")
        : selectedMonitor?.name ||
          draft.sourceLabel ||
          t("record.start.source.monitor");
  const resolutionSummary =
    draft.resolution === "source"
      ? t("record.start.resolution.source")
      : draft.resolution;
  const qualitySummary = `${resolutionSummary} · ${draft.fps}`;
  const SourceIcon =
    draft.sourceKind === "window"
      ? AppWindow
      : draft.sourceKind === "region"
        ? Crosshair
        : Monitor;

  const changeSourceKind = (next: RecordSourceKind) => {
    setError(null);
    if (next !== "region") setRegionRect(null);
    setDraft((previous) => {
      if (previous.sourceKind === next) return previous;
      if (next === "monitor") {
        return {
          ...previous,
          sourceKind: "monitor",
          sourceId: primaryMonitor?.id || "",
          sourceLabel: primaryMonitor?.name || "",
        };
      }
      return { ...previous, sourceKind: next, sourceId: "", sourceLabel: "" };
    });
    if (next === "region") void pickRegion();
  };

  /* Picking a concrete display/window commits the choice and folds the popover. */
  const selectMonitor = (monitor: (typeof monitors)[number]) => {
    setError(null);
    setDraft((previous) => ({
      ...previous,
      sourceKind: "monitor",
      sourceId: monitor.id,
      sourceLabel: monitor.name,
    }));
    setOpenMenu(null);
  };

  const selectWindow = (source: RecordWindowSource) => {
    setError(null);
    setDraft((previous) => ({
      ...previous,
      sourceKind: "window",
      sourceId: source.id,
      sourceLabel: source.title || source.app || source.id,
    }));
    setWindowQuery("");
    setOpenMenu(null);
  };

  const toggleMenu = (menu: MenuId) => {
    if (!loaded || submitting) return;
    setError(null);
    setOpenMenu((current) => (current === menu ? null : menu));
  };

  const toggleAudio = (field: "microphoneEnabled" | "systemAudioEnabled") => {
    setError(null);
    setDraft((previous) => ({ ...previous, [field]: !previous[field] }));
  };

  const selectFocusMode = (mode: FocusMode) => {
    setError(null);
    setDraft((previous) =>
      mode === "off"
        ? { ...previous, autoFocus: false }
        : { ...previous, autoFocus: true, focusStrength: mode }
    );
    setOpenMenu(null);
  };

  const pickRegion = async () => {
    if (regionBusy) return;
    setRegionBusy(true);
    setError(null);
    try {
      const res = await api.beginRegionSelect();
      if (!res || res.ok === false) {
        setError(
          t("record.start.source.regionPickError", {
            error: messageOf(res?.error, res?.hint, t("common.unknownError")),
          })
        );
      }
    } catch (err) {
      setError(
        t("record.start.source.regionPickError", {
          error: errorText(err) || t("common.unknownError"),
        })
      );
    } finally {
      setRegionBusy(false);
    }
  };

  const resolveTarget = ():
    | { ok: true; sourceKind: RecordSourceKind; sourceId: string; sourceLabel: string }
    | { ok: false; error: string } => {
    if (draft.sourceKind === "window") {
      if (!draft.sourceId) return { ok: false, error: t("record.start.error.pickWindow") };
      const found = allWindows.find((item) => item.id === draft.sourceId);
      return {
        ok: true,
        sourceKind: "window",
        sourceId: draft.sourceId,
        sourceLabel: draft.sourceLabel || found?.title || found?.app || draft.sourceId,
      };
    }
    if (draft.sourceKind === "region") {
      if (!draft.sourceId) return { ok: false, error: t("record.start.error.pickRegion") };
      return {
        ok: true,
        sourceKind: "region",
        sourceId: draft.sourceId,
        sourceLabel: draft.sourceLabel || regionSizeText || draft.sourceId,
      };
    }
    const chosen =
      monitors.find((monitor) => monitor.id === draft.sourceId) ?? primaryMonitor;
    if (!chosen) return { ok: false, error: t("record.start.error.noMonitor") };
    return {
      ok: true,
      sourceKind: "monitor",
      sourceId: chosen.id,
      sourceLabel: chosen.name || draft.sourceLabel || chosen.id,
    };
  };

  const closePanel = async () => {
    if (submitting) return;
    setError(null);
    try {
      const res = await api.close();
      if (res && res.ok === false) {
        setError(
          t("record.start.error.close", {
            error: messageOf(res.error, res.hint, t("common.unknownError")),
          })
        );
      }
    } catch (err) {
      setError(
        t("record.start.error.close", {
          error: errorText(err) || t("common.unknownError"),
        })
      );
    }
  };

  actionsRef.current = {
    close: () => {
      void closePanel();
    },
    closeMenu: () => setOpenMenu(null),
  };

  const focusMode: FocusMode = draft.autoFocus ? draft.focusStrength : "off";
  const focusModeLabel = t(`settings.record.focus.${focusMode}`);
  const focusTriggerLabel = `${t("record.start.autofocus.label")}：${focusModeLabel}`;

  const submit = async () => {
    if (submitting || loading || !loaded) return;
    const target = resolveTarget();
    if (!target.ok) {
      setOpenMenu(null);
      setError(target.error);
      return;
    }
    setSubmitting(true);
    setOpenMenu(null);
    setError(null);
    try {
      /* Persist every choice made in this capsule before the backend reads the
       * runtime settings for `record_start` (single atomic patch). The global
       * `microphoneId` is intentionally left untouched. */
      const saved = await api.updateSettings({
        record: {
          sourceKind: target.sourceKind,
          sourceId: target.sourceId,
          sourceLabel: target.sourceLabel,
          fps: draft.fps,
          resolution: draft.resolution,
          quality: draft.quality,
          countdownSecs: draft.countdownSecs,
          microphoneEnabled: draft.microphoneEnabled,
          systemAudioEnabled: draft.systemAudioEnabled,
          autoFocus: draft.autoFocus,
          focusStrength: draft.focusStrength,
          audioMode: deriveRecordAudioMode(
            draft.microphoneEnabled,
            draft.systemAudioEnabled
          ),
        },
      });
      if (!saved || saved.ok === false) {
        setError(
          t("record.start.error.save", {
            error: messageOf(saved?.error, undefined, t("common.unknownError")),
          })
        );
        return;
      }
      const res = await api.start({
        sourceKind: target.sourceKind,
        sourceId: target.sourceId,
        sourceLabel: target.sourceLabel,
      });
      if (!res || res.ok === false) {
        setError(
          t("record.start.error.start", {
            error: messageOf(res?.error, res?.hint, t("common.unknownError")),
          })
        );
        return;
      }
      /* On success the backend hides the window and resets its height; keep
       * the resolved target locally so a delayed hide does not flash stale data. */
      setDraft((previous) => ({
        ...previous,
        sourceKind: target.sourceKind,
        sourceId: target.sourceId,
        sourceLabel: target.sourceLabel,
      }));
    } catch (err) {
      setError(
        t("record.start.error.start", {
          error: errorText(err) || t("common.unknownError"),
        })
      );
    } finally {
      setSubmitting(false);
    }
  };

  /* Esc: an open popover wins; otherwise the capsule closes like `record_start_close`. */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key !== "Escape" && event.key !== "Esc") return;
      event.preventDefault();
      event.stopPropagation();
      if (menuOpenRef.current) {
        actionsRef.current.closeMenu();
      } else {
        actionsRef.current.close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  /* Clicking the transparent area around the capsule / popover folds the
   * popover; a submission error pill is dismissed the same way. */
  const onRootClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      typeof target.closest === "function" &&
      target.closest(".rst-capsule, .rst-menu, .rst-error-pill")
    ) {
      return;
    }
    if (openMenu) {
      setOpenMenu(null);
      return;
    }
    if (error) setError(null);
  };

  /* The capsule surface and its grip drag the frameless window; controls keep
   * their normal click behaviour. */
  const onCapsuleMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, input, a")) return;
    const controls = recordWindowControls();
    if (!controls?.startDragging) return;
    event.preventDefault();
    runRecordWindowAction(() => controls.startDragging?.());
  };

  const submitDisabled = submitting || loading || !loaded;
  const bubbleText = loadFailed
    ? t("record.start.loadError", { error: loadError || t("common.unknownError") })
    : error || "";

  return (
    <div
      className="rst-window"
      data-testid="record-start-panel"
      data-ready={loaded ? "true" : "false"}
      data-expanded={openMenu ?? "none"}
      onClick={onRootClick}
    >
      <div className="rst-stack" ref={stackRef}>
        {bubbleVisible ? (
          <div
            className="rst-error-pill"
            role="alert"
            data-testid={loadFailed ? "record-start-load-error" : "record-start-error"}
            title={bubbleText}
          >
            <TriangleAlert size={14} aria-hidden="true" />
            <span className="rst-error-text">{bubbleText}</span>
            {loadFailed ? (
              <button
                type="button"
                className="rst-error-retry"
                data-testid="record-start-retry"
                onClick={() => void reload()}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>{t("common.retry")}</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {openMenu === "source" ? (
          <div
            className={cn("rst-menu rst-source-menu", menuRevealed && "is-revealed")}
            id="record-start-source-menu"
            data-testid="record-start-source-menu"
            role="dialog"
            aria-label={t("record.start.source.title")}
          >
            <SegmentedControl<RecordSourceKind>
              value={draft.sourceKind}
              options={[
                {
                  value: "monitor",
                  testId: "record-start-source-monitor",
                  label: (
                    <TabLabel icon={<Monitor size={14} aria-hidden="true" />}>
                      {t("record.start.source.monitor")}
                    </TabLabel>
                  ),
                },
                {
                  value: "window",
                  testId: "record-start-source-window",
                  label: (
                    <TabLabel icon={<AppWindow size={14} aria-hidden="true" />}>
                      {t("record.start.source.window")}
                    </TabLabel>
                  ),
                },
                {
                  value: "region",
                  testId: "record-start-source-region",
                  label: (
                    <TabLabel icon={<Crosshair size={14} aria-hidden="true" />}>
                      {t("record.start.source.region")}
                    </TabLabel>
                  ),
                },
              ]}
              onChange={changeSourceKind}
              ariaLabel={t("record.start.source.title")}
              className="rst-seg rst-source-tabs"
            />

            <div className="rst-source-panel">
              {draft.sourceKind === "monitor" ? (
                sourcesLoading && !sources ? (
                  <div className="rst-source-state" role="status">
                    <LoaderCircle size={18} className="rec-spin" aria-hidden="true" />
                    <span>{t("record.start.loading")}</span>
                  </div>
                ) : sourcesError && !sources ? (
                  <div
                    className="rst-source-state"
                    role="alert"
                    data-testid="record-start-sources-error"
                  >
                    <span>{t("record.start.source.loadError")}</span>
                    <button
                      type="button"
                      className="rst-small-btn"
                      data-testid="record-start-sources-retry"
                      onClick={() => void reload()}
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      <span>{t("common.retry")}</span>
                    </button>
                  </div>
                ) : monitors.length === 0 ? (
                  <p className="rst-empty" data-testid="record-start-monitors-empty">
                    {t("record.start.source.emptyMonitors")}
                  </p>
                ) : (
                  <div
                    className="rst-list rst-monitor-list"
                    role="radiogroup"
                    aria-label={t("record.start.source.monitor")}
                  >
                    {monitors.map((monitor) => {
                      const selected = selectedMonitorId === monitor.id;
                      return (
                        <button
                          key={monitor.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className={cn("rst-item", selected && "is-selected")}
                          data-testid={`record-start-monitor-${monitor.id}`}
                          onClick={() => selectMonitor(monitor)}
                        >
                          <span className="rst-item-icon" aria-hidden="true">
                            <Monitor size={18} />
                          </span>
                          <span className="rst-item-copy">
                            <span className="rst-item-title-row">
                              <span className="rst-item-title">{monitor.name}</span>
                              {monitor.primary ? (
                                <span className="rst-tag">
                                  {t("record.start.source.primary")}
                                </span>
                              ) : null}
                            </span>
                            <span className="rst-item-meta">
                              {`${monitor.width} × ${monitor.height}`}
                            </span>
                          </span>
                          <span className="rst-item-check" aria-hidden="true">
                            {selected ? <Check size={15} /> : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )
              ) : draft.sourceKind === "window" ? (
                <div className="rst-window-pane">
                  <label className="rst-search">
                    <Search size={15} aria-hidden="true" />
                    <input
                      type="search"
                      className="rst-search-input"
                      data-testid="record-start-window-search"
                      value={windowQuery}
                      onChange={(event) => setWindowQuery(event.target.value)}
                      placeholder={t("record.start.source.windowSearch")}
                      aria-label={t("record.start.source.windowSearch")}
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </label>
                  {hasBrowserWindow ? (
                    <p className="rst-browser-hint" data-testid="record-start-browser-hint">
                      <Globe2 size={13} aria-hidden="true" />
                      <span>{t("record.start.source.browserHint")}</span>
                    </p>
                  ) : null}
                  {sourcesLoading && !sources ? (
                    <div className="rst-source-state" role="status">
                      <LoaderCircle size={18} className="rec-spin" aria-hidden="true" />
                      <span>{t("record.start.loading")}</span>
                    </div>
                  ) : sourcesError && !sources ? (
                    <div
                      className="rst-source-state"
                      role="alert"
                      data-testid="record-start-sources-error"
                    >
                      <span>{t("record.start.source.loadError")}</span>
                      <button
                        type="button"
                        className="rst-small-btn"
                        data-testid="record-start-sources-retry"
                        onClick={() => void reload()}
                      >
                        <RefreshCw size={13} aria-hidden="true" />
                        <span>{t("common.retry")}</span>
                      </button>
                    </div>
                  ) : allWindows.length === 0 ? (
                    <p className="rst-empty" data-testid="record-start-windows-empty">
                      {t("record.start.source.emptyWindows")}
                    </p>
                  ) : filteredWindows.length === 0 ? (
                    <p className="rst-empty" data-testid="record-start-windows-no-match">
                      {t("record.start.source.emptyWindowsMatch", {
                        query: windowQuery.trim(),
                      })}
                    </p>
                  ) : (
                    <div
                      className="rst-list rst-window-list"
                      role="listbox"
                      aria-label={t("record.start.source.window")}
                    >
                      {filteredWindows.map((source) => {
                        const selected =
                          draft.sourceKind === "window" && draft.sourceId === source.id;
                        const isBrowser = source.kind === "browser";
                        return (
                          <button
                            key={source.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            className={cn("rst-item", selected && "is-selected")}
                            data-testid={`record-start-window-${source.id}`}
                            data-kind={source.kind}
                            title={source.title}
                            onClick={() => selectWindow(source)}
                          >
                            <span
                              className="rst-item-icon"
                              data-kind={source.kind}
                              aria-hidden="true"
                            >
                              {isBrowser ? <Globe2 size={17} /> : <AppWindow size={17} />}
                            </span>
                            <span className="rst-item-copy">
                              <span className="rst-item-title-row">
                                <span className="rst-item-title rst-ellipsis">
                                  {source.title}
                                </span>
                                {isBrowser ? (
                                  <span className="rst-tag rst-tag-browser">
                                    {t("record.start.source.browserBadge")}
                                  </span>
                                ) : null}
                              </span>
                              <span className="rst-item-meta rst-ellipsis">
                                {source.app}
                                {source.width && source.height
                                  ? ` · ${source.width} × ${source.height}`
                                  : ""}
                              </span>
                            </span>
                            <span className="rst-item-check" aria-hidden="true">
                              {selected ? <Check size={15} /> : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rst-region-pane" data-testid="record-start-region-pane">
                  <div className="rst-region-copy">
                    <span className="rst-region-icon" aria-hidden="true">
                      <Crosshair size={20} />
                    </span>
                    <div className="rst-region-text">
                      <p className="rst-region-desc">
                        {t("record.start.source.regionHint")}
                      </p>
                      <p
                        className="rst-region-selection"
                        data-testid="record-start-region-selection"
                        data-selected={regionSelected ? "true" : "false"}
                      >
                        {regionSelected
                          ? regionDisplay
                          : t("record.start.source.regionNone")}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="rst-small-btn"
                    data-testid="record-start-pick-region"
                    disabled={regionBusy}
                    onClick={() => void pickRegion()}
                  >
                    {regionBusy ? (
                      <LoaderCircle size={14} className="rec-spin" aria-hidden="true" />
                    ) : (
                      <Crosshair size={14} aria-hidden="true" />
                    )}
                    <span>
                      {regionSelected
                        ? t("record.start.source.regionRepick")
                        : t("record.start.source.regionPick")}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {openMenu === "quality" ? (
          <div
            className={cn("rst-menu rst-quality-menu", menuRevealed && "is-revealed")}
            id="record-start-quality-menu"
            data-testid="record-start-quality-menu"
            role="dialog"
            aria-label={t("record.start.options.title")}
          >
            <div className="rst-option-row">
              <span className="rst-option-label">{t("record.start.resolution.label")}</span>
              <SegmentedControl<string>
                value={draft.resolution}
                options={[
                  {
                    value: "source",
                    testId: "record-start-resolution-source",
                    label: t("record.start.resolution.source"),
                  },
                  { value: "1080p", testId: "record-start-resolution-1080p", label: "1080p" },
                  { value: "720p", testId: "record-start-resolution-720p", label: "720p" },
                  { value: "480p", testId: "record-start-resolution-480p", label: "480p" },
                ]}
                onChange={(next) =>
                  setDraft((previous) => ({
                    ...previous,
                    resolution: next as RecordResolution,
                  }))
                }
                ariaLabel={t("record.start.resolution.label")}
                className="rst-option-seg"
              />
            </div>

            <div className="rst-option-row">
              <span className="rst-option-label">{t("record.start.fps.label")}</span>
              <SegmentedControl<string>
                value={String(draft.fps)}
                options={[24, 30, 60].map((value) => ({
                  value: String(value),
                  testId: `record-start-fps-${value}`,
                  label: `${value} fps`,
                }))}
                onChange={(next) =>
                  setDraft((previous) => ({ ...previous, fps: Number(next) as RecordFps }))
                }
                ariaLabel={t("record.start.fps.label")}
                className="rst-option-seg"
              />
            </div>

            <div className="rst-option-row">
              <span className="rst-option-label">{t("record.start.quality.label")}</span>
              <SegmentedControl<string>
                value={draft.quality}
                options={[
                  {
                    value: "high",
                    testId: "record-start-quality-high",
                    label: t("record.start.quality.high"),
                  },
                  {
                    value: "balanced",
                    testId: "record-start-quality-balanced",
                    label: t("record.start.quality.balanced"),
                  },
                  {
                    value: "compact",
                    testId: "record-start-quality-compact",
                    label: t("record.start.quality.compact"),
                  },
                ]}
                onChange={(next) =>
                  setDraft((previous) => ({
                    ...previous,
                    quality: next as RecordQuality,
                  }))
                }
                ariaLabel={t("record.start.quality.label")}
                className="rst-option-seg"
              />
            </div>

            <div className="rst-option-row">
              <span className="rst-option-label">{t("record.start.countdown.label")}</span>
              <SegmentedControl<string>
                value={String(draft.countdownSecs)}
                options={[
                  {
                    value: "0",
                    testId: "record-start-countdown-0",
                    label: t("record.start.countdown.off"),
                  },
                  {
                    value: "3",
                    testId: "record-start-countdown-3",
                    label: t("record.start.countdown.seconds", { count: 3 }),
                  },
                  {
                    value: "5",
                    testId: "record-start-countdown-5",
                    label: t("record.start.countdown.seconds", { count: 5 }),
                  },
                ]}
                onChange={(next) =>
                  setDraft((previous) => ({
                    ...previous,
                    countdownSecs: Math.max(0, Math.min(5, Number(next) || 0)),
                  }))
                }
                ariaLabel={t("record.start.countdown.label")}
                className="rst-option-seg"
              />
            </div>
          </div>
        ) : null}

        {openMenu === "focus" ? (
          <div
            className={cn("rst-menu rst-focus-menu", menuRevealed && "is-revealed")}
            id="record-start-focus-menu"
            data-testid="record-start-focus-menu"
            role="dialog"
            aria-label={t("record.start.focus.menu")}
            ref={focusMenuRef}
            style={{ left: focusMenuOffset }}
          >
            <div
              className="rst-focus-options"
              role="radiogroup"
              aria-label={t("record.start.focus.menu")}
            >
              {FOCUS_MODES.map((mode) => {
                const selected = focusMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={cn("rst-focus-option", selected && "is-selected")}
                    data-testid={`record-start-focus-${mode}`}
                    onClick={() => selectFocusMode(mode)}
                  >
                    <FocusModeIcon mode={mode} />
                    <span className="rst-focus-option-label">
                      {t(`settings.record.focus.${mode}`)}
                    </span>
                    {selected ? <Check size={15} aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div
          className="rst-capsule"
          role="toolbar"
          aria-label={t("record.start.windowTitle")}
          data-testid="record-start-capsule"
          onMouseDown={onCapsuleMouseDown}
        >
          <div className="rst-capsule-inner" ref={capsuleInnerRef}>
            <span
            className="rst-drag-handle"
            data-testid="record-start-drag"
            title={t("record.start.drag")}
            aria-hidden="true"
          >
            <GripVertical size={15} aria-hidden="true" />
          </span>

          <button
            type="button"
            className="rst-icon-btn rst-close-btn"
            data-testid="record-start-close"
            aria-label={t("common.close")}
            title={t("common.close")}
            disabled={submitting}
            onClick={() => void closePanel()}
          >
            <X size={15} aria-hidden="true" />
          </button>

          <button
            type="button"
            id="record-start-source-trigger"
            className="rst-trigger rst-source-trigger"
            data-testid="record-start-source-trigger"
            aria-haspopup="dialog"
            aria-expanded={openMenu === "source"}
            aria-controls="record-start-source-menu"
            aria-label={t("record.start.source.triggerAria", { label: sourceSummary })}
            title={sourceSummary}
            disabled={!loaded || submitting}
            onClick={() => toggleMenu("source")}
          >
            <SourceIcon size={15} aria-hidden="true" />
            <span className="rst-trigger-text">{sourceSummary}</span>
            <ChevronDown size={14} className="rst-chevron" aria-hidden="true" />
          </button>

          <button
            type="button"
            id="record-start-quality-trigger"
            className="rst-trigger rst-quality-trigger"
            data-testid="record-start-quality-trigger"
            aria-haspopup="dialog"
            aria-expanded={openMenu === "quality"}
            aria-controls="record-start-quality-menu"
            aria-label={t("record.start.quality.triggerAria", { summary: qualitySummary })}
            title={qualitySummary}
            disabled={!loaded || submitting}
            onClick={() => toggleMenu("quality")}
          >
            <SlidersHorizontal size={15} aria-hidden="true" />
            <span className="rst-trigger-text">{qualitySummary}</span>
            <ChevronDown size={14} className="rst-chevron" aria-hidden="true" />
          </button>

          <span className="rst-divider" aria-hidden="true" />

          <button
            type="button"
            className="rst-icon-btn"
            data-testid="record-start-mic"
            aria-pressed={draft.microphoneEnabled}
            aria-label={t("record.start.mic.label")}
            title={t("record.start.mic.label")}
            disabled={!loaded || submitting}
            onClick={() => toggleAudio("microphoneEnabled")}
          >
            {draft.microphoneEnabled ? (
              <Mic size={17} aria-hidden="true" />
            ) : (
              <MicOff size={17} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="rst-icon-btn"
            data-testid="record-start-volume"
            aria-pressed={draft.systemAudioEnabled}
            aria-label={t("record.start.volume.label")}
            title={t("record.start.volume.label")}
            disabled={!loaded || submitting}
            onClick={() => toggleAudio("systemAudioEnabled")}
          >
            {draft.systemAudioEnabled ? (
              <Volume2 size={17} aria-hidden="true" />
            ) : (
              <VolumeX size={17} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            ref={focusTriggerRef}
            className="rst-icon-btn rst-autofocus-btn"
            data-testid="record-start-autofocus"
            aria-pressed={draft.autoFocus}
            aria-haspopup="menu"
            aria-expanded={openMenu === "focus"}
            aria-controls="record-start-focus-menu"
            aria-label={focusTriggerLabel}
            title={focusTriggerLabel}
            data-focus-mode={focusMode}
            disabled={!loaded || submitting}
            onClick={() => toggleMenu("focus")}
          >
            <FocusModeIcon mode={focusMode} />
          </button>

          <motion.button
            type="button"
            className="rst-submit-btn"
            data-testid="record-start-submit"
            aria-label={t("record.start.submit")}
            title={t("record.start.submit")}
            disabled={submitDisabled}
            aria-busy={submitting || undefined}
            onClick={() => void submit()}
            whileHover={reduceMotion || submitDisabled ? undefined : { y: -1 }}
            whileTap={reduceMotion || submitDisabled ? undefined : { scale: 0.94 }}
            transition={{ type: "spring", stiffness: 420, damping: 26 }}
          >
            {submitting ? (
              <LoaderCircle size={16} className="rec-spin" aria-hidden="true" />
            ) : (
              <Circle size={12} fill="currentColor" aria-hidden="true" />
            )}
          </motion.button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default RecordStartWindow;
