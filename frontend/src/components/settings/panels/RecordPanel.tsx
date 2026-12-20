/* Screen-recording settings panel (schema 24 `record`).
 *
 * Lives in the application nav group and stays mounted (hidden) like every
 * other settings panel. One hero card starts/stops a recording; the following
 * PanelCards configure source, quality, audio, pointer focus, saving/encoding
 * and the global recorder shortcut. Every option autosaves through
 * `form.save({ record: {...} })`; the start button flushes the save queue
 * before calling `record_start` so the backend never reads a half-applied
 * patch. Runtime state arrives from `record-state` (settings label) and is
 * mirrored optimistically while a command is in flight.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  AppWindow,
  Check,
  Circle,
  Clapperboard,
  Crosshair,
  ExternalLink,
  FolderOpen,
  Gauge,
  Globe2,
  HardDrive,
  Keyboard,
  LoaderCircle,
  Mic,
  Monitor,
  MonitorPlay,
  MousePointer2,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  TriangleAlert,
  Video,
  Volume2,
  VolumeX,
  type LucideIcon,
} from "lucide-react";
import { Switch } from "@rare-ui/core";

import { HotkeyRecorder } from "@/components/settings/HotkeyRecorder";
import {
  Field,
  InfoBadge,
  PanelCard,
  SegmentedControl,
  SelectControl,
  StatusDot,
  type SegmentOption,
  type Tone,
} from "@/components/settings/ui";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { createRecordApi, type RecordApi } from "@/lib/record/api";
import { errorText, formatHms, parseRegionSize } from "@/lib/record/format";
import {
  IDLE_RECORD_RUNTIME,
  resolveRecordSettings,
  type RecordAudioMode,
  type RecordFocusStrength,
  type RecordFps,
  type RecordMonitor,
  type RecordQuality,
  type RecordResolution,
  type RecordRuntimeState,
  type RecordSettings,
  type RecordSourceKind,
  type RecordSourcesResult,
  type RecordStatusResult,
  type RecordWindowSource,
  type RegionSelectionInfo,
} from "@/lib/record/types";
import { formatShortcut, RECORD_FALLBACK } from "@/lib/settings/hotkeys";
import { cn } from "@/lib/utils";

const settingsRecordApi = createRecordApi("settings");

/** Compose `error` + optional `hint` into one inline line. */
function messageOf(error: string | undefined, hint: string | undefined, fallback: string): string {
  const main = String(error ?? "").trim() || fallback;
  const extra = String(hint ?? "").trim();
  return extra ? `${main} · ${extra}` : main;
}

function CardTitle({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <span className="rec-card-heading">
      <span className="rec-card-icon" aria-hidden="true">
        <Icon size={15} />
      </span>
      <span>{children}</span>
    </span>
  );
}

