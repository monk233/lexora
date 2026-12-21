/* Recording preview (window label `record-preview`, entry record-preview.html).
 *
 * A frameless, theme-following playback surface. The header is the drag handle
 * and carries the window controls; below it the recorded video dominates the
 * layout, followed by one quiet transport row and a single metadata line with
 * "show in folder". Editing (trim, mute, export) is intentionally not part of
 * this window.
 *
 * `record_last_session` hydrates the latest recording and `record-session-ready`
 * replaces it whenever a new recording finishes. The backend emits that event
 * for the newest session, so the preview always shows the file it points at.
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
} from "react";
import {
  Clapperboard,
  FolderOpen,
  LoaderCircle,
  Minus,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";

import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { createRecordApi, type RecordApi } from "@/lib/record/api";
import {
  clamp,
  errorText,
  formatFileSize,
  formatPlaybackTime,
  formatResolution,
} from "@/lib/record/format";
import { guessRecordLocale } from "@/lib/record/locale";
import {
  IDLE_RECORD_RUNTIME,
  type RecordRuntimeState,
  type RecordSession,
} from "@/lib/record/types";
import { recordWindowControls, runRecordWindowAction } from "@/lib/record/window";
import { convertFileSrc } from "@/lib/tauri";
import { cn } from "@/lib/utils";

const previewRecordApi = createRecordApi("record-preview");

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

function RecordPreviewBody({ api }: { api: RecordApi }) {
  const { t } = useI18n();

  const [session, setSession] = useState<RecordSession | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [runtime, setRuntime] = useState<RecordRuntimeState>(IDLE_RECORD_RUNTIME);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [videoError, setVideoError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [metadataDuration, setMetadataDuration] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sessionEventSeqRef = useRef(0);

  useEffect(() => {
    document.title = t("record.preview.windowTitle");
  }, [t]);

  const durationSec = session
    ? session.durationMs > 0
      ? session.durationMs / 1000
      : metadataDuration
    : 0;
  const hasDuration = Number.isFinite(durationSec) && durationSec > 0;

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
  const runtimeTone =
    runtime.status === "error" ? "error" : runtime.status === "recording" ? "recording" : "processing";
  const processing = runtime.status === "processing";
  const processingError = runtime.status === "error" && !!runtime.error;
  const processingProgress = clamp(runtime.progress ?? 8, 0, 100);

  /* ---- Session plumbing -------------------------------------------------- */

  const applySession = useCallback((next: RecordSession | null) => {
    setSession(next);
    setPhase("ready");
    setLoadError("");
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
      applySession(next);
    });
    return () => {
      offState();
      offSession();
    };
  }, [api, applySession, loadLastSession]);

  useEffect(() => {
    if (!confirmingDelete) return;
    const timer = window.setTimeout(() => setConfirmingDelete(false), 3500);
    return () => window.clearTimeout(timer);
  }, [confirmingDelete]);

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
    /* A finished preview restarts from the beginning. */
    if (video.ended || (hasDuration && video.currentTime >= durationSec - 0.05)) {
      try {
        video.currentTime = 0;
      } catch {
        /* ignore */
      }
      setCurrentTime(0);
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
    setCurrentTime(Number(video.currentTime) || 0);
  };

  const onVideoEnded = () => {
    setPlaying(false);
    const video = videoRef.current;
    const finalTime = video ? Number(video.currentTime) || 0 : 0;
    setCurrentTime(finalTime > 0 ? finalTime : hasDuration ? durationSec : 0);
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

  /* ---- Window chrome ----------------------------------------------------- */

  const onHeaderMouseDown = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.detail > 1) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, [data-no-drag]")) return;
    const controls = recordWindowControls();
    if (!controls?.startDragging) return;
    event.preventDefault();
    runRecordWindowAction(() => controls.startDragging?.());
  };

  const onHeaderDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, [data-no-drag]")) return;
    const controls = recordWindowControls();
    runRecordWindowAction(() => controls?.toggleMaximize?.());
  };

  const minimizeWindow = () => {
    const controls = recordWindowControls();
    runRecordWindowAction(() => controls?.minimize?.());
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

  const deleteRecording = async () => {
    if (!session || deleting) return;
    if (!confirmingDelete) {
      setActionError(null);
      setConfirmingDelete(true);
      return;
    }
    setDeleting(true);
    setActionError(null);
    const previous = session;
    // Unmount the <video> first so Windows releases its file handle before the
    // backend removes the recording.
    setSession(null);
    setPhase("ready");
    setPlaying(false);
    setCurrentTime(0);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
    try {
      const res = await api.deleteSession();
      if (!res || res.ok === false) {
        setSession(previous);
        setPhase("ready");
        setActionError(
          t("record.preview.deleteError", {
            error: detailOf(res?.error, res?.hint, t("common.unknownError")),
          })
        );
        return;
      }
      sessionEventSeqRef.current += 1;
      setConfirmingDelete(false);
      // Deleting the clip closes the preview window immediately.
      await api.previewClose().catch(() => undefined);
    } catch (error) {
      setSession(previous);
      setPhase("ready");
      setActionError(
        t("record.preview.deleteError", {
          error: errorText(error) || t("common.unknownError"),
        })
      );
    } finally {
      setDeleting(false);
    }
  };

  const closePreview = () => {
    void api.previewClose().catch(() => undefined);
  };

  /* ---- Render ------------------------------------------------------------ */

  const resolutionText = session ? formatResolution(session.width, session.height) : "";
  const sizeText = session ? formatFileSize(session.sizeBytes) : "";
  const durationText = session
    ? formatPlaybackTime(session.durationMs > 0 ? session.durationMs / 1000 : durationSec)
    : "";
  const metaParts: Array<{ id: string; text: string }> = [];
  if (session) {
    if (resolutionText) metaParts.push({ id: "record-meta-resolution", text: resolutionText });
    if (session.fps) metaParts.push({ id: "record-meta-fps", text: `${session.fps} fps` });
    if (durationText) metaParts.push({ id: "record-meta-duration", text: durationText });
    if (sizeText) metaParts.push({ id: "record-meta-size", text: sizeText });
    if (session.sourceLabel) metaParts.push({ id: "record-meta-source", text: session.sourceLabel });
  }

  return (
    <div className="rcp-window" data-testid="record-preview-window" data-phase={phase}>
      <header
        className="rcp-header"
        onMouseDown={onHeaderMouseDown}
        onDoubleClick={onHeaderDoubleClick}
      >
        <div className="rcp-heading">
          <h1 className="rcp-title">{t("record.preview.title")}</h1>
          {session && !processing && !processingError ? (
            <span className="rcp-file" title={session.path} data-testid="record-preview-filename">
              {session.name || t("record.preview.untitled")}
            </span>
          ) : null}
        </div>

        <div className="rcp-header-end">
          {runtimeLabel ? (
            <span
              className="rcp-live-chip"
              data-tone={runtimeTone}
              data-testid="record-preview-state"
              role="status"
            >
              <span className="rec-status-dot" data-tone={runtimeTone} aria-hidden="true" />
              <span>{runtimeLabel}</span>
            </span>
          ) : null}

          <div
            className="rcp-window-controls"
            data-no-drag
            role="group"
            aria-label={t("record.preview.windowControls")}
          >
            <button
              type="button"
              className="rcp-win-btn"
              data-testid="record-preview-minimize"
              aria-label={t("record.preview.minimize")}
              title={t("record.preview.minimize")}
              onClick={minimizeWindow}
            >
              <Minus size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="rcp-win-btn rcp-close"
              data-testid="record-preview-close"
              aria-label={t("record.preview.close")}
              title={t("record.preview.close")}
              onClick={closePreview}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {processing ? (
        <main
          className="rcp-processing"
          data-testid="record-preview-processing"
          role="status"
          aria-live="polite"
        >
          <span className="rcp-processing-spinner" aria-hidden="true">
            <LoaderCircle size={30} className="rec-spin" />
          </span>
          <h2 className="rcp-processing-title">{t("record.preview.processing.title")}</h2>
          <p className="rcp-processing-desc">{t("record.preview.processing.desc")}</p>
          <div
            className="rcp-progress"
            role="progressbar"
            aria-label={t("record.preview.progress")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(processingProgress)}
          >
            <span
              className="rcp-progress-fill"
              style={{ width: `${processingProgress}%` }}
            />
          </div>
          <span className="rcp-progress-label" data-testid="record-preview-progress">
            {Math.round(processingProgress)}%
          </span>
        </main>
      ) : processingError ? (
        <div className="rcp-state" data-testid="record-preview-processing-error" role="alert">
          <span className="rcp-state-icon" data-tone="error" aria-hidden="true">
            <TriangleAlert size={24} />
          </span>
          <h2 className="rcp-state-title">{t("record.preview.processing.failed")}</h2>
          <p className="rcp-state-desc">
            {detailOf(runtime.error, runtime.hint, t("common.unknownError"))}
          </p>
        </div>
      ) : phase === "loading" && !session ? (
        <div className="rcp-state" data-testid="record-preview-loading" role="status" aria-live="polite">
          <LoaderCircle size={22} className="rec-spin" aria-hidden="true" />
          <p className="rcp-state-desc">{t("record.preview.loading")}</p>
        </div>
      ) : phase === "error" && !session ? (
        <div className="rcp-state" data-testid="record-preview-error" role="alert">
          <span className="rcp-state-icon" data-tone="error" aria-hidden="true">
            <TriangleAlert size={24} />
          </span>
          <h2 className="rcp-state-title">
            {t("record.preview.loadError", { error: loadError || t("common.unknownError") })}
          </h2>
          <button
            type="button"
            className="rcp-btn"
            data-testid="record-preview-retry"
            onClick={() => void loadLastSession(true)}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{t("common.retry")}</span>
          </button>
        </div>
      ) : !session ? (
        <div className="rcp-state" data-testid="record-preview-empty">
          <span className="rcp-state-icon" aria-hidden="true">
            <Clapperboard size={26} />
          </span>
          <h2 className="rcp-state-title">{t("record.preview.empty.title")}</h2>
          <p className="rcp-state-desc">{t("record.preview.empty.desc")}</p>
        </div>
      ) : (
        <main className="rcp-main" data-testid="record-preview-main">
          <div className="rcp-stage-col">
            <div
              className="rcp-stage"
              data-testid="record-stage"
              tabIndex={0}
              role="group"
              aria-label={t("record.preview.stageAria")}
              onKeyDown={onStageKeyDown}
            >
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
                  <Play size={22} fill="currentColor" aria-hidden="true" />
                </button>
              ) : null}

              {videoError || !videoSrc ? (
                <div className="rcp-video-error" role="alert" data-testid="record-video-error">
                  <TriangleAlert size={18} aria-hidden="true" />
                  <p>
                    {!videoSrc
                      ? t("record.preview.video.noSource")
                      : t("record.preview.video.error")}
                  </p>
                </div>
              ) : null}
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
                  <Pause size={15} fill="currentColor" aria-hidden="true" />
                ) : (
                  <Play size={15} fill="currentColor" aria-hidden="true" />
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
                max={hasDuration ? Math.round(durationSec * 100) / 100 : 1}
                step={0.01}
                value={hasDuration ? clamp(currentTime, 0, durationSec) : 0}
                onChange={(event) => seekTo(Number(event.target.value) || 0)}
                style={
                  {
                    "--rcp-progress": `${hasDuration ? clamp(currentTime / durationSec, 0, 1) * 100 : 0}%`,
                  } as CSSProperties
                }
              />
            </div>

            <div className="rcp-info-row">
              <div className="rcp-meta" data-testid="record-preview-meta">
                {metaParts.map((part, index) => (
                  <span key={part.id} className="rcp-meta-item" data-testid={part.id}>
                    {index > 0 ? (
                      <span className="rcp-meta-sep" aria-hidden="true">
                        ·
                      </span>
                    ) : null}
                    <span className="rcp-meta-text" title={part.text}>
                      {part.text}
                    </span>
                  </span>
                ))}
              </div>
              <div className="rcp-actions">
              <button
                type="button"
                className={cn("rcp-delete", confirmingDelete && "is-confirming")}
                data-testid="record-delete"
                disabled={deleting}
                onClick={() => void deleteRecording()}
              >
                {deleting ? (
                  <LoaderCircle size={14} className="rec-spin" aria-hidden="true" />
                ) : (
                  <Trash2 size={14} aria-hidden="true" />
                )}
                <span>
                  {deleting
                    ? t("record.preview.deleting")
                    : confirmingDelete
                      ? t("record.preview.confirmDelete")
                      : t("record.preview.delete")}
                </span>
              </button>
              <button
                type="button"
                className="rcp-open-folder"
                data-testid="record-open-folder"
                onClick={() => void openFolder()}
              >
                <FolderOpen size={14} aria-hidden="true" />
                <span>{t("record.preview.openFolder")}</span>
              </button>
              </div>
            </div>

            {actionError ? (
              <p className="rcp-error" role="alert" data-testid="record-action-error">
                <TriangleAlert size={13} aria-hidden="true" />
                <span>{actionError}</span>
              </p>
            ) : null}
          </div>
        </main>
      )}
    </div>
  );
}

export default RecordPreviewWindow;
