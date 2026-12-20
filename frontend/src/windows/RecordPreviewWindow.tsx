/* Recording preview + lightweight editor (window label `record-preview`,
 * entry record-preview.html).
 *
 * A dark "studio" surface that follows the Taste tokens for accent and
 * typography. `record_last_session` hydrates the latest recording and the
 * `record-session-ready` event replaces it whenever a new recording finishes.
 * Playback is driven by our own transport so the trim selection can bound the
 * preview (playback stops and rewinds at the trim end). Export calls
 * `record_edit({ sessionId, startMs, endMs, mute })`, swaps in the returned
 * session, and shows the exported file name + path in a result banner.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  CheckCircle2,
  Clapperboard,
  Clock,
  Film,
  FolderOpen,
  HardDrive,
  LoaderCircle,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  TriangleAlert,
  VolumeX,
  X,
} from "lucide-react";
import { Switch } from "@rare-ui/core";

import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { createRecordApi, type RecordApi } from "@/lib/record/api";
import {
  clamp,
  errorText,
  formatClipDuration,
  formatFileSize,
  formatPlaybackTime,
  formatResolution,
  formatSecondsInput,
  parseSecondsInput,
} from "@/lib/record/format";
import { guessRecordLocale } from "@/lib/record/locale";
import {
  IDLE_RECORD_RUNTIME,
  type RecordRuntimeState,
  type RecordSession,
} from "@/lib/record/types";
import { convertFileSrc } from "@/lib/tauri";

const previewRecordApi = createRecordApi("record-preview");
/** The trim window is never allowed to collapse below 0.2 s (shorter clips
 * fall back to half their duration). */
const MIN_TRIM_SEC = 0.2;

export interface RecordPreviewWindowProps {
  api?: RecordApi;
  initialLocale?: Locale;
}

export function RecordPreviewWindow({
  api = previewRecordApi,
  initialLocale,
}: RecordPreviewWindowProps) {
  const [locale] = useState<Locale>(() =>
    normalizeLocale(initialLocale ?? guessRecordLocale())
  );
  return (
    <I18nProvider locale={locale}>
      <RecordPreviewBody api={api} />
    </I18nProvider>
  );
}

