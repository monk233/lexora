/* Screen-recording settings panel.
 *
 * Deliberately slim: the hero opens the dedicated start panel via
 * `record_open_start` (which owns source / quality / audio selection), and the
 * cards below only hold preferences that make sense to edit while not
 * recording: auto-focus, pointer visibility, output + FFmpeg, and the global
 * shortcut. Every option autosaves through `form.save({ record: {...} })`.
 * The start action flushes the settings save queue first. Runtime state only
 * feeds a compact "recording / processing" pill so the primary button can stay
 * disabled while the backend is busy (the floating bar owns stopping).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  ExternalLink,
  FolderOpen,
  Keyboard,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
  Video,
} from "lucide-react";
import { Switch } from "@rare-ui/core";

import { HotkeyRecorder } from "@/components/settings/HotkeyRecorder";
import {
  Field,
  InfoBadge,
  PanelCard,
  SegmentedControl,
  type Tone,
} from "@/components/settings/ui";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { createRecordApi, type RecordApi } from "@/lib/record/api";
import { errorText } from "@/lib/record/format";
import {
  IDLE_RECORD_RUNTIME,
  resolveRecordSettings,
  type RecordFocusStrength,
  type RecordRuntimeState,
  type RecordSettings,
  type RecordStatusResult,
} from "@/lib/record/types";
import { formatShortcut, RECORD_FALLBACK } from "@/lib/settings/hotkeys";

const settingsRecordApi = createRecordApi("settings");

/** Compose `error` + optional `hint` into one inline line. */
function messageOf(error: string | undefined, hint: string | undefined, fallback: string): string {
  const main = String(error ?? "").trim() || fallback;
  const extra = String(hint ?? "").trim();
  return extra ? `${main} · ${extra}` : main;
}