function InlineError({ testId, children }: { testId?: string; children: ReactNode }) {
  return (
    <p className="rec-inline-error" role="alert" data-testid={testId}>
      <TriangleAlert size={14} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

function Spinner({ size = 15 }: { size?: number }) {
  return <LoaderCircle size={size} className="rec-spin" aria-hidden="true" />;
}

export interface RecordPanelProps {
  hidden?: boolean;
  /** Injectable bridge for tests; defaults to the settings-window bridge. */
  api?: RecordApi;
}

export function RecordPanel({ hidden, api = settingsRecordApi }: RecordPanelProps) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const reduceMotion = useReducedMotion() === true;

  const [statusInfo, setStatusInfo] = useState<RecordStatusResult | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [sources, setSources] = useState<RecordSourcesResult | null>(null);
  const [sourcesLoading, setSourcesLoading] = useState(true);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [runtime, setRuntime] = useState<RecordRuntimeState>(IDLE_RECORD_RUNTIME);
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [regionOverride, setRegionOverride] = useState<RegionSelectionInfo | null>(null);
  const [regionBusy, setRegionBusy] = useState(false);
  const [regionSelecting, setRegionSelecting] = useState(false);
  const [regionError, setRegionError] = useState<string | null>(null);
  const [windowQuery, setWindowQuery] = useState("");
  const [ffmpegDraft, setFfmpegDraft] = useState<string | null>(null);
  const ffmpegDraftRef = useRef<string | null>(null);
  const ffmpegFocusedRef = useRef(false);
  const [choosingDir, setChoosingDir] = useState(false);
  const [outputError, setOutputError] = useState<string | null>(null);
  const regionHintTimerRef = useRef<number | null>(null);

  const record = resolveRecordSettings(form.settings?.record);
  const kind: RecordSourceKind = record.sourceKind;
  const resolution: RecordResolution = record.resolution;
  const fps: RecordFps = record.fps;
  const quality: RecordQuality = record.quality;
  const audioMode: RecordAudioMode = record.audioMode;
  const focusStrength: RecordFocusStrength = record.focusStrength;

  const recordingActive = runtime.status === "recording" || runtime.status === "countdown";
  const active = recordingActive || runtime.status === "processing";

  const refreshStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const res = await api.status();
      if (res && res.ok) {
        setStatusInfo(res);
        if (res.state) setRuntime(res.state);
      } else {
        setStatusInfo(null);
        setStatusError(res?.error || "");
      }
    } catch (error) {
      setStatusInfo(null);
      setStatusError(errorText(error));
    } finally {
      setStatusLoading(false);
    }
  }, [api]);

  const refreshSources = useCallback(async () => {
    setSourcesLoading(true);
    setSourcesError(null);
    try {
      const res = await api.sources();
      if (res && res.ok) {
        setSources(res);
      } else {
        setSources(null);
        setSourcesError(res?.error || "");
      }
    } catch (error) {
      setSources(null);
      setSourcesError(errorText(error));
    } finally {
      setSourcesLoading(false);
    }
  }, [api]);

  const refreshRuntime = useCallback(async () => {
    try {
      const res = await api.state();
      if (res && res.ok && res.state) setRuntime(res.state);
    } catch {
      /* keep the optimistic/idle state; live events still update the hero */
    }
  }, [api]);

  useEffect(() => {
    void refreshStatus();
    void refreshSources();
    void refreshRuntime();
    return () => {
      if (regionHintTimerRef.current !== null) {
        window.clearTimeout(regionHintTimerRef.current);
        regionHintTimerRef.current = null;
      }
    };
  }, [refreshRuntime, refreshSources, refreshStatus]);

  useEffect(() => {
    const offState = api.onState((next) => setRuntime(next));
    const offRegion = api.onRegionSelected((info) => {
      setRegionOverride(info);
      setRegionSelecting(false);
      setRegionError(null);
      setStartError(null);
      if (regionHintTimerRef.current !== null) {
        window.clearTimeout(regionHintTimerRef.current);
        regionHintTimerRef.current = null;
      }
      /* The backend persists the selection; pull the fresh settings so the
       * recorder shortcut and other panels see the same sourceId/label. */
      void form.refresh().catch(() => undefined);
    });
    return () => {
      offState();
      offRegion();
    };
  }, [api, form.refresh]);

  /* A local `record-region-selected` override only belongs to the region tab;
   * leaving the tab discards it (the backend keeps the saved rectangle). */
  useEffect(() => {
    if (kind !== "region") setRegionOverride(null);
  }, [kind]);

  useEffect(() => {
    if (active) setRegionSelecting(false);
  }, [active]);

  if (!form.settings) return null;

  const monitors = sources?.monitors ?? [];
  const allWindows = sources?.windows ?? [];
  const microphones = sources?.microphones ?? [];
  const primaryMonitor = monitors.find((item) => item.primary) ?? monitors[0];
  const selectedMonitorId = record.sourceId || primaryMonitor?.id || "";
  const query = windowQuery.trim().toLowerCase();
  const filteredWindows = query
    ? allWindows.filter((item) =>
        `${item.title} ${item.app}`.toLowerCase().includes(query)
      )
    : allWindows;
  const hasBrowserWindow = allWindows.some((item) => item.kind === "browser");

  const activeRegionOverride = kind === "region" ? regionOverride : null;
  const regionSourceId = activeRegionOverride?.sourceId || record.sourceId || "";
  const regionSourceLabel = activeRegionOverride?.sourceLabel || record.sourceLabel || "";
  const regionRect =
    activeRegionOverride &&
    activeRegionOverride.width !== undefined &&
    activeRegionOverride.height !== undefined
      ? { width: activeRegionOverride.width, height: activeRegionOverride.height }
      : parseRegionSize(regionSourceLabel);
  const regionSizeText = regionRect
    ? `${Math.round(regionRect.width)} × ${Math.round(regionRect.height)}`
    : "";
  const regionSelected = kind === "region" && !!(regionSourceId || regionSourceLabel || regionRect);
  const regionDisplay = regionSourceLabel || regionSizeText || regionSourceId;

  const outputDirValue = record.outputDir || statusInfo?.outputDir || sources?.outputDir || "";
  const outputDirDisplay = outputDirValue || t("settings.record.output.default");
  const ffmpegValue = ffmpegDraft ?? record.ffmpegPath ?? "";

  const ffmpegTone: Tone = statusLoading
    ? "muted"
    : !statusInfo
      ? "error"
      : statusInfo.ffmpegAvailable
        ? "ok"
        : "warn";
  const ffmpegState = statusLoading
    ? "checking"
    : !statusInfo
      ? "error"
      : statusInfo.ffmpegAvailable
        ? "available"
        : "missing";
  const ffmpegBadgeText = statusLoading
    ? t("settings.record.status.checking")
    : !statusInfo
      ? t("settings.record.status.error")
      : statusInfo.ffmpegAvailable
        ? t("settings.record.status.ready")
        : t("settings.record.status.missing");
  const ffmpegDetail = (() => {
    if (statusLoading) return t("settings.record.status.checking");
    if (!statusInfo) {
      return `${t("settings.record.status.error")}${statusError ? ` · ${statusError}` : ""}`;
    }
    if (!statusInfo.ffmpegAvailable) return t("settings.record.status.missing");
    const version = statusInfo.ffmpegVersion
      ? t("settings.record.ffmpeg.version", { version: statusInfo.ffmpegVersion })
      : "";
    return [t("settings.record.status.ready"), version].filter(Boolean).join(" · ");
  })();
  const ffmpegDetectedPath = statusInfo?.ffmpegAvailable ? statusInfo.ffmpegPath || "" : "";

  const countdownSeconds = Math.max(0, Math.min(5, Math.round(Number(record.countdownSecs) || 0)));

  const heroState = (() => {
    if (runtime.status === "recording") {
      return {
        tone: "recording",
        text: `${t("settings.record.state.recording")} · ${formatHms(runtime.elapsedMs)}`,
      };
    }
    if (runtime.status === "countdown") {
      return {
        tone: "countdown",
        text: t("settings.record.state.countdownSeconds", {
          seconds: Math.max(1, Math.ceil((runtime.remainingMs ?? 0) / 1000)),
        }),
      };
    }
    if (runtime.status === "processing") {
      return { tone: "processing", text: t("settings.record.processing") };
    }
    if (runtime.status === "finished") {
      return { tone: "ok", text: t("settings.record.state.finished") };
    }
    if (runtime.status === "error") {
      return {
        tone: "error",
        text: messageOf(runtime.error, runtime.hint, t("settings.record.state.error")),
      };
    }
    return { tone: "idle", text: t("settings.record.state.idle") };
  })();

  const primaryLabel = busy
    ? recordingActive
      ? t("settings.record.stopping")
      : t("settings.record.starting")
    : runtime.status === "processing"
      ? t("settings.record.processing")
      : recordingActive
        ? t("settings.record.stop")
        : t("settings.record.start");

  const saveRecord = (patch: Partial<RecordSettings>) => {
    form.save({ record: patch });
  };

  const changeSourceKind = (next: RecordSourceKind) => {
    if (active || next === kind) return;
    setStartError(null);
    setRegionError(null);
    setRegionSelecting(false);
    if (next === "monitor") {
      /* Empty sourceId means "primary / first monitor", resolved at start. */
      saveRecord({ sourceKind: "monitor", sourceId: "", sourceLabel: "" });
      return;
    }
    saveRecord({ sourceKind: next, sourceId: "", sourceLabel: "" });
  };

  const selectMonitor = (monitor: RecordMonitor) => {
    if (active) return;
    setStartError(null);
    saveRecord({ sourceKind: "monitor", sourceId: monitor.id, sourceLabel: monitor.name });
  };

  const selectWindow = (source: RecordWindowSource) => {
    if (active) return;
    setStartError(null);
    saveRecord({
      sourceKind: "window",
      sourceId: source.id,
      sourceLabel: source.title || source.app || source.id,
    });
  };

  const pickRegion = async () => {
    if (regionBusy || active) return;
    setRegionBusy(true);
    setRegionError(null);
    try {
      const res = await api.beginRegionSelect();
      if (!res || res.ok === false) {
        setRegionError(
          t("settings.record.source.region.error", {
            error: messageOf(res?.error, res?.hint, t("common.unknownError")),
          })
        );
        return;
      }
      setRegionSelecting(true);
      if (regionHintTimerRef.current !== null) window.clearTimeout(regionHintTimerRef.current);
      regionHintTimerRef.current = window.setTimeout(() => {
        regionHintTimerRef.current = null;
        setRegionSelecting(false);
      }, 30000);
    } catch (error) {
      setRegionError(
        t("settings.record.source.region.error", {
          error: errorText(error) || t("common.unknownError"),
        })
      );
    } finally {
      setRegionBusy(false);
    }
  };

  const resolveStartTarget = ():
    | { ok: true; sourceKind: RecordSourceKind; sourceId: string; sourceLabel: string }
    | { ok: false; error: string } => {
    if (kind === "window") {
      if (!record.sourceId) return { ok: false, error: t("settings.record.error.pickWindow") };
      const found = allWindows.find((item) => item.id === record.sourceId);
      return {
        ok: true,
        sourceKind: "window",
        sourceId: record.sourceId,
        sourceLabel: record.sourceLabel || found?.title || found?.app || record.sourceId,
      };
    }
    if (kind === "region") {
      if (!regionSourceId) return { ok: false, error: t("settings.record.error.pickRegion") };
      return {
        ok: true,
        sourceKind: "region",
        sourceId: regionSourceId,
        sourceLabel: regionSourceLabel || regionSizeText || regionSourceId,
      };
    }
    const chosen =
      monitors.find((item) => item.id === record.sourceId) ?? primaryMonitor;
    const id = chosen?.id || "";
    if (!id) return { ok: false, error: t("settings.record.error.noMonitor") };
    return {
      ok: true,
      sourceKind: "monitor",
      sourceId: id,
      sourceLabel: record.sourceId ? record.sourceLabel || chosen?.name || id : chosen?.name || id,
    };
  };

  const stopRecording = async () => {
    setBusy(true);
    setStartError(null);
    try {
      const res = await api.stop();
      if (!res || res.ok === false) {
        setStartError(
          t("settings.record.error.stop", {
            error: messageOf(res?.error, res?.hint, t("common.unknownError")),
          })
        );
        return;
      }
      /* Only fill the gap when no live event already moved the state on. */
      setRuntime((previous) =>
        previous.status === "recording" || previous.status === "countdown"
          ? {
              ...previous,
              status: res.session ? "processing" : "idle",
              remainingMs: undefined,
              error: undefined,
              hint: undefined,
            }
          : previous
      );
    } catch (error) {
      setStartError(
        t("settings.record.error.stop", {
          error: errorText(error) || t("common.unknownError"),
        })
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePrimary = async () => {
    if (busy) return;
    if (recordingActive) {
      await stopRecording();
      return;
    }
    if (runtime.status === "processing") return;
    const target = resolveStartTarget();
    if (!target.ok) {
      setStartError(target.error);
      return;
    }
    setBusy(true);
    setStartError(null);
    try {
      /* A selector/switch save is optimistic but asynchronous: wait for the
       * queue so record_start reads exactly what the UI shows. */
      const flushed = await form.flushQueue();
      if (!flushed || !flushed.ok) {
        setStartError(t("settings.record.error.savePending"));
        return;
      }
      const res = await api.start({
        sourceKind: target.sourceKind,
        sourceId: target.sourceId,
        sourceLabel: target.sourceLabel,
      });
      if (!res || res.ok === false) {
        setStartError(
          t("settings.record.error.start", {
            error: messageOf(res?.error, res?.hint, t("common.unknownError")),
          })
        );
        return;
      }
      const countdown = countdownSeconds;
      setRuntime((previous) => {
        if (
          previous.status === "recording" ||
          previous.status === "countdown" ||
          previous.status === "processing"
        ) {
          return previous;
        }
        return {
          status: countdown > 0 ? "countdown" : "recording",
          elapsedMs: 0,
          remainingMs: countdown > 0 ? countdown * 1000 : undefined,
          sessionId: res.sessionId,
          sourceKind: target.sourceKind,
          sourceId: target.sourceId,
          sourceLabel: target.sourceLabel,
        };
      });
      setRegionSelecting(false);
      form.notify(
        "success",
        countdown > 0
          ? t("settings.record.toast.countdownStarted", { seconds: countdown })
          : t("settings.record.toast.started")
      );
    } catch (error) {
      setStartError(
        t("settings.record.error.start", {
          error: errorText(error) || t("common.unknownError"),
        })
      );
    } finally {
      setBusy(false);
    }
  };

  const chooseDir = async () => {
    if (choosingDir || active) return;
    setChoosingDir(true);
    setOutputError(null);
    try {
      const res = await api.chooseDir(outputDirValue);
      if (!res || res.ok === false) {
        setOutputError(
          t("settings.record.output.chooseError", {
            error: messageOf(res?.error, res?.hint, t("common.unknownError")),
          })
        );
        return;
      }
      if (res.canceled) return;
      const picked = res.path || "";
      if (!picked) return;
      saveRecord({ outputDir: picked });
      form.notify("success", t("settings.record.toast.dirChosen"));
    } catch (error) {
      setOutputError(
        t("settings.record.output.chooseError", {
          error: errorText(error) || t("common.unknownError"),
        })
      );
    } finally {
      setChoosingDir(false);
    }
  };

  const openOutputFolder = async () => {
    setOutputError(null);
    try {
      const res = await api.openFolder(outputDirValue);
      if (!res || res.ok === false) {
        setOutputError(
          t("settings.record.output.openError", {
            error: messageOf(res?.error, res?.hint, t("common.unknownError")),
          })
        );
      }
    } catch (error) {
      setOutputError(
        t("settings.record.output.openError", {
          error: errorText(error) || t("common.unknownError"),
        })
      );
    }
  };

  const onFfmpegChange = (value: string) => {
    ffmpegDraftRef.current = value;
    setFfmpegDraft(value);
  };

  const commitFfmpeg = async (forceCheck = false) => {
    const draft = ffmpegDraftRef.current;
    ffmpegDraftRef.current = null;
    setFfmpegDraft(null);
    if (draft === null) {
      if (forceCheck) await refreshStatus();
      return;
    }
    const next = draft.trim();
    const current = (record.ffmpegPath || "").trim();
    if (next === current) {
      if (forceCheck) await refreshStatus();
      return;
    }
    saveRecord({ ffmpegPath: next });
    const flushed = await form.flushQueue();
    if (!flushed || !flushed.ok) return;
    await refreshStatus();
  };

  const sourceOptions: Array<SegmentOption<RecordSourceKind>> = [
    {
      value: "monitor",
      testId: "record-source-monitor",
      label: (
        <span className="rec-tab-inner">
          <Monitor size={14} aria-hidden="true" />
          <span>{t("settings.record.source.monitor")}</span>
        </span>
      ),
    },
    {
      value: "window",
      testId: "record-source-window",
      label: (
        <span className="rec-tab-inner">
          <AppWindow size={14} aria-hidden="true" />
          <span>{t("settings.record.source.window")}</span>
        </span>
      ),
    },
    {
      value: "region",
      testId: "record-source-region",
      label: (
        <span className="rec-tab-inner">
          <Crosshair size={14} aria-hidden="true" />
          <span>{t("settings.record.source.region")}</span>
        </span>
      ),
    },
  ];

  const resolutionOptions: Array<SegmentOption<RecordResolution>> = [
    { value: "source", testId: "record-resolution-source", label: t("settings.record.resolution.source") },
    { value: "1080p", testId: "record-resolution-1080p", label: t("settings.record.resolution.1080p") },
    { value: "720p", testId: "record-resolution-720p", label: t("settings.record.resolution.720p") },
    { value: "480p", testId: "record-resolution-480p", label: t("settings.record.resolution.480p") },
  ];

  const fpsOptions: Array<SegmentOption<string>> = ([24, 30, 60] as RecordFps[]).map((value) => ({
    value: String(value),
    testId: `record-fps-${value}`,
    label: (
      <span className="rec-opt-label">
        <span>{value}</span>
        <span className="rec-opt-unit">fps</span>
      </span>
    ),
  }));

  const qualityOptions: Array<SegmentOption<RecordQuality>> = [
    {
      value: "high",
      testId: "record-quality-high",
      label: (
        <span className="rec-opt-label">
          <span>{t("settings.record.quality.high")}</span>
          <span className="rec-opt-note">{t("settings.record.quality.highNote")}</span>
        </span>
      ),
      title: t("settings.record.quality.highHint"),
    },
    {
      value: "balanced",
      testId: "record-quality-balanced",
      label: (
        <span className="rec-opt-label">
          <span>{t("settings.record.quality.balanced")}</span>
          <span className="rec-opt-note">{t("settings.record.quality.balancedNote")}</span>
        </span>
      ),
      title: t("settings.record.quality.balancedHint"),
    },
    {
      value: "compact",
      testId: "record-quality-compact",
      label: (
        <span className="rec-opt-label">
          <span>{t("settings.record.quality.compact")}</span>
          <span className="rec-opt-note">{t("settings.record.quality.compactNote")}</span>
        </span>
      ),
      title: t("settings.record.quality.compactHint"),
    },
  ];
  const qualityHint =
    quality === "high"
      ? t("settings.record.quality.highHint")
      : quality === "compact"
        ? t("settings.record.quality.compactHint")
        : t("settings.record.quality.balancedHint");

  const countdownOptions: Array<SegmentOption<string>> = [
    { value: "0", testId: "record-countdown-0", label: t("settings.record.countdown.off") },
    {
      value: "3",
      testId: "record-countdown-3",
      label: t("settings.record.countdown.seconds", { count: 3 }),
    },
    {
      value: "5",
      testId: "record-countdown-5",
      label: t("settings.record.countdown.seconds", { count: 5 }),
    },
  ];
  const countdownValue = String(countdownSeconds);

  const audioOptions: Array<SegmentOption<RecordAudioMode>> = [
    {
      value: "system",
      testId: "record-audio-system",
      label: (
        <span className="rec-tab-inner">
          <Volume2 size={14} aria-hidden="true" />
          <span>{t("settings.record.audio.system")}</span>
        </span>
      ),
    },
    {
      value: "microphone",
      testId: "record-audio-microphone",
      label: (
        <span className="rec-tab-inner">
          <Mic size={14} aria-hidden="true" />
          <span>{t("settings.record.audio.microphone")}</span>
        </span>
      ),
    },
    {
      value: "mute",
      testId: "record-audio-mute",
      label: (
        <span className="rec-tab-inner">
          <VolumeX size={14} aria-hidden="true" />
          <span>{t("settings.record.audio.mute")}</span>
        </span>
      ),
    },
  ];
  const audioHint =
    audioMode === "microphone"
      ? t("settings.record.audio.microphoneHint")
      : audioMode === "mute"
        ? t("settings.record.audio.muteHint")
        : t("settings.record.audio.systemHint");

  const microphoneOptions = [
    { value: "", label: t("settings.record.audio.microphoneDefault") },
    ...microphones.map((microphone) => ({
      value: microphone.id,
      label: microphone.isDefault
        ? `${microphone.name} · ${t("settings.record.audio.microphoneDefaultMark")}`
        : microphone.name,
    })),
  ];
  if (
    record.microphoneId &&
    !microphones.some((microphone) => microphone.id === record.microphoneId)
  ) {
    microphoneOptions.push({ value: record.microphoneId, label: record.microphoneId });
  }
  const microphoneHint = sourcesLoading
    ? t("settings.record.audio.microphoneLoading")
    : microphones.length === 0
      ? sourcesError
        ? t("settings.record.audio.microphoneError")
        : t("settings.record.audio.microphoneEmpty")
      : "";

  const focusStrengthHint =
    focusStrength === "subtle"
      ? t("settings.record.focus.subtleHint")
      : focusStrength === "strong"
        ? t("settings.record.focus.strongHint")
        : t("settings.record.focus.standardHint");
  const focusOptions: Array<SegmentOption<RecordFocusStrength>> = [
    { value: "subtle", testId: "record-focus-strength-subtle", label: t("settings.record.focus.subtle") },
    { value: "standard", testId: "record-focus-strength-standard", label: t("settings.record.focus.standard") },
    { value: "strong", testId: "record-focus-strength-strong", label: t("settings.record.focus.strong") },
  ];

  return (
    <div
      className="st-panel rec-panel"
      data-panel="record"
      data-testid="record-panel"
      aria-labelledby="workspace-title"
      hidden={hidden}
    >
      {/* 1. Hero / live status */}
      <section
        className="st-card rec-hero"
        data-testid="record-hero"
        data-status={runtime.status}
        aria-labelledby="rec-hero-title"
      >
        <div className="rec-hero-glow" aria-hidden="true" />
        <div className="rec-hero-top">
          <div className="rec-hero-lead">
            <span className="rec-hero-icon" aria-hidden="true">
              <Video size={20} />
            </span>
            <div className="rec-hero-copy">
              <div className="rec-hero-heading">
                <h2 id="rec-hero-title" className="rec-hero-title">
                  {t("settings.record.hero.title")}
                </h2>
                <span
                  className="rec-state-pill"
                  data-tone={heroState.tone}
                  data-testid="record-hero-state"
                  role="status"
                  aria-live="polite"
                >
                  <span className="rec-status-dot" data-tone={heroState.tone} aria-hidden="true" />
                  <span className="rec-state-text">{heroState.text}</span>
                </span>
              </div>
              <p className="rec-hero-desc">{t("settings.record.hero.desc")}</p>
            </div>
          </div>
          <InfoBadge
            tone={ffmpegTone}
            data-testid="record-ffmpeg-badge"
            title={ffmpegDetectedPath || undefined}
            className="rec-ffmpeg-badge"
          >
            <span className="rec-ffmpeg-badge-inner">
              <StatusDot tone={ffmpegTone} />
              <span>{ffmpegBadgeText}</span>
            </span>
          </InfoBadge>
        </div>

        <div className="rec-hero-actions">
          <motion.button
            type="button"
            className="rec-start-btn"
            data-testid="record-start"
            data-mode={recordingActive ? "stop" : "start"}
            disabled={busy || runtime.status === "processing"}
            aria-busy={busy || undefined}
            onClick={() => void handlePrimary()}
            whileHover={reduceMotion || busy ? undefined : { y: -1 }}
            whileTap={reduceMotion || busy ? undefined : { scale: 0.97 }}
            transition={{ type: "spring", stiffness: 420, damping: 26 }}
          >
            {busy || runtime.status === "processing" ? (
              <Spinner size={15} />
            ) : recordingActive ? (
              <Square size={11} fill="currentColor" aria-hidden="true" />
            ) : (
              <Circle size={11} fill="currentColor" aria-hidden="true" />
            )}
            <span>{primaryLabel}</span>
          </motion.button>

          <div className="rec-hero-meta">
            <span className="rec-hotkey-chip" data-testid="record-hotkey-chip">
              <Keyboard size={13} aria-hidden="true" />
              <span className="rec-hotkey-chip-label">{t("settings.record.hero.hotkeyLabel")}</span>
              <span className="rec-kbd">{formatShortcut(record.hotkey || RECORD_FALLBACK)}</span>
            </span>
            <span className="rec-hero-note">
              <MonitorPlay size={13} aria-hidden="true" />
              <span>{t("settings.record.hero.autoPreview")}</span>
            </span>
          </div>
        </div>

        {startError ? <InlineError testId="record-start-error">{startError}</InlineError> : null}
      </section>

      {/* 2. Source */}
      <PanelCard
        data-testid="record-source-card"
        title={<CardTitle icon={Clapperboard}>{t("settings.record.source.title")}</CardTitle>}
        description={t("settings.record.source.desc")}
      >
        <div className="rec-source">
          <SegmentedControl<RecordSourceKind>
            value={kind}
            options={sourceOptions}
            onChange={changeSourceKind}
            ariaLabel={t("settings.record.source.title")}
            className="rec-segmented rec-source-tabs"
            disabled={active}
          />

          {sourcesLoading ? (
            <div
              className="rec-source-loading"
              role="status"
              aria-live="polite"
              data-testid="record-sources-loading"
            >
              <Spinner />
              <span>{t("settings.record.source.loading")}</span>
            </div>
          ) : !sources ? (
            <div className="rec-load-error" role="alert" data-testid="record-sources-error">
              <div className="rec-load-error-text">
                <TriangleAlert size={15} aria-hidden="true" />
                <span>
                  {t("settings.record.source.loadError", {
                    error: sourcesError || t("settings.record.source.loadFailed"),
                  })}
                </span>
              </div>
              <button
                type="button"
                className="rec-btn rec-btn-secondary"
                data-testid="record-sources-retry"
                onClick={() => void refreshSources()}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{t("common.retry")}</span>
              </button>
            </div>
          ) : kind === "monitor" ? (
            monitors.length === 0 ? (
              <p className="rec-empty" data-testid="record-monitors-empty">
                {t("settings.record.source.emptyMonitors")}
              </p>
            ) : (
              <div
                className="rec-source-list rec-monitor-list"
                role="radiogroup"
                aria-label={t("settings.record.source.monitor")}
              >
                {monitors.map((monitor) => {
                  const selected = selectedMonitorId === monitor.id;
                  return (
                    <button
                      key={monitor.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={cn("rec-source-item", selected && "is-selected")}
                      data-testid={`record-monitor-${monitor.id}`}
                      disabled={active}
                      onClick={() => selectMonitor(monitor)}
                    >
                      <span className="rec-source-icon" aria-hidden="true">
                        <Monitor size={18} />
                      </span>
                      <span className="rec-source-copy">
                        <span className="rec-source-name-row">
                          <span className="rec-source-name">{monitor.name}</span>
                          {monitor.primary ? (
                            <span className="rec-tag rec-tag-accent">
                              {t("settings.record.source.primary")}
                            </span>
                          ) : null}
                        </span>
                        <span className="rec-source-meta">
                          {`${monitor.width} × ${monitor.height}`}
                          {monitor.scaleFactor && monitor.scaleFactor !== 1
                            ? ` · ${monitor.scaleFactor}×`
                            : ""}
                        </span>
                      </span>
                      <span className="rec-source-check" aria-hidden="true">
                        {selected ? <Check size={15} /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            )
          ) : kind === "window" ? (
            <div className="rec-window-pane">
              <label className="rec-search">
                <Search size={14} aria-hidden="true" />
                <input
                  type="search"
                  className="rec-search-input"
                  data-testid="record-window-search"
                  value={windowQuery}
                  onChange={(event) => setWindowQuery(event.target.value)}
                  placeholder={t("settings.record.source.windowSearch")}
                  aria-label={t("settings.record.source.windowSearch")}
                  spellCheck={false}
                  autoComplete="off"
                />
              </label>
              {hasBrowserWindow ? (
                <p className="rec-browser-hint" data-testid="record-browser-hint">
                  <Globe2 size={13} aria-hidden="true" />
                  <span>{t("settings.record.source.browserHint")}</span>
                </p>
              ) : null}
              {allWindows.length === 0 ? (
                <p className="rec-empty" data-testid="record-windows-empty">
                  {t("settings.record.source.emptyWindows")}
                </p>
              ) : filteredWindows.length === 0 ? (
                <p className="rec-empty" data-testid="record-windows-no-match">
                  {t("settings.record.source.emptyWindowsMatch", { query: windowQuery.trim() })}
                </p>
              ) : (
                <div
                  className="rec-source-list rec-window-list"
                  role="listbox"
                  aria-label={t("settings.record.source.window")}
                >
                  {filteredWindows.map((source) => {
                    const selected =
                      kind === "window" && record.sourceId === source.id;
                    const isBrowser = source.kind === "browser";
                    return (
                      <button
                        key={source.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        className={cn("rec-source-item", selected && "is-selected")}
                        data-testid={`record-window-${source.id}`}
                        data-kind={source.kind}
                        disabled={active}
                        title={source.title}
                        onClick={() => selectWindow(source)}
                      >
                        <span
                          className="rec-source-icon"
                          data-kind={source.kind}
                          aria-hidden="true"
                        >
                          {isBrowser ? <Globe2 size={17} /> : <AppWindow size={17} />}
                        </span>
                        <span className="rec-source-copy">
                          <span className="rec-source-name-row">
                            <span className="rec-source-name rec-truncate">{source.title}</span>
                            {isBrowser ? (
                              <span className="rec-tag rec-tag-accent rec-tag-browser">
                                {t("settings.record.source.browserBadge")}
                              </span>
                            ) : null}
                          </span>
                          <span className="rec-source-meta rec-truncate">
                            {source.app}
                            {source.width && source.height
                              ? ` · ${source.width} × ${source.height}`
                              : ""}
                          </span>
                        </span>
                        <span className="rec-source-check" aria-hidden="true">
                          {selected ? <Check size={15} /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <div className="rec-region" data-testid="record-region-pane">
              <div className="rec-region-lead">
                <span className="rec-region-icon" aria-hidden="true">
                  <Crosshair size={20} />
                </span>
                <p className="rec-region-desc">{t("settings.record.source.region.desc")}</p>
              </div>
              <div className="rec-region-panel" data-selected={regionSelected}>
                <div className="rec-region-info">
                  <span className="rec-region-caption">
                    {t("settings.record.source.region.label")}
                  </span>
                  <span className="rec-region-value" data-testid="record-region-selection">
                    {regionSelected
                      ? regionDisplay
                      : t("settings.record.source.region.none")}
                  </span>
                  {regionSelected && regionSizeText ? (
                    <span className="rec-tag rec-tag-accent" data-testid="record-region-size">
                      {regionSizeText}
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="rec-btn rec-btn-secondary"
                  data-testid="record-pick-region"
                  disabled={regionBusy || active}
                  onClick={() => void pickRegion()}
                >
                  {regionBusy ? <Spinner size={14} /> : <Crosshair size={14} aria-hidden="true" />}
                  <span>
                    {regionSelected
                      ? t("settings.record.source.region.repick")
                      : t("settings.record.source.region.pick")}
                  </span>
                </button>
              </div>
              {regionSelecting ? (
                <p className="rec-region-hint" role="status" data-testid="record-region-hint">
                  <MousePointer2 size={13} aria-hidden="true" />
                  <span>{t("settings.record.source.region.picking")}</span>
                </p>
              ) : null}
              {regionError ? (
                <InlineError testId="record-region-error">{regionError}</InlineError>
              ) : null}
            </div>
          )}
        </div>
      </PanelCard>

      {/* 3. Quality & resolution */}
      <PanelCard
        data-testid="record-quality-card"
        title={<CardTitle icon={Gauge}>{t("settings.record.quality.title")}</CardTitle>}
        description={t("settings.record.quality.desc")}
      >
        <div className="rec-option-grid">
          <div className="rec-option-tile" data-testid="record-resolution-option">
            <div className="rec-option-head">
              <span className="rec-option-label">{t("settings.record.resolution.label")}</span>
              <p className="rec-option-hint">{t("settings.record.resolution.hint")}</p>
            </div>
            <SegmentedControl<RecordResolution>
              value={resolution}
              options={resolutionOptions}
              onChange={(next) => saveRecord({ resolution: next })}
              ariaLabel={t("settings.record.resolution.label")}
              className="rec-segmented rec-opt-seg"
            />
          </div>

          <div className="rec-option-tile" data-testid="record-fps-option">
            <div className="rec-option-head">
              <span className="rec-option-label">{t("settings.record.fps.label")}</span>
              <p className="rec-option-hint">{t("settings.record.fps.hint")}</p>
            </div>
            <SegmentedControl<string>
              value={String(fps)}
              options={fpsOptions}
              onChange={(next) => saveRecord({ fps: Number(next) as RecordFps })}
              ariaLabel={t("settings.record.fps.label")}
              className="rec-segmented rec-opt-seg"
            />
          </div>

          <div className="rec-option-tile" data-testid="record-quality-option">
            <div className="rec-option-head">
              <span className="rec-option-label">{t("settings.record.quality.label")}</span>
              <p className="rec-option-hint" data-testid="record-quality-hint">
                {qualityHint}
              </p>
            </div>
            <SegmentedControl<RecordQuality>
              value={quality}
              options={qualityOptions}
              onChange={(next) => saveRecord({ quality: next })}
              ariaLabel={t("settings.record.quality.label")}
              className="rec-segmented rec-opt-seg rec-quality-seg"
            />
          </div>

          <div className="rec-option-tile" data-testid="record-countdown-option">
            <div className="rec-option-head">
              <span className="rec-option-label">{t("settings.record.countdown.label")}</span>
              <p className="rec-option-hint">{t("settings.record.countdown.hint")}</p>
            </div>
            <SegmentedControl<string>
              value={countdownValue}
              options={countdownOptions}
              onChange={(next) => saveRecord({ countdownSecs: Number(next) || 0 })}
              ariaLabel={t("settings.record.countdown.label")}
              className="rec-segmented rec-opt-seg"
            />
          </div>
        </div>
      </PanelCard>

      {/* 4. Audio */}
      <PanelCard
        data-testid="record-audio-card"
        title={<CardTitle icon={Volume2}>{t("settings.record.audio.title")}</CardTitle>}
        description={t("settings.record.audio.desc")}
      >
        <div className="rec-audio">
          <SegmentedControl<RecordAudioMode>
            value={audioMode}
            options={audioOptions}
            onChange={(next) => saveRecord({ audioMode: next })}
            ariaLabel={t("settings.record.audio.modeLabel")}
            className="rec-segmented rec-audio-seg"
          />
          <p className="rec-mode-hint" data-testid="record-audio-hint">
            {audioHint}
          </p>

          {audioMode === "microphone" ? (
            <div className="rec-option-tile rec-mic-tile" data-testid="record-microphone-block">
              <div className="rec-option-head">
                <label className="rec-option-label" htmlFor="record-microphone-select">
                  {t("settings.record.audio.microphoneLabel")}
                </label>
                {microphoneHint ? (
                  <p
                    className="rec-option-hint"
                    data-testid="record-microphone-hint"
                    data-tone={microphones.length === 0 && !sourcesLoading ? "warn" : undefined}
                  >
                    {microphoneHint}
                  </p>
                ) : null}
              </div>
              <SelectControl
                id="record-microphone-select"
                data-testid="record-microphone-select"
                value={record.microphoneId}
                options={microphoneOptions}
                onChange={(next) =>
                  saveRecord({ audioMode: "microphone", microphoneId: next })
                }
                ariaLabel={t("settings.record.audio.microphoneLabel")}
                disabled={sourcesLoading}
              />
            </div>
          ) : null}
        </div>
      </PanelCard>

      {/* 5. Pointer & auto focus */}
      <PanelCard
        data-testid="record-focus-card"
        title={<CardTitle icon={Sparkles}>{t("settings.record.focus.title")}</CardTitle>}
        description={t("settings.record.focus.desc")}
      >
        <div className="rec-focus">
          <div className="rec-switch-row">
            <div className="rec-switch-text">
              <span className="rec-option-label" id="record-auto-focus-label">
                {t("settings.record.focus.autoLabel")}
              </span>
              <p className="rec-option-hint">{t("settings.record.focus.autoHint")}</p>
            </div>
            <Switch
              id="record-auto-focus"
              data-testid="record-auto-focus"
              size="sm"
              checked={record.autoFocus}
              aria-label={t("settings.record.focus.autoLabel")}
              onCheckedChange={(checked) => saveRecord({ autoFocus: checked === true })}
            />
          </div>

          <div
            className="rec-option-tile rec-focus-strength"
            data-testid="record-focus-strength-block"
            data-armed={record.autoFocus}
          >
            <div className="rec-option-head">
              <span className="rec-option-label">{t("settings.record.focus.strengthLabel")}</span>
              <p className="rec-option-hint" data-testid="record-focus-hint">
                {focusStrengthHint}
                {record.autoFocus ? "" : ` ${t("settings.record.focus.pendingHint")}`}
              </p>
            </div>
            <SegmentedControl<RecordFocusStrength>
              value={focusStrength}
              options={focusOptions}
              onChange={(next) => saveRecord({ focusStrength: next })}
              ariaLabel={t("settings.record.focus.strengthLabel")}
              className="rec-segmented rec-opt-seg"
            />
          </div>

          <div className="rec-switch-row">
            <div className="rec-switch-text">
              <span className="rec-option-label" id="record-show-cursor-label">
                {t("settings.record.focus.showCursorLabel")}
              </span>
              <p className="rec-option-hint">{t("settings.record.focus.showCursorHint")}</p>
            </div>
            <Switch
              id="record-show-cursor"
              data-testid="record-show-cursor"
              size="sm"
              checked={record.showCursor}
              aria-label={t("settings.record.focus.showCursorLabel")}
              onCheckedChange={(checked) => saveRecord({ showCursor: checked === true })}
            />
          </div>

          <p className="rec-note">
            <Sparkles size={14} aria-hidden="true" />
            <span>{t("settings.record.focus.note")}</span>
          </p>
        </div>
      </PanelCard>

      {/* 6. Saving & encoding */}
      <PanelCard
        data-testid="record-encoding-card"
        title={<CardTitle icon={HardDrive}>{t("settings.record.output.title")}</CardTitle>}
        description={t("settings.record.output.desc")}
      >
        <Field label={t("settings.record.output.dirLabel")} hint={t("settings.record.output.dirHint")}>
          <div className="rec-dir-row">
            <input
              type="text"
              className="st-input rec-output-input"
              data-testid="record-output-dir"
              aria-label={t("settings.record.output.dirLabel")}
              value={outputDirDisplay}
              readOnly
              title={outputDirValue || outputDirDisplay}
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              type="button"
              className="rec-btn rec-btn-secondary"
              data-testid="record-choose-dir"
              disabled={choosingDir || active}
              onClick={() => void chooseDir()}
            >
              {choosingDir ? <Spinner size={14} /> : <FolderOpen size={14} aria-hidden="true" />}
              <span>{t("settings.record.output.choose")}</span>
            </button>
            <button
              type="button"
              className="rec-btn rec-btn-ghost"
              data-testid="record-open-folder"
              onClick={() => void openOutputFolder()}
            >
              <ExternalLink size={14} aria-hidden="true" />
              <span>{t("settings.record.output.open")}</span>
            </button>
          </div>
        </Field>

        <Field
          label={t("settings.record.ffmpeg.label")}
          hint={t("settings.record.ffmpeg.hint")}
        >
          <div className="rec-ffmpeg-control">
            <div className="rec-dir-row">
              <input
                id="record-ffmpeg-path"
                type="text"
                className="st-input rec-ffmpeg-input"
                data-testid="record-ffmpeg-path"
                aria-label={t("settings.record.ffmpeg.label")}
                value={ffmpegValue}
                placeholder={t("settings.record.ffmpeg.placeholder")}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => onFfmpegChange(event.target.value)}
                onFocus={() => {
                  ffmpegFocusedRef.current = true;
                }}
                onBlur={() => {
                  ffmpegFocusedRef.current = false;
                  void commitFfmpeg(false);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  void commitFfmpeg(false);
                  event.currentTarget.blur();
                }}
              />
              <button
                type="button"
                className="rec-btn rec-btn-secondary"
                data-testid="record-ffmpeg-check"
                disabled={statusLoading}
                onClick={() => void commitFfmpeg(true)}
              >
                {statusLoading ? (
                  <Spinner size={14} />
                ) : (
                  <RefreshCw size={14} aria-hidden="true" />
                )}
                <span>{t("settings.record.ffmpeg.recheck")}</span>
              </button>
            </div>

            <div
              className="rec-ffmpeg-state"
              data-testid="record-ffmpeg-status"
              data-state={ffmpegState}
              role="status"
              aria-live="polite"
            >
              <span
                className="rec-status-dot"
                data-tone={
                  ffmpegState === "available"
                    ? "ok"
                    : ffmpegState === "missing"
                      ? "warn"
                      : ffmpegState === "error"
                        ? "error"
                        : "muted"
                }
                aria-hidden="true"
              />
              <span className="rec-ffmpeg-state-text">{ffmpegDetail}</span>
              {ffmpegDetectedPath ? (
                <code className="rec-ffmpeg-path" title={ffmpegDetectedPath}>
                  {ffmpegDetectedPath}
                </code>
              ) : null}
            </div>

            {ffmpegState === "missing" ? (
              <p className="rec-ffmpeg-install">{t("settings.record.ffmpeg.installHint")}</p>
            ) : null}
          </div>
        </Field>

        {outputError ? (
          <InlineError testId="record-output-error">{outputError}</InlineError>
        ) : null}
      </PanelCard>

      {/* 7. Global shortcut */}
      <PanelCard
        data-testid="record-hotkey-card"
        title={<CardTitle icon={Keyboard}>{t("settings.record.hotkey.title")}</CardTitle>}
        description={t("settings.record.hotkey.desc")}
      >
        <Field
          label={t("settings.field.recordHotkey")}
          hint={t("settings.hint.recordHotkey")}
        >
          <HotkeyRecorder
            target="record"
            idPrefix="record-panel"
            labelKey="settings.hotkey.recordLabel"
            value={record.hotkey}
            fallback={RECORD_FALLBACK}
            blocked={false}
            onRecordingChange={() => undefined}
            onSave={(shortcut) => form.api.setRecordHotkey(shortcut)}
            onSaved={() => undefined}
          />
        </Field>
      </PanelCard>
    </div>
  );
}

export default RecordPanel;
