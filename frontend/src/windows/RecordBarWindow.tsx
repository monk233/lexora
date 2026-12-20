/* Recording control bar (window label `record-bar`, entry record-bar.html).
 *
 * The backend shows this compact transparent window while a recording is
 * counting down / running / being finalized, positions it on screen and
 * excludes it from capture. It is deliberately self-contained: `record_state`
 * hydrates the initial state, `record-state` events drive every transition and
 * `record_stop` is the only command. The elapsed timer is advanced locally
 * every 250 ms between backend ticks so the readout stays smooth even when the
 * backend reports `elapsedMs` rarely.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  Square,
  TriangleAlert,
  X,
} from "lucide-react";

import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { createRecordApi, type RecordApi } from "@/lib/record/api";
import { errorText, formatHms } from "@/lib/record/format";
import { guessRecordLocale } from "@/lib/record/locale";
import type { RecordRuntimeState } from "@/lib/record/types";
import { cn } from "@/lib/utils";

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

function detailOf(error: string | undefined, hint: string | undefined, fallback: string): string {
  const main = String(error ?? "").trim() || fallback;
  const extra = String(hint ?? "").trim();
  return extra ? `${main} · ${extra}` : main;
}

function RecordBarBody({ api }: { api: RecordApi }) {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion() === true;
  const [runtime, setRuntime] = useState<RecordRuntimeState | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const anchorRef = useRef<{ elapsed: number; at: number }>({ elapsed: 0, at: Date.now() });

  useEffect(() => {
    document.title = t("record.bar.windowTitle");
  }, [t]);

  const loadState = useCallback(async () => {
    setBooting(true);
    setBootError(null);
    try {
      const res = await api.state();
      if (res && res.ok) {
        if (res.state) setRuntime(res.state);
        else setRuntime((previous) => previous ?? { status: "idle", elapsedMs: 0, sourceLabel: "" });
      } else {
        setBootError(res?.error || t("record.bar.bootError"));
      }
    } catch (error) {
      setBootError(errorText(error) || t("record.bar.bootError"));
    } finally {
      setBooting(false);
    }
  }, [api, t]);

  useEffect(() => {
    void loadState();
    const off = api.onState((next) => {
      setRuntime(next);
      setBootError(null);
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

  /* A new recording (or any non-recording state) clears a stale stop error. */
  useEffect(() => {
    if (runtime?.status !== "recording" && runtime?.status !== "countdown") {
      setStopError(null);
    }
  }, [runtime?.status]);

  const handleStop = async () => {
    if (stopping) return;
    setStopping(true);
    setStopError(null);
    try {
      const res = await api.stop();
      if (!res || res.ok === false) {
        setStopError(
          t("record.bar.stopError", {
            error: detailOf(res?.error, res?.hint, t("record.bar.stopErrorGeneric")),
          })
        );
        return;
      }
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
    } catch (error) {
      setStopError(
        t("record.bar.stopError", {
          error: errorText(error) || t("record.bar.stopErrorGeneric"),
        })
      );
    } finally {
      setStopping(false);
    }
  };

  const status = !runtime ? (bootError ? "error" : "boot") : runtime.status;
  const sourceLabel = runtime?.sourceLabel?.trim() || t("record.bar.sourceUnknown");
  const timerLabel = formatHms(elapsed);
  const remainingMs = runtime?.remainingMs;
  const countdownSeconds = Math.max(0, Math.ceil((remainingMs ?? 0) / 1000));
  const ringPercent =
    remainingMs === undefined ? 100 : Math.round((1 - (remainingMs % 1000) / 1000) * 100);
  const ringStyle = { "--rec-ring": `${ringPercent}%` } as CSSProperties;
  const bootFailure = !runtime && !!bootError;
  const errorMessage = bootFailure
    ? bootError || t("record.bar.bootError")
    : runtime?.status === "error"
      ? detailOf(runtime.error, runtime.hint, t("record.bar.errorFallback"))
      : "";

  let content: JSX.Element;
  if (status === "boot") {
    content = (
      <>
        <span className="rec-bar-glyph" data-tone="muted" aria-hidden="true">
          <LoaderCircle size={19} className="rec-spin" />
        </span>
        <div className="rec-bar-main">
          <div className="rec-bar-line">
            <span className="rec-bar-title">{t("record.bar.preparing")}</span>
          </div>
        </div>
      </>
    );
  } else if (status === "error") {
    content = (
      <>
        <span className="rec-bar-glyph" data-tone="error" aria-hidden="true">
          <TriangleAlert size={19} />
        </span>
        <div className="rec-bar-main">
          <div className="rec-bar-line">
            <span className="rec-bar-title" data-tone="error">
              {bootFailure ? t("record.bar.bootError") : t("record.bar.error")}
            </span>
          </div>
          <div
            className="rec-bar-sub"
            role="alert"
            title={errorMessage}
            data-testid="record-bar-error"
          >
            {errorMessage}
          </div>
        </div>
        {bootFailure ? (
          <button
            type="button"
            className="rec-bar-retry"
            data-testid="record-bar-retry"
            onClick={() => void loadState()}
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>{t("common.retry")}</span>
          </button>
        ) : null}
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
          <div className="rec-bar-line">
            <span className="rec-bar-title" data-testid="record-bar-status">
              {t("record.bar.countdown")}
            </span>
          </div>
          <div className="rec-bar-sub">
            <span className="rec-bar-source" data-testid="record-bar-source" title={sourceLabel}>
              {sourceLabel}
            </span>
          </div>
          {stopError ? (
            <div
              className="rec-bar-sub rec-bar-sub-error"
              role="alert"
              title={stopError}
              data-testid="record-bar-error"
            >
              {stopError}
            </div>
          ) : null}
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
          <div className="rec-bar-line">
            <span className="rec-bar-rec">{t("record.bar.recording")}</span>
            <span
              className="rec-bar-timer"
              data-testid="record-bar-timer"
              role="timer"
              aria-label={t("record.bar.elapsedAria", { time: timerLabel })}
            >
              {timerLabel}
            </span>
          </div>
          {stopError ? (
            <div
              className="rec-bar-sub rec-bar-sub-error"
              role="alert"
              title={stopError}
              data-testid="record-bar-error"
            >
              {stopError}
            </div>
          ) : (
            <div className="rec-bar-sub">
              <span
                className="rec-bar-source"
                data-testid="record-bar-source"
                title={sourceLabel}
              >
                {sourceLabel}
              </span>
            </div>
          )}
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
        <span className="rec-bar-glyph" data-tone="processing" aria-hidden="true">
          <LoaderCircle size={19} className="rec-spin" />
        </span>
        <div className="rec-bar-main">
          <div className="rec-bar-line">
            <span className="rec-bar-title" data-testid="record-bar-status">
              {t("record.bar.processing")}
            </span>
          </div>
          <div className="rec-bar-sub">
            <span className="rec-bar-source" title={sourceLabel}>
              {t("record.bar.processingHint")}
            </span>
          </div>
        </div>
      </>
    );
  } else if (status === "finished") {
    content = (
      <>
        <span className="rec-bar-glyph" data-tone="ok" aria-hidden="true">
          <CheckCircle2 size={19} />
        </span>
        <div className="rec-bar-main">
          <div className="rec-bar-line">
            <span className="rec-bar-title" data-testid="record-bar-status">
              {t("record.bar.finished")}
            </span>
          </div>
          <div className="rec-bar-sub">
            <span className="rec-bar-source" title={sourceLabel}>
              {t("record.bar.finishedHint")} · {sourceLabel}
            </span>
          </div>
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
          <div className="rec-bar-line">
            <span className="rec-bar-title" data-testid="record-bar-status">
              {t("record.bar.idle")}
            </span>
          </div>
          <div className="rec-bar-sub">
            <span className="rec-bar-source">{t("record.bar.idleHint")}</span>
          </div>
        </div>
      </>
    );
  }

  return (
    <div className="rec-bar-stage" data-testid="record-bar-root">
      <div
        className={cn("rec-bar", bootFailure && "is-error")}
        role="group"
        aria-label={t("record.bar.aria")}
        data-testid="record-bar"
        data-status={status}
        aria-busy={booting || stopping || undefined}
      >
        <motion.div
          key={status}
          className="rec-bar-content"
          initial={reduceMotion ? false : { opacity: 0, y: 3 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
        >
          {content}
        </motion.div>
      </div>
    </div>
  );
}

export default RecordBarWindow;