const FOCUS_OPTIONS: Array<{ value: RecordFocusStrength; labelKey: string; testId: string }> = [
  { value: "subtle", labelKey: "settings.record.focus.subtle", testId: "record-focus-strength-subtle" },
  { value: "standard", labelKey: "settings.record.focus.standard", testId: "record-focus-strength-standard" },
  { value: "strong", labelKey: "settings.record.focus.strong", testId: "record-focus-strength-strong" },
];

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
  const [statusError, setStatusError] = useState("");
  const [runtime, setRuntime] = useState<RecordRuntimeState>(IDLE_RECORD_RUNTIME);
  const [opening, setOpening] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [ffmpegDraft, setFfmpegDraft] = useState<string | null>(null);
  const ffmpegDraftRef = useRef<string | null>(null);
  const [choosingDir, setChoosingDir] = useState(false);
  const [outputError, setOutputError] = useState<string | null>(null);

  const record = resolveRecordSettings(form.settings?.record);
  const active =
    runtime.status === "recording" ||
    runtime.status === "countdown" ||
    runtime.status === "processing";

  const refreshStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError("");
    try {
      const res = await api.status();
      if (res && res.ok) {
        setStatusInfo(res);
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

  const refreshRuntime = useCallback(async () => {
    try {
      const res = await api.state();
      if (res && res.ok && res.state) setRuntime(res.state);
    } catch {
      /* keep idle; live record-state events still update the pill */
    }
  }, [api]);

  useEffect(() => {
    void refreshStatus();
    void refreshRuntime();
  }, [refreshRuntime, refreshStatus]);

  useEffect(() => {
    const off = api.onState((next) => setRuntime(next));
    return () => {
      off();
    };
  }, [api]);

  if (!form.settings) return null;

  const focusStrength: RecordFocusStrength = record.focusStrength;
  const outputDirValue = record.outputDir || statusInfo?.outputDir || "";
  const outputDirDisplay = outputDirValue || t("settings.record.output.default");
  const ffmpegValue = ffmpegDraft ?? record.ffmpegPath ?? "";

  const ffmpegState = statusLoading
    ? "checking"
    : !statusInfo
      ? "error"
      : statusInfo.ffmpegAvailable
        ? "available"
        : "missing";
  const ffmpegTone: Tone = statusLoading
    ? "muted"
    : !statusInfo
      ? "error"
      : statusInfo.ffmpegAvailable
        ? "ok"
        : "warn";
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
  const ffmpegDotTone =
    ffmpegState === "available"
      ? "ok"
      : ffmpegState === "missing"
        ? "warn"
        : ffmpegState === "error"
          ? "error"
          : "muted";

  const liveState =
    runtime.status === "recording"
      ? { tone: "recording", text: t("settings.record.state.recording") }
      : runtime.status === "countdown"
        ? { tone: "countdown", text: t("settings.record.state.countdown") }
        : runtime.status === "processing"
          ? { tone: "processing", text: t("settings.record.processing") }
          : null;

  const saveRecord = (patch: Partial<RecordSettings>) => {
    form.save({ record: patch });
  };

  const handleOpenStart = async () => {
    if (opening || active) return;
    setOpening(true);
    setStartError(null);
    try {
      /* Pending text drafts + option saves must land before the start panel
       * re-reads `get_state`; otherwise it would show stale values. */
      const flushed = await form.flushQueue();
      if (!flushed || !flushed.ok) {
        setStartError(t("settings.record.error.savePending"));
        return;
      }
      const res = await api.openStart();
      if (!res || res.ok === false) {
        setStartError(
          t("settings.record.error.open", {
            error: messageOf(res?.error, res?.hint, t("common.unknownError")),
          })
        );
      }
    } catch (error) {
      setStartError(
        t("settings.record.error.open", {
          error: errorText(error) || t("common.unknownError"),
        })
      );
    } finally {
      setOpening(false);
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
      if (res.path) saveRecord({ outputDir: res.path });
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

  return (
    <div
      className="st-panel rec-panel"
      data-panel="record"
      data-testid="record-panel"
      aria-labelledby="workspace-title"
      hidden={hidden}
    >
      {/* Hero: one action, live state, FFmpeg badge */}
      <section
        className="st-card rec-hero"
        data-testid="record-hero"
        data-status={runtime.status}
        aria-labelledby="rec-hero-title"
      >
        <div className="rec-hero-top">
          <div className="rec-hero-lead">
            <span className="rec-hero-icon" aria-hidden="true">
              <Video size={19} />
            </span>
            <div className="rec-hero-heading">
              <h2 id="rec-hero-title" className="rec-hero-title">
                {t("settings.record.hero.title")}
              </h2>
              {liveState ? (
                <span
                  className="rec-state-pill"
                  data-tone={liveState.tone}
                  data-testid="record-hero-state"
                  role="status"
                  aria-live="polite"
                >
                  <span
                    className="rec-status-dot"
                    data-tone={liveState.tone}
                    aria-hidden="true"
                  />
                  <span>{liveState.text}</span>
                </span>
              ) : null}
            </div>
          </div>
          <InfoBadge
            tone={ffmpegTone}
            data-testid="record-ffmpeg-badge"
            title={ffmpegDetectedPath || undefined}
            className="rec-ffmpeg-badge"
          >
            {ffmpegBadgeText}
          </InfoBadge>
        </div>

        <div className="rec-hero-actions">
          <motion.button
            type="button"
            className="rec-start-btn"
            data-testid="record-start"
            disabled={opening || active}
            aria-busy={opening || undefined}
            onClick={() => void handleOpenStart()}
            whileHover={reduceMotion || opening || active ? undefined : { y: -1 }}
            whileTap={reduceMotion || opening || active ? undefined : { scale: 0.97 }}
            transition={{ type: "spring", stiffness: 420, damping: 26 }}
          >
            {opening ? (
              <LoaderCircle size={15} className="rec-spin" aria-hidden="true" />
            ) : (
              <span className="rec-start-dot" aria-hidden="true" />
            )}
            <span>{opening ? t("settings.record.opening") : t("settings.record.start")}</span>
          </motion.button>
          <span
            className="rec-hotkey-hint"
            data-testid="record-hotkey-chip"
            aria-label={t("settings.record.hotkeyHint", {
              shortcut: formatShortcut(record.hotkey || RECORD_FALLBACK),
            })}
          >
            <Keyboard size={14} aria-hidden="true" />
            <span className="rec-kbd">{formatShortcut(record.hotkey || RECORD_FALLBACK)}</span>
          </span>
        </div>

        {startError ? (
          <p className="rec-inline-error" role="alert" data-testid="record-start-error">
            <TriangleAlert size={14} aria-hidden="true" />
            <span>{startError}</span>
          </p>
        ) : null}
      </section>

      {/* Preferences */}
      <PanelCard data-testid="record-focus-card" title={t("settings.record.focus.title")}>
        <Field
          label={t("settings.record.focus.autoLabel")}
          action={
            <Switch
              id="record-auto-focus"
              data-testid="record-auto-focus"
              size="sm"
              checked={record.autoFocus}
              aria-label={t("settings.record.focus.autoLabel")}
              onCheckedChange={(checked) => saveRecord({ autoFocus: checked === true })}
            />
          }
        />
        <Field
          label={t("settings.record.focus.strengthLabel")}
          data-testid="record-focus-strength-block"
        >
          <SegmentedControl<RecordFocusStrength>
            value={focusStrength}
            options={FOCUS_OPTIONS.map((option) => ({
              value: option.value,
              testId: option.testId,
              label: t(option.labelKey),
            }))}
            onChange={(next) => saveRecord({ focusStrength: next })}
            ariaLabel={t("settings.record.focus.strengthLabel")}
          />
        </Field>
        <Field
          label={t("settings.record.focus.showCursorLabel")}
          action={
            <Switch
              id="record-show-cursor"
              data-testid="record-show-cursor"
              size="sm"
              checked={record.showCursor}
              aria-label={t("settings.record.focus.showCursorLabel")}
              onCheckedChange={(checked) => saveRecord({ showCursor: checked === true })}
            />
          }
        />
      </PanelCard>

      {/* Saving & encoding */}
      <PanelCard data-testid="record-encoding-card" title={t("settings.record.output.title")}>
        <Field label={t("settings.record.output.dirLabel")}>
          <div className="rec-row">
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
              className="rec-btn"
              data-testid="record-choose-dir"
              disabled={choosingDir || active}
              onClick={() => void chooseDir()}
            >
              {choosingDir ? (
                <LoaderCircle size={14} className="rec-spin" aria-hidden="true" />
              ) : (
                <FolderOpen size={14} aria-hidden="true" />
              )}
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

        <Field label={t("settings.record.ffmpeg.label")}>
          <div className="rec-stack">
            <div className="rec-row">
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
                onBlur={() => void commitFfmpeg(false)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  void commitFfmpeg(false);
                  event.currentTarget.blur();
                }}
              />
              <button
                type="button"
                className="rec-btn"
                data-testid="record-ffmpeg-check"
                disabled={statusLoading}
                onClick={() => void commitFfmpeg(true)}
              >
                {statusLoading ? (
                  <LoaderCircle size={14} className="rec-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw size={14} aria-hidden="true" />
                )}
                <span>{t("settings.record.ffmpeg.recheck")}</span>
              </button>
            </div>
            <div
              className="rec-ffmpeg-status"
              data-testid="record-ffmpeg-status"
              data-state={ffmpegState}
              role="status"
              aria-live="polite"
            >
              <span
                className="rec-status-dot"
                data-tone={ffmpegDotTone}
                aria-hidden="true"
              />
              <span className="rec-ffmpeg-state-text">{ffmpegDetail}</span>
              {ffmpegDetectedPath ? (
                <code className="rec-ffmpeg-path" title={ffmpegDetectedPath}>
                  {ffmpegDetectedPath}
                </code>
              ) : null}
            </div>
          </div>
        </Field>

        {outputError ? (
          <p className="rec-inline-error" role="alert" data-testid="record-output-error">
            <TriangleAlert size={14} aria-hidden="true" />
            <span>{outputError}</span>
          </p>
        ) : null}
      </PanelCard>

      {/* Global shortcut */}
      <PanelCard data-testid="record-hotkey-card" title={t("settings.record.hotkey.title")}>
        <Field label={t("settings.field.recordHotkey")}>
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