function detailOf(error: string | undefined, hint: string | undefined, fallback: string): string {
  const main = String(error ?? "").trim() || fallback;
  const extra = String(hint ?? "").trim();
  return extra ? `${main} · ${extra}` : main;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function RecordPreviewBody({ api }: { api: RecordApi }) {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion() === true;

  const [session, setSession] = useState<RecordSession | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [runtime, setRuntime] = useState<RecordRuntimeState>(IDLE_RECORD_RUNTIME);

  const [startInput, setStartInput] = useState("0");
  const [endInput, setEndInput] = useState("");
  const lastEditedRef = useRef<"start" | "end">("end");
  const [mute, setMute] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] = useState<{ name: string; path: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [videoError, setVideoError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [metadataDuration, setMetadataDuration] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<"start" | "end" | null>(null);
  const exportingRef = useRef(false);
  const pendingSessionRef = useRef<RecordSession | null>(null);
  /** Backend emits `record-session-ready` for our own `record_edit` result too.
   * Remember the just-exported id so that echo cannot wipe the result banner. */
  const lastExportRef = useRef<{ id: string; at: number } | null>(null);
  const sessionEventSeqRef = useRef(0);
  const currentTimeRef = useRef(0);
  currentTimeRef.current = currentTime;

  useEffect(() => {
    document.title = t("record.preview.windowTitle");
  }, [t]);

  /* ---- Derived trim range ------------------------------------------------ */

  const durationSec = session
    ? session.durationMs > 0
      ? session.durationMs / 1000
      : metadataDuration
    : 0;
  const hasDuration = Number.isFinite(durationSec) && durationSec > 0;
  const minGap = Math.min(MIN_TRIM_SEC, Math.max(0.01, durationSec / 2));
  const parsedStart = parseSecondsInput(startInput);
  const parsedEnd = parseSecondsInput(endInput);
  const startInvalid = parsedStart === null && startInput.trim() !== "";
  const endInvalid = parsedEnd === null && endInput.trim() !== "";
  let startSec = parsedStart === null ? 0 : clamp(parsedStart, 0, durationSec);
  let endSec = parsedEnd === null ? durationSec : clamp(parsedEnd, 0, durationSec);
  if (lastEditedRef.current === "start") {
    startSec = Math.min(startSec, Math.max(0, endSec - minGap));
  } else {
    endSec = Math.max(endSec, Math.min(durationSec, startSec + minGap));
  }
  startSec = clamp(startSec, 0, Math.max(0, durationSec));
  endSec = clamp(endSec, 0, Math.max(0, durationSec));
  if (endSec - startSec < minGap && hasDuration) {
    if (lastEditedRef.current === "start") {
      startSec = Math.max(0, endSec - minGap);
    } else {
      endSec = Math.min(durationSec, startSec + minGap);
    }
  }
  const trimInvalid = !!session && (!hasDuration || startInvalid || endInvalid);
  const trimError = !session
    ? null
    : !hasDuration
      ? t("record.preview.trim.durationError")
      : startInvalid || endInvalid
        ? t("record.preview.trim.error")
        : null;
  const selectionMs = Math.max(0, (endSec - startSec) * 1000);
  const selectionLabel = formatClipDuration(selectionMs);
  const pct = (seconds: number) =>
    hasDuration ? clamp(seconds / durationSec, 0, 1) * 100 : 0;

  const videoSrc = useMemo(
    () => (session?.path ? convertFileSrc(session.path) : ""),
    [session?.path]
  );
  const videoTimeLabel = `${formatPlaybackTime(currentTime)} / ${formatPlaybackTime(durationSec)}`;

  const runtimeLabel =
    runtime.status === "recording"
      ? t("record.preview.state.recording")
      : runtime.status === "countdown"
        ? t("record.preview.state.countdown")
        : runtime.status === "processing"
          ? t("record.preview.state.processing")
          : runtime.status === "error"
            ? t("record.preview.state.error")
            : "";

  /* ---- Session plumbing -------------------------------------------------- */

  const applySession = useCallback((next: RecordSession | null, exported = false) => {
    setSession(next);
    setPhase("ready");
    setLoadError("");
    setStartInput("0");
    setEndInput(next && next.durationMs > 0 ? formatSecondsInput(next.durationMs / 1000) : "");
    lastEditedRef.current = "end";
    setMute(false);
    setExportError(null);
    setExportResult(exported && next ? { name: next.name, path: next.path } : null);
    setActionError(null);
    setVideoError(false);
    setPlaying(false);
    setCurrentTime(0);
    setMetadataDuration(0);
  }, []);

  const loadLastSession = useCallback(
    async (force = false) => {
      const seenAtStart = sessionEventSeqRef.current;
      setPhase("loading");
      setLoadError("");
      try {
        const res = await api.lastSession();
        if (!force && sessionEventSeqRef.current !== seenAtStart) return;
        if (res && res.ok) {
          if (res.session) {
            applySession(res.session);
          } else {
            setSession(null);
            setPhase("ready");
          }
        } else {
          setLoadError(res?.error || "");
          setPhase("error");
        }
      } catch (error) {
        if (!force && sessionEventSeqRef.current !== seenAtStart) return;
        setLoadError(errorText(error) || "");
        setPhase("error");
      }
    },
    [api, applySession]
  );

  useEffect(() => {
    void loadLastSession();
    const offState = api.onState((next) => setRuntime(next));
    const offSession = api.onSessionReady((next) => {
      sessionEventSeqRef.current += 1;
      const echo = lastExportRef.current;
      if (echo && echo.id === next.id && Date.now() - echo.at < 5000) return;
      if (exportingRef.current) {
        pendingSessionRef.current = next;
        return;
      }
      applySession(next);
    });
    return () => {
      offState();
      offSession();
    };
  }, [api, applySession, loadLastSession]);

  /* Keep the playback head inside the trim window when the handles move. */
  useEffect(() => {
    if (!session || !hasDuration) return;
    const time = currentTimeRef.current;
    if (time < startSec - 0.001 || time > endSec + 0.001) {
      const video = videoRef.current;
      setCurrentTime(startSec);
      if (video) {
        try {
          video.currentTime = startSec;
        } catch {
          /* video not ready yet */
        }
      }
      if (playing) {
        try {
          video?.pause();
        } catch {
          /* not playing */
        }
        setPlaying(false);
      }
    }
    // The range is the trigger; currentTime / playing are read as live values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startSec, endSec, hasDuration, session?.id]);

  /* ---- Playback controls ------------------------------------------------- */

  const seekTo = (seconds: number) => {
    const next = clamp(seconds, 0, hasDuration ? durationSec : 0);
    setCurrentTime(next);
    const video = videoRef.current;
    if (video) {
      try {
        video.currentTime = next;
      } catch {
        /* not ready */
      }
    }
  };

  const togglePlay = async () => {
    const video = videoRef.current;
    if (!video || videoError || !videoSrc) return;
    const active = playing || !video.paused;
    if (active) {
      try {
        video.pause();
      } catch {
        /* ignore */
      }
      setPlaying(false);
      return;
    }
    /* Re-enter the selection from its start when the head sits outside it. */
    if (
      video.currentTime < startSec - 0.02 ||
      video.currentTime >= endSec - 0.02 ||
      video.ended
    ) {
      try {
        video.currentTime = startSec;
      } catch {
        /* ignore */
      }
    }
    try {
      const started = video.play();
      if (started && typeof started.then === "function") {
        void started.then(undefined, () => setPlaying(false));
      }
      setPlaying(true);
    } catch {
      setPlaying(false);
    }
  };

  const onTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    const time = Number(video.currentTime) || 0;
    setCurrentTime(time);
    if (time >= endSec - 0.02 && (playing || !video.paused)) {
      try {
        video.pause();
      } catch {
        /* ignore */
      }
      try {
        video.currentTime = startSec;
      } catch {
        /* ignore */
      }
      setPlaying(false);
      setCurrentTime(startSec);
    }
  };

  const onVideoEnded = () => {
    setPlaying(false);
    const video = videoRef.current;
    if (video && hasDuration) {
      try {
        video.currentTime = startSec;
      } catch {
        /* ignore */
      }
    }
    setCurrentTime(startSec);
  };

  const onLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    const mediaDuration = Number(video.duration);
    if (Number.isFinite(mediaDuration) && mediaDuration > 0) {
      setMetadataDuration(mediaDuration);
    }
    setVideoError(false);
  };

  const onStageKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === " " || event.key === "Spacebar") {
      event.preventDefault();
      void togglePlay();
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      seekTo(currentTime - (event.shiftKey ? 5 : 1));
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      seekTo(currentTime + (event.shiftKey ? 5 : 1));
    }
  };

  /* ---- Trim editing ------------------------------------------------------ */

  const onStartInputChange = (raw: string) => {
    lastEditedRef.current = "start";
    setStartInput(raw);
  };

  const onEndInputChange = (raw: string) => {
    lastEditedRef.current = "end";
    setEndInput(raw);
  };

  const normalizeTrimInputs = () => {
    setStartInput(formatSecondsInput(startSec));
    setEndInput(formatSecondsInput(endSec));
  };

  const ratioFromClientX = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return clamp((clientX - rect.left) / rect.width, 0, 1);
  };

  const onHandlePointerDown =
    (which: "start" | "end") => (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (exporting || !hasDuration) return;
      event.preventDefault();
      event.stopPropagation();
      dragRef.current = which;
      lastEditedRef.current = which;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* pointer capture is optional */
      }
    };

  const onTimelinePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const which = dragRef.current;
    if (!which || !hasDuration) return;
    const seconds = ratioFromClientX(event.clientX) * durationSec;
    if (which === "start") {
      lastEditedRef.current = "start";
      setStartInput(formatSecondsInput(Math.min(seconds, endSec - minGap)));
    } else {
      lastEditedRef.current = "end";
      setEndInput(formatSecondsInput(Math.max(seconds, startSec + minGap)));
    }
  };

  const onTimelinePointerUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    normalizeTrimInputs();
  };

  const onHandleKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    which: "start" | "end"
  ) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (!hasDuration || exporting) return;
    event.preventDefault();
    event.stopPropagation();
    const step = (event.shiftKey ? 1 : 0.1) * (event.key === "ArrowLeft" ? -1 : 1);
    if (which === "start") {
      lastEditedRef.current = "start";
      setStartInput(formatSecondsInput(clamp(startSec + step, 0, Math.max(0, endSec - minGap))));
    } else {
      lastEditedRef.current = "end";
      setEndInput(
        formatSecondsInput(clamp(endSec + step, startSec + minGap, durationSec))
      );
    }
  };

  const onTimelineClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!hasDuration) return;
    const target = event.target as HTMLElement | null;
    if (target && typeof target.closest === "function" && target.closest("[data-handle]")) return;
    seekTo(ratioFromClientX(event.clientX) * durationSec);
  };

  /* ---- Commands ---------------------------------------------------------- */

  const exportClip = async () => {
    if (!session || exporting) return;
    if (trimInvalid || !hasDuration) {
      setExportError(t("record.preview.export.invalid"));
      return;
    }
    setExporting(true);
    exportingRef.current = true;
    setExportError(null);
    setActionError(null);
    setExportResult(null);
    try {
      const res = await api.edit({
        sessionId: session.id,
        startMs: Math.round(startSec * 1000),
        endMs: Math.round(endSec * 1000),
        mute,
      });
      if (!res || res.ok === false) {
        setExportError(
          t("record.preview.export.error", {
            error: detailOf(res?.error, res?.hint, t("record.preview.export.errorGeneric")),
          })
        );
        return;
      }
      if (!res.session) {
        setExportError(
          t("record.preview.export.error", { error: t("record.preview.export.errorGeneric") })
        );
        return;
      }
      lastExportRef.current = { id: res.session.id, at: Date.now() };
      applySession(res.session, true);
    } catch (error) {
      setExportError(
        t("record.preview.export.error", {
          error: errorText(error) || t("record.preview.export.errorGeneric"),
        })
      );
    } finally {
      exportingRef.current = false;
      setExporting(false);
      const pending = pendingSessionRef.current;
      pendingSessionRef.current = null;
      const echo = lastExportRef.current;
      const pendingIsEcho =
        !!pending && !!echo && echo.id === pending.id && Date.now() - echo.at < 5000;
      if (pending && !pendingIsEcho) applySession(pending);
    }
  };

  const openFolder = async () => {
    if (!session) return;
    setActionError(null);
    try {
      const res = await api.openFolder(session.path);
      if (!res || res.ok === false) {
        setActionError(
          t("record.preview.openFolderError", {
            error: detailOf(res?.error, res?.hint, t("common.unknownError")),
          })
        );
      }
    } catch (error) {
      setActionError(
        t("record.preview.openFolderError", {
          error: errorText(error) || t("common.unknownError"),
        })
      );
    }
  };

  const closePreview = () => {
    void api.previewClose().catch(() => undefined);
  };

  /* ---- Render ------------------------------------------------------------ */

  const resolutionText = session ? formatResolution(session.width, session.height) : "";
  const sizeText = session ? formatFileSize(session.sizeBytes) : "";
  const durationText = session
    ? formatClipDuration(session.durationMs > 0 ? session.durationMs : durationSec * 1000)
    : "";
  const exportDisabled = exporting || !hasDuration || trimInvalid;
  const tickFractions = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="rcp-window" data-testid="record-preview-window" data-phase={phase}>
      <header className="rcp-header">
        <div className="rcp-title-group">
          <span className="rcp-brand" aria-hidden="true">
            <Film size={17} />
          </span>
          <div className="rcp-title-copy">
            <h1 className="rcp-title">{t("record.preview.title")}</h1>
            {session ? (
              <p className="rcp-file" title={session.path} data-testid="record-preview-filename">
                {session.name || t("record.preview.untitled")}
              </p>
            ) : null}
          </div>
        </div>

        {session ? (
          <div className="rcp-meta" data-testid="record-preview-meta">
            {resolutionText ? (
              <span className="rcp-meta-pill" data-testid="record-meta-resolution">
                <Monitor size={12} aria-hidden="true" />
                <span>{resolutionText}</span>
              </span>
            ) : null}
            {session.fps ? (
              <span className="rcp-meta-pill" data-testid="record-meta-fps">
                <span>{session.fps} fps</span>
              </span>
            ) : null}
            {durationText ? (
              <span className="rcp-meta-pill" data-testid="record-meta-duration">
                <Clock size={12} aria-hidden="true" />
                <span>{durationText}</span>
              </span>
            ) : null}
            {sizeText ? (
              <span className="rcp-meta-pill" data-testid="record-meta-size">
                <HardDrive size={12} aria-hidden="true" />
                <span>{sizeText}</span>
              </span>
            ) : null}
            {session.sourceLabel ? (
              <span
                className="rcp-meta-pill rcp-meta-source"
                data-testid="record-meta-source"
                title={session.sourceLabel}
              >
                <Clapperboard size={12} aria-hidden="true" />
                <span className="rcp-meta-source-text">{session.sourceLabel}</span>
              </span>
            ) : null}
            {session.editedFrom ? (
              <span className="rcp-meta-pill rcp-meta-edited" data-testid="record-meta-edited">
                {t("record.preview.badge.edited")}
              </span>
            ) : null}
          </div>
        ) : (
          <div className="rcp-meta-spacer" />
        )}

        {runtimeLabel ? (
          <span
            className="rcp-live-chip"
            data-tone={runtime.status === "error" ? "error" : "recording"}
            data-testid="record-preview-state"
            role="status"
          >
            <span className="rec-status-dot" data-tone={runtime.status === "error" ? "error" : "recording"} aria-hidden="true" />
            <span>{runtimeLabel}</span>
          </span>
        ) : null}

        <button
          type="button"
          className="rcp-close"
          data-testid="record-preview-close"
          aria-label={t("record.preview.close")}
          title={t("record.preview.close")}
          onClick={closePreview}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      {phase === "loading" && !session ? (
        <div className="rcp-state" data-testid="record-preview-loading" role="status" aria-live="polite">
          <LoaderCircle size={24} className="rec-spin" aria-hidden="true" />
          <p className="rcp-state-desc">{t("record.preview.loading")}</p>
        </div>
      ) : phase === "error" && !session ? (
        <div className="rcp-state" data-testid="record-preview-error" role="alert">
          <span className="rcp-state-icon" data-tone="error" aria-hidden="true">
            <TriangleAlert size={26} />
          </span>
          <h2 className="rcp-state-title">
            {t("record.preview.loadError", { error: loadError || t("common.unknownError") })}
          </h2>
          <button
            type="button"
            className="rcp-btn rcp-btn-secondary"
            data-testid="record-preview-retry"
            onClick={() => void loadLastSession(true)}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{t("common.retry")}</span>
          </button>
        </div>
      ) : !session ? (
        <div className="rcp-state" data-testid="record-preview-empty">
          <span className="rcp-state-icon" data-tone="idle" aria-hidden="true">
            <Film size={28} />
          </span>
          <h2 className="rcp-state-title">{t("record.preview.empty.title")}</h2>
          <p className="rcp-state-desc">{t("record.preview.empty.desc")}</p>
        </div>
      ) : (
        <main className="rcp-main" data-testid="record-preview-main">
          <section className="rcp-stage-col">
            <div
              className="rcp-stage"
              data-testid="record-stage"
              tabIndex={0}
              role="group"
              aria-label={t("record.preview.stageAria")}
              onKeyDown={onStageKeyDown}
            >
              <span className="rcp-stage-glow" aria-hidden="true" />
              <video
                key={session.path}
                ref={videoRef}
                className="rcp-video"
                data-testid="record-video"
                src={videoSrc || undefined}
                preload="metadata"
                playsInline
                aria-label={t("record.preview.video.aria")}
                onClick={() => void togglePlay()}
                onLoadedMetadata={onLoadedMetadata}
                onTimeUpdate={onTimeUpdate}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={onVideoEnded}
                onError={() => {
                  setVideoError(true);
                  setPlaying(false);
                }}
              />

              {!playing && !videoError && videoSrc ? (
                <button
                  type="button"
                  className="rcp-big-play"
                  data-testid="record-big-play"
                  aria-label={t("record.preview.bigPlay")}
                  onClick={() => void togglePlay()}
                >
                  <Play size={26} fill="currentColor" aria-hidden="true" />
                </button>
              ) : null}

              {videoError || !videoSrc ? (
                <div className="rcp-video-error" role="alert" data-testid="record-video-error">
                  <span className="rcp-video-error-icon" aria-hidden="true">
                    <TriangleAlert size={18} />
                  </span>
                  <p>{!videoSrc ? t("record.preview.video.noSource") : t("record.preview.video.error")}</p>
                </div>
              ) : null}

              <span className="rcp-stage-mark" aria-hidden="true">
                <span className="rcp-stage-mark-dot" />
                <span>Lexora Studio</span>
              </span>
            </div>

            <div
              className="rcp-transport"
              role="group"
              aria-label={t("record.preview.transportAria")}
            >
              <button
                type="button"
                className="rcp-transport-btn"
                data-testid="record-play"
                aria-label={playing ? t("record.preview.pause") : t("record.preview.play")}
                aria-pressed={playing}
                disabled={!!videoError || !videoSrc}
                onClick={() => void togglePlay()}
              >
                {playing ? (
                  <Pause size={16} fill="currentColor" aria-hidden="true" />
                ) : (
                  <Play size={16} fill="currentColor" aria-hidden="true" />
                )}
              </button>
              <span className="rcp-time" data-testid="record-video-time">
                {videoTimeLabel}
              </span>
              <input
                type="range"
                className="rcp-scrub"
                data-testid="record-scrub"
                aria-label={t("record.preview.scrub")}
                min={0}
                max={hasDuration ? round2(durationSec) : 1}
                step={0.01}
                value={hasDuration ? clamp(currentTime, 0, durationSec) : 0}
                onChange={(event) => seekTo(Number(event.target.value) || 0)}
                style={
                  {
                    "--rcp-progress": `${hasDuration ? clamp(currentTime / durationSec, 0, 1) * 100 : 0}%`,
                  } as CSSProperties
                }
              />
              <span className="rcp-transport-trim" aria-hidden="true">
                {selectionLabel}
              </span>
            </div>

            {session.error ? (
              <p className="rcp-error rcp-stage-note" role="alert">
                <TriangleAlert size={13} aria-hidden="true" />
                <span>{session.error}</span>
              </p>
            ) : null}

            {session.editedFrom ? (
              <p className="rcp-edited-note" data-testid="record-edited-note">
                <Scissors size={13} aria-hidden="true" />
                <span>{t("record.preview.editedNote")}</span>
              </p>
            ) : null}
          </section>

          <aside className="rcp-editor" aria-label={t("record.preview.editor.title")}>
            <header className="rcp-editor-head">
              <h2 className="rcp-editor-title">
                <Scissors size={16} aria-hidden="true" />
                <span>{t("record.preview.editor.title")}</span>
              </h2>
              <p className="rcp-editor-desc">{t("record.preview.editor.desc")}</p>
            </header>

            <section className="rcp-panel" data-testid="record-trim-panel">
              <div className="rcp-panel-head">
                <h3 className="rcp-panel-title">{t("record.preview.trim.title")}</h3>
                <span className="rcp-selection-pill" data-testid="record-trim-duration">
                  {t("record.preview.trim.selection", { duration: selectionLabel })}
                </span>
              </div>

              <div
                className="rcp-timeline"
                ref={trackRef}
                data-testid="record-timeline"
                role="group"
                aria-label={t("record.preview.trim.timelineAria")}
                onPointerMove={onTimelinePointerMove}
                onPointerUp={onTimelinePointerUp}
                onPointerCancel={onTimelinePointerUp}
                onClick={onTimelineClick}
              >
                <div className="rcp-timeline-rail" aria-hidden="true" />
                <div
                  className="rcp-timeline-selection"
                  data-testid="record-trim-selection"
                  aria-hidden="true"
                  style={{
                    left: `${pct(startSec)}%`,
                    width: `${Math.max(0, pct(endSec) - pct(startSec))}%`,
                  }}
                />
                <button
                  type="button"
                  role="slider"
                  className="rcp-handle rcp-handle-start"
                  data-handle="start"
                  data-testid="record-trim-handle-start"
                  aria-label={t("record.preview.trim.startHandle")}
                  aria-orientation="horizontal"
                  aria-valuemin={0}
                  aria-valuemax={round2(durationSec)}
                  aria-valuenow={round2(startSec)}
                  aria-valuetext={`${formatSecondsInput(startSec)} ${t("record.preview.trim.seconds")}`}
                  disabled={!hasDuration || exporting}
                  style={{ left: `${pct(startSec)}%` }}
                  onPointerDown={onHandlePointerDown("start")}
                  onKeyDown={(event) => onHandleKeyDown(event, "start")}
                >
                  <span className="rcp-handle-grip" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  role="slider"
                  className="rcp-handle rcp-handle-end"
                  data-handle="end"
                  data-testid="record-trim-handle-end"
                  aria-label={t("record.preview.trim.endHandle")}
                  aria-orientation="horizontal"
                  aria-valuemin={0}
                  aria-valuemax={round2(durationSec)}
                  aria-valuenow={round2(endSec)}
                  aria-valuetext={`${formatSecondsInput(endSec)} ${t("record.preview.trim.seconds")}`}
                  disabled={!hasDuration || exporting}
                  style={{ left: `${pct(endSec)}%` }}
                  onPointerDown={onHandlePointerDown("end")}
                  onKeyDown={(event) => onHandleKeyDown(event, "end")}
                >
                  <span className="rcp-handle-grip" aria-hidden="true" />
                </button>
              </div>

              <div className="rcp-ticks" aria-hidden="true">
                {tickFractions.map((fraction) => (
                  <span key={fraction}>{formatPlaybackTime(fraction * durationSec)}</span>
                ))}
              </div>

              <div className="rcp-trim-inputs">
                <label className="rcp-number-field">
                  <span className="rcp-number-label">
                    {t("record.preview.trim.startLabel")}
                  </span>
                  <span className="rcp-number-box">
                    <input
                      type="number"
                      className="rcp-number-input"
                      data-testid="record-trim-start"
                      aria-label={t("record.preview.trim.startAria")}
                      min={0}
                      max={round2(durationSec)}
                      step={0.1}
                      inputMode="decimal"
                      value={startInput}
                      disabled={exporting || !hasDuration}
                      onChange={(event) => onStartInputChange(event.target.value)}
                      onBlur={normalizeTrimInputs}
                    />
                    <span className="rcp-number-unit">{t("record.preview.trim.seconds")}</span>
                  </span>
                </label>
                <span className="rcp-trim-arrow" aria-hidden="true">
                  →
                </span>
                <label className="rcp-number-field">
                  <span className="rcp-number-label">{t("record.preview.trim.endLabel")}</span>
                  <span className="rcp-number-box">
                    <input
                      type="number"
                      className="rcp-number-input"
                      data-testid="record-trim-end"
                      aria-label={t("record.preview.trim.endAria")}
                      min={0}
                      max={round2(durationSec)}
                      step={0.1}
                      inputMode="decimal"
                      value={endInput}
                      disabled={exporting || !hasDuration}
                      onChange={(event) => onEndInputChange(event.target.value)}
                      onBlur={normalizeTrimInputs}
                    />
                    <span className="rcp-number-unit">{t("record.preview.trim.seconds")}</span>
                  </span>
                </label>
              </div>

              {trimError ? (
                <p className="rcp-error" role="alert" data-testid="record-trim-error">
                  <TriangleAlert size={13} aria-hidden="true" />
                  <span>{trimError}</span>
                </p>
              ) : null}
              <p className="rcp-hint">{t("record.preview.trim.hint")}</p>
            </section>

            <section className="rcp-panel" data-testid="record-export-panel">
              <div className="rcp-mute-row">
                <div className="rcp-mute-copy">
                  <span className="rcp-mute-label" id="record-mute-label">
                    {t("record.preview.mute.label")}
                  </span>
                  <p className="rcp-mute-hint">{t("record.preview.mute.hint")}</p>
                </div>
                <Switch
                  id="record-mute"
                  data-testid="record-mute"
                  size="sm"
                  checked={mute}
                  disabled={exporting}
                  aria-label={t("record.preview.mute.label")}
                  onCheckedChange={(checked) => setMute(checked === true)}
                />
              </div>

              <p className="rcp-export-note">
                <VolumeX size={13} aria-hidden="true" />
                <span>{t("record.preview.export.note")}</span>
              </p>

              <div className="rcp-export-summary">
                <span className="rcp-export-summary-label">
                  {t("record.preview.export.summaryLabel")}
                </span>
                <strong className="rcp-export-summary-value" data-testid="record-export-summary">
                  {selectionLabel} ·{" "}
                  {mute
                    ? t("record.preview.export.audioMuted")
                    : t("record.preview.export.audioKept")}
                </strong>
              </div>

              {exportError ? (
                <p className="rcp-error" role="alert" data-testid="record-export-error">
                  <TriangleAlert size={13} aria-hidden="true" />
                  <span>{exportError}</span>
                </p>
              ) : null}

              {exportResult ? (
                <motion.div
                  className="rcp-result"
                  role="status"
                  data-testid="record-export-result"
                  initial={reduceMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                  <span className="rcp-result-icon" aria-hidden="true">
                    <CheckCircle2 size={16} />
                  </span>
                  <span className="rcp-result-copy">
                    <strong className="rcp-result-title">
                      {t("record.preview.export.successTitle", { name: exportResult.name })}
                    </strong>
                    <span className="rcp-result-path" title={exportResult.path}>
                      {exportResult.path}
                    </span>
                    <span className="rcp-result-hint">
                      {t("record.preview.export.successHint")}
                    </span>
                  </span>
                </motion.div>
              ) : null}

              <div className="rcp-actions">
                <button
                  type="button"
                  className="rcp-btn rcp-btn-primary"
                  data-testid="record-export"
                  disabled={exportDisabled}
                  aria-busy={exporting || undefined}
                  onClick={() => void exportClip()}
                >
                  {exporting ? (
                    <LoaderCircle size={15} className="rec-spin" aria-hidden="true" />
                  ) : (
                    <Scissors size={15} aria-hidden="true" />
                  )}
                  <span>
                    {exporting
                      ? t("record.preview.export.buttonBusy")
                      : t("record.preview.export.button")}
                  </span>
                </button>
                <button
                  type="button"
                  className="rcp-btn rcp-btn-secondary"
                  data-testid="record-open-folder"
                  disabled={exporting}
                  onClick={() => void openFolder()}
                >
                  <FolderOpen size={15} aria-hidden="true" />
                  <span>{t("record.preview.openFolder")}</span>
                </button>
              </div>
            </section>

            {actionError ? (
              <p className="rcp-error" role="alert" data-testid="record-action-error">
                <TriangleAlert size={13} aria-hidden="true" />
                <span>{actionError}</span>
              </p>
            ) : null}
          </aside>
        </main>
      )}
    </div>
  );
}

export default RecordPreviewWindow;
