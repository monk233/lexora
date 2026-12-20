/* Pre-recording start panel (window label `record-start`, entry
 * record-start.html, native titlebar 1040×760).
 *
 * Opened through `record_open_start` from the settings hero or the global
 * shortcut. It is the single place that owns source / quality / audio choice:
 * on mount (and on every `record-start-open`) it reloads `get_state`,
 * `record_sources` and `record_status`; `record-region-selected` updates the
 * chosen area. "开始录制" writes the complete recording patch through
 * `update_settings` first and then calls `record_start` with the resolved
 * source override. "取消" calls `record_start_close`.
 *
 * Visual language follows the Taste/theme tokens (light default, dark theme
 * automatic) and reuses the settings workspace primitives.
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  AppWindow,
  Check,
  Crosshair,
  Globe2,
  LoaderCircle,
  Monitor,
  RefreshCw,
  Search,
  TriangleAlert,
} from "lucide-react";

import {
  Field,
  PanelCard,
  SegmentedControl,
  SelectControl,
} from "@/components/settings/ui";
import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { createRecordStartApi, type RecordStartApi } from "@/lib/record/api";
import { errorText, parseRegionSize } from "@/lib/record/format";
import { guessRecordLocale } from "@/lib/record/locale";
import {
  DEFAULT_RECORD_SETTINGS,
  resolveRecordSettings,
  type RecordAudioMode,
  type RecordFps,
  type RecordQuality,
  type RecordResolution,
  type RecordSettings,
  type RecordSourceKind,
  type RecordSourcesResult,
  type RecordStatusResult,
  type RecordWindowSource,
} from "@/lib/record/types";
import { cn } from "@/lib/utils";

const startRecordApi = createRecordStartApi();

type StartDraft = Pick<
  RecordSettings,
  | "sourceKind"
  | "sourceId"
  | "sourceLabel"
  | "fps"
  | "resolution"
  | "quality"
  | "audioMode"
  | "microphoneId"
  | "countdownSecs"
>;

function draftFrom(record: RecordSettings): StartDraft {
  return {
    sourceKind: record.sourceKind,
    sourceId: record.sourceId,
    sourceLabel: record.sourceLabel,
    fps: record.fps,
    resolution: record.resolution,
    quality: record.quality,
    audioMode: record.audioMode,
    microphoneId: record.microphoneId,
    countdownSecs: record.countdownSecs,
  };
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
  const [statusInfo, setStatusInfo] = useState<RecordStatusResult | null>(null);
  const [windowQuery, setWindowQuery] = useState("");
  const [regionRect, setRegionRect] = useState<{ width: number; height: number } | null>(null);
  const [regionBusy, setRegionBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadedRef = useRef(false);
  const loadSeqRef = useRef(0);
  const sourcesRef = useRef<RecordSourcesResult | null>(null);
  sourcesRef.current = sources;

  useEffect(() => {
    document.title = t("record.start.windowTitle");
  }, [t]);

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
      const [stateRes, sourcesRes, statusRes] = await Promise.all([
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
      setStatusInfo(statusRes && statusRes.ok ? statusRes : null);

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
  const microphones = sources?.microphones ?? [];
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

  const ffmpegMissing = loaded && !(statusInfo && statusInfo.ffmpegAvailable);

  const microphoneOptions = [
    { value: "", label: t("record.start.audio.microphoneDefault") },
    ...microphones.map((microphone) => ({
      value: microphone.id,
      label: microphone.isDefault
        ? `${microphone.name} · ${t("record.start.audio.microphoneDefaultMark")}`
        : microphone.name,
    })),
  ];
  if (
    draft.microphoneId &&
    !microphones.some((microphone) => microphone.id === draft.microphoneId)
  ) {
    microphoneOptions.push({ value: draft.microphoneId, label: draft.microphoneId });
  }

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
  };

  const selectMonitor = (monitor: (typeof monitors)[number]) => {
    setError(null);
    setDraft((previous) => ({
      ...previous,
      sourceKind: "monitor",
      sourceId: monitor.id,
      sourceLabel: monitor.name,
    }));
  };

  const selectWindow = (source: RecordWindowSource) => {
    setError(null);
    setDraft((previous) => ({
      ...previous,
      sourceKind: "window",
      sourceId: source.id,
      sourceLabel: source.title || source.app || source.id,
    }));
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

  const submit = async () => {
    if (submitting || loading || !loaded) return;
    const target = resolveTarget();
    if (!target.ok) {
      setError(target.error);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      /* Persist every choice made in this panel before the backend reads the
       * runtime settings for `record_start` (single atomic patch). */
      const saved = await api.updateSettings({
        record: {
          sourceKind: target.sourceKind,
          sourceId: target.sourceId,
          sourceLabel: target.sourceLabel,
          fps: draft.fps,
          resolution: draft.resolution,
          quality: draft.quality,
          audioMode: draft.audioMode,
          microphoneId: draft.microphoneId,
          countdownSecs: draft.countdownSecs,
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
      /* On success the backend hides this window; keep the resolved target so a
       * delayed hide/reopen does not flash the previous selection. */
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

  const submitDisabled = submitting || loading || !loaded;

  return (
    <div
      className="rst-window"
      data-testid="record-start-panel"
      data-ready={loaded ? "true" : "false"}
    >
      <header className="rst-header">
        <h1 className="rst-title">{t("record.start.title")}</h1>
        <p className="rst-desc">{t("record.start.desc")}</p>
      </header>

      {ffmpegMissing && loaded ? (
        <div
          className="rst-warning"
          role="status"
          data-testid="record-start-ffmpeg-warning"
        >
          <TriangleAlert size={14} aria-hidden="true" />
          <span>{t("record.start.ffmpegMissing")}</span>
        </div>
      ) : null}

      {loading ? (
        <div className="rst-state" role="status" aria-live="polite" data-testid="record-start-loading">
          <LoaderCircle size={22} className="rec-spin" aria-hidden="true" />
          <p className="rst-state-text">{t("record.start.loading")}</p>
        </div>
      ) : !loaded ? (
        <div className="rst-state" role="alert" data-testid="record-start-load-error">
          <span className="rst-state-icon" data-tone="error" aria-hidden="true">
            <TriangleAlert size={24} />
          </span>
          <p className="rst-state-text">
            {t("record.start.loadError", { error: loadError || t("common.unknownError") })}
          </p>
          <button
            type="button"
            className="rec-btn"
            data-testid="record-start-retry"
            onClick={() => void reload()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{t("common.retry")}</span>
          </button>
        </div>
      ) : (
        <main className="rst-main">
          {/* ---------------- Source ---------------- */}
          <PanelCard
            className="rst-card rst-source-card"
            data-testid="record-start-source-card"
            title={t("record.start.source.title")}
          >
            <div className="rst-source">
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
                      className="rec-btn"
                      data-testid="record-start-sources-retry"
                      onClick={() => void reload()}
                    >
                      <RefreshCw size={14} aria-hidden="true" />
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
                        className="rec-btn"
                        data-testid="record-start-sources-retry"
                        onClick={() => void reload()}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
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
                      <Crosshair size={22} />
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
                    className="rec-btn"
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
          </PanelCard>

          {/* ---------------- Options ---------------- */}
          <PanelCard
            className="rst-card rst-options-card"
            data-testid="record-start-options-card"
            title={t("record.start.options.title")}
          >
            <Field label={t("record.start.resolution.label")}>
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
                className="rst-seg rst-block-seg"
              />
            </Field>

            <Field label={t("record.start.fps.label")}>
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
                className="rst-seg rst-block-seg"
              />
            </Field>

            <Field label={t("record.start.quality.label")}>
              <SegmentedControl<string>
                value={draft.quality}
                options={[
                  { value: "high", testId: "record-start-quality-high", label: t("record.start.quality.high") },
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
                className="rst-seg rst-block-seg"
              />
            </Field>

            <Field label={t("record.start.countdown.label")}>
              <SegmentedControl<string>
                value={String(draft.countdownSecs)}
                options={[
                  { value: "0", testId: "record-start-countdown-0", label: t("record.start.countdown.off") },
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
                className="rst-seg rst-block-seg"
              />
            </Field>

            <Field label={t("record.start.audio.label")}>
              <SegmentedControl<RecordAudioMode>
                value={draft.audioMode}
                options={[
                  {
                    value: "system",
                    testId: "record-start-audio-system",
                    label: t("record.start.audio.system"),
                  },
                  {
                    value: "microphone",
                    testId: "record-start-audio-microphone",
                    label: t("record.start.audio.microphone"),
                  },
                  {
                    value: "mute",
                    testId: "record-start-audio-mute",
                    label: t("record.start.audio.mute"),
                  },
                ]}
                onChange={(next) =>
                  setDraft((previous) => ({ ...previous, audioMode: next }))
                }
                ariaLabel={t("record.start.audio.label")}
                className="rst-seg rst-block-seg"
              />
            </Field>

            {draft.audioMode === "microphone" ? (
              <Field
                label={t("record.start.audio.microphoneLabel")}
                data-testid="record-start-microphone-row"
              >
                <SelectControl
                  id="record-start-microphone-select"
                  data-testid="record-start-microphone-select"
                  value={draft.microphoneId}
                  options={microphoneOptions}
                  onChange={(next) =>
                    setDraft((previous) => ({
                      ...previous,
                      audioMode: "microphone",
                      microphoneId: next,
                    }))
                  }
                  ariaLabel={t("record.start.audio.microphoneLabel")}
                  disabled={sourcesLoading}
                />
              </Field>
            ) : null}
          </PanelCard>
        </main>
      )}

      <footer className="rst-footer">
        <div className="rst-footer-status" aria-live="polite">
          {error ? (
            <p className="rst-error" role="alert" data-testid="record-start-error">
              <TriangleAlert size={14} aria-hidden="true" />
              <span>{error}</span>
            </p>
          ) : null}
        </div>
        <div className="rst-footer-actions">
          <button
            type="button"
            className="rec-btn rst-cancel"
            data-testid="record-start-close"
            disabled={submitting}
            onClick={() => void closePanel()}
          >
            <span>{t("common.cancel")}</span>
          </button>
          <motion.button
            type="button"
            className="rec-btn rec-btn-primary rst-submit"
            data-testid="record-start-submit"
            disabled={submitDisabled}
            aria-busy={submitting || undefined}
            onClick={() => void submit()}
            whileHover={reduceMotion || submitDisabled ? undefined : { y: -1 }}
            whileTap={reduceMotion || submitDisabled ? undefined : { scale: 0.98 }}
            transition={{ type: "spring", stiffness: 420, damping: 26 }}
          >
            {submitting ? (
              <LoaderCircle size={15} className="rec-spin" aria-hidden="true" />
            ) : (
              <span className="rst-submit-dot" aria-hidden="true" />
            )}
            <span>
              {submitting ? t("record.start.submitting") : t("record.start.submit")}
            </span>
          </motion.button>
        </div>
      </footer>
    </div>
  );
}

export default RecordStartWindow;
