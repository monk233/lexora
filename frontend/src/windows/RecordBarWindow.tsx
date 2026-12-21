/* Recording control bar (window label `record-bar`, entry record-bar.html).
 *
 * The backend shows this compact transparent window while a recording is
 * counting down / running / being finalized, positions it on screen and
 * excludes it from capture. `record_state` hydrates the initial state,
 * `record-state` events drive every transition and `record_stop` is the only
 * command. The elapsed timer is advanced locally every 250 ms between backend
 * ticks so the readout stays smooth even when the backend reports `elapsedMs`
 * rarely.
 *
 * Visuals follow the active Taste/theme tokens (surface, border, ink, accent,
 * danger): light by default, automatic in dark themes. No permanent dark glass.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  CheckCircle2,
  LoaderCircle,
  Square,
  X,
} from "lucide-react";

import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { createRecordApi, type RecordApi } from "@/lib/record/api";
import { formatHms } from "@/lib/record/format";
import { guessRecordLocale } from "@/lib/record/locale";
import type { RecordRuntimeState } from "@/lib/record/types";

const barRecordApi = createRecordApi("record-bar");

export interface RecordBarWindowProps {
  api?: RecordApi;
  initialLocale?: Locale;
}

export function RecordBarWindow({ api = barRecordApi, initialLocale }: RecordBarWindowProps) {
  const [locale] = useState<Locale>(() =>
    normalizeLocale(initialLocale ?? guessRecordLocale())
  );
  return (
    <I18nProvider locale={locale}>
      <RecordBarBody api={api} />
    </I18nProvider>
  );
}

function RecordBarBody({ api }: { api: RecordApi }) {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion() === true;
  const [runtime, setRuntime] = useState<RecordRuntimeState | null>(null);
  const [booting, setBooting] = useState(true);
  const [stopping, setStopping] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const anchorRef = useRef<{ elapsed: number; at: number }>({ elapsed: 0, at: Date.now() });

  useEffect(() => {
    document.title = t("record.bar.windowTitle");
  }, [t]);

  const loadState = useCallback(async () => {
    setBooting(true);
    try {
      const res = await api.state();
      if (res && res.ok) {
        if (res.state) setRuntime(res.state);
        else setRuntime((previous) => previous ?? { status: "idle", elapsedMs: 0, sourceLabel: "" });
      } else {
        setRuntime((previous) => previous ?? { status: "idle", elapsedMs: 0, sourceLabel: "" });
      }
    } catch {
      setRuntime((previous) => previous ?? { status: "idle", elapsedMs: 0, sourceLabel: "" });
    } finally {
      setBooting(false);
    }
  }, [api, t]);

  useEffect(() => {
    void loadState();
    const off = api.onState((next) => {
      setRuntime(next);
      setBooting(false);
    });
    return () => {
      off();
    };
  }, [api, loadState]);

  /* Smooth local timer between backend ticks. `elapsedMs` from each state
   * event re-anchors the clock; an interval only runs while recording. */
  useEffect(() => {
    const base = runtime?.elapsedMs ?? 0;
    anchorRef.current = { elapsed: base, at: Date.now() };
    setElapsed(base);
    if (runtime?.status !== "recording") return;
    const timer = window.setInterval(() => {
      setElapsed(anchorRef.current.elapsed + (Date.now() - anchorRef.current.at));
    }, 250);
    return () => window.clearInterval(timer);
  }, [runtime?.status, runtime?.elapsedMs, runtime?.sessionId]);

  const handleStop = async () => {
    if (stopping) return;
    setStopping(true);
    try {
      const res = await api.stop();
      if (!res || res.ok === false) return;
      /* Fill the gap only if no live event has already advanced the state. */
      setRuntime((previous) => {
        if (!previous) return previous;
        if (previous.status !== "recording" && previous.status !== "countdown") return previous;
        return {
          ...previous,
          status: res.session ? "processing" : "idle",
          remainingMs: undefined,
          error: undefined,
          hint: undefined,
        };
      });
    } catch {
      /* Errors are reported outside the recording bar (preview/settings). */
    } finally {
      setStopping(false);
    }
  };

  const status = !runtime ? "boot" : runtime.status;
  const sourceLabel = runtime?.sourceLabel?.trim() || t("record.bar.sourceUnknown");
  const timerLabel = formatHms(elapsed);
  const remainingMs = runtime?.remainingMs;
  const countdownSeconds = Math.max(0, Math.ceil((remainingMs ?? 0) / 1000));
  const ringPercent =
    remainingMs === undefined ? 100 : Math.round((1 - (remainingMs % 1000) / 1000) * 100);
  const ringStyle = { "--rec-ring": `${ringPercent}%` } as CSSProperties;
  if (status === "error") return null;

  let content: JSX.Element;
  if (status === "boot") {
    content = (
      <>
        <span className="rec-bar-glyph" data-tone="muted" aria-hidden="true">
          <LoaderCircle size={19} className="rec-spin" />
        </span>
        <div className="rec-bar-main">
          <span className="rec-bar-title">{t("record.bar.preparing")}</span>
        </div>
      </>
    );
  } else if (status === "countdown") {
    content = (
      <>
        <span
          className="rec-bar-ring"
          style={ringStyle}
          role="timer"
          aria-label={t("record.bar.countdownAria", { seconds: countdownSeconds })}
        >
          <span className="rec-bar-ring-core">
            <span className="rec-bar-ring-number" data-testid="record-bar-countdown">
              {Math.max(1, countdownSeconds)}
            </span>
          </span>
        </span>
        <div className="rec-bar-main">
          <span className="rec-bar-title" data-testid="record-bar-status">
            {t("record.bar.countdown")}
          </span>
          <span className="rec-bar-sub">
            <span className="rec-bar-source" data-testid="record-bar-source" title={sourceLabel}>
              {sourceLabel}
            </span>
          </span>
        </div>
        <button
          type="button"
          className="rec-bar-stop"
          data-testid="record-stop"
          data-variant="cancel"
          disabled={stopping}
          aria-busy={stopping || undefined}
          onClick={() => void handleStop()}
        >
          {stopping ? (
            <LoaderCircle size={14} className="rec-spin" aria-hidden="true" />
          ) : (
            <X size={14} aria-hidden="true" />
          )}
          <span>{stopping ? t("record.bar.stopping") : t("common.cancel")}</span>
        </button>
      </>
    );
  } else if (status === "recording") {
    content = (
      <>
        <span className="rec-bar-glyph" data-tone="recording" aria-hidden="true">
          <span className="rec-bar-dot" />
        </span>
        <div className="rec-bar-main">
          <span
            className="rec-bar-timer"
            data-testid="record-bar-timer"
            role="timer"
            aria-label={t("record.bar.elapsedAria", { time: timerLabel })}
          >
            {timerLabel}
          </span>
          <span className="rec-bar-sub">
            <span
              className="rec-bar-source"
              data-testid="record-bar-source"
              title={sourceLabel}
            >
              {sourceLabel}
            </span>
          </span>
        </div>
        <button
          type="button"
          className="rec-bar-stop"
          data-testid="record-stop"
          disabled={stopping}
          aria-busy={stopping || undefined}
          onClick={() => void handleStop()}
        >
          {stopping ? (
            <LoaderCircle size={14} className="rec-spin" aria-hidden="true" />
          ) : (
            <Square size={11} fill="currentColor" aria-hidden="true" />
          )}
          <span>{stopping ? t("record.bar.stopping") : t("record.bar.stop")}</span>
        </button>
      </>
    );
  } else if (status === "processing") {
    content = (
      <>
        <span className="rec-bar-glyph" data-tone="accent" aria-hidden="true">
          <LoaderCircle size={19} className="rec-spin" />
        </span>
        <div className="rec-bar-main">
          <span className="rec-bar-title" data-testid="record-bar-status">
            {t("record.bar.processing")}
          </span>
        </div>
      </>
    );
  } else if (status === "finished") {
    content = (
      <>
        <span className="rec-bar-glyph" data-tone="accent" aria-hidden="true">
          <CheckCircle2 size={19} />
        </span>
        <div className="rec-bar-main">
          <span className="rec-bar-title" data-testid="record-bar-status">
            {t("record.bar.finished")}
          </span>
        </div>
      </>
    );
  } else {
    content = (
      <>
        <span className="rec-bar-glyph" data-tone="muted" aria-hidden="true">
          <span className="rec-bar-dot" data-idle="true" />
        </span>
        <div className="rec-bar-main">
          <span className="rec-bar-title" data-testid="record-bar-status">
            {t("record.bar.idle")}
          </span>
        </div>
      </>
    );
  }

  return (
    <div className="rec-bar-stage" data-testid="record-bar-root">
      <div
        className="rec-bar"
        role="group"
        aria-label={t("record.bar.aria")}
        data-testid="record-bar"
        data-status={status}
        aria-busy={booting || stopping || undefined}
      >
        <motion.div
          key={status}
          className="rec-bar-content"
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.12, ease: "easeOut" }}
        >
          {content}
        </motion.div>
      </div>
    </div>
  );
}

export default RecordBarWindow;
