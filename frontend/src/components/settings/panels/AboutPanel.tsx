/* About & updates panel (legacy renderAbout / update state machine,
 * web/settings.js:3966-4389, 5088-5105; updater contract §6.4).
 *
 * Build info, folders, repository link and the six-state update widget
 * (idle / checking / latest / available / downloading / ready / error).
 * Release notes are rendered through the sanitized Markdown renderer; link
 * clicks leave via `open_external`. Background `update-available` and
 * `update-progress` events are subscribed from mount, so they are not lost
 * while another panel is active (all panels stay mounted).
 */
import { useEffect, useRef, useState } from "react";

import {
  PanelCard,
  ProgressMeter,
  SegmentedControl,
  clampPercent,
} from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n, type TranslateFunction } from "@/lib/i18n";
import { renderMarkdown } from "@/lib/markdown";
import { formatBytes } from "@/lib/settings/format";
import type {
  AppInfo,
  ApiResult,
  EngineStatus,
  ModelInfo,
  UpdateChannelSetting,
  UpdateCheckResult,
} from "@/lib/settings/types";
import { cn } from "@/lib/utils";

export type UpdatePhase =
  | "idle"
  | "checking"
  | "latest"
  | "available"
  | "downloading"
  | "ready"
  | "error";

const NOTES_CLAMP_CHARS = 240;

export function formatUpdateTime(value: string | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = (number: number) => (number < 10 ? `0${number}` : String(number));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

/** Legacy `updateNotesText`: normalize CRLF and decode literal `\n` escapes
 * only when the payload has no real newlines (some release payloads). */
export function updateNotesText(raw: string | undefined): string {
  let notes = typeof raw === "string" ? raw : "";
  notes = notes.replace(/\r\n/g, "\n");
  if (notes.indexOf("\n") < 0 && notes.indexOf("\\n") >= 0) {
    notes = notes.replace(/\\r\\n|\\n|\\r/g, "\n");
  }
  return notes.trim();
}

/** Legacy `LP.platformLabel`. */
export function platformLabel(app: AppInfo | undefined, t: TranslateFunction): string {
  if (!app) return "—";
  const name =
    app.platform === "windows"
      ? t("about.platform.windows")
      : app.platform
        ? String(app.platform)
        : t("about.platform.unknown");
  if (app.portable) return `${name} · ${t("about.platform.portable")}`;
  if (app.packaged) return `${name} · ${t("about.platform.installed")}`;
  return `${name} · ${t("about.platform.dev")}`;
}

/** Legacy about-engine summary line. */
export function engineSummary(engine: EngineStatus | undefined, t: TranslateFunction): string {
  if (!engine) return "—";
  const parts: string[] = [];
  parts.push(t(engine.engineAvailable ? "settings.about.engineInstalled" : "settings.about.engineMissing"));
  if (engine.mode === "local") {
    parts.push(
      engine.localState === "ready"
        ? t("settings.about.localRunning")
        : engine.localState === "starting"
          ? t("settings.about.localStarting")
          : t("settings.about.localStopped")
    );
  } else {
    parts.push(t(engine.ready ? "settings.about.onlineReady" : "settings.about.onlineNotReady"));
  }
  return parts.join(" · ");
}

export function modelsSummary(
  models: ModelInfo[],
  engine: EngineStatus | undefined,
  t: TranslateFunction
): string {
  if (!models.length) return t("settings.about.modelsNone");
  return t("settings.about.modelsCount", {
    count: models.length,
    name: engine?.localModelName || models[0].name || models[0].file,
  });
}

export function AboutPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const app = form.state?.app;
  const engine = form.state?.engine;
  const models = form.state?.models ?? [];
  const version = app?.version || "";
  const repoUrl = app?.repoUrl || "https://github.com/monk233/lexora";
  const updateChannel: UpdateChannelSetting =
    form.settings?.app?.updateChannel === "preview" ? "preview" : "stable";
  const updateChannelRef = useRef(updateChannel);
  updateChannelRef.current = updateChannel;

  const [phase, setPhase] = useState<UpdatePhase>("idle");
  const [info, setInfo] = useState<UpdateCheckResult | null>(null);
  const [errorKey, setErrorKey] = useState("settings.error.checkUpdate");
  const [errorText, setErrorText] = useState("");
  const [errorHint, setErrorHint] = useState("");
  const [progressPercent, setProgressPercent] = useState(0);
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [busyChecking, setBusyChecking] = useState(false);
  const [busyInstalling, setBusyInstalling] = useState(false);

  const phaseRef = useRef<UpdatePhase>(phase);
  phaseRef.current = phase;
  const checkingRef = useRef(false);
  const installingRef = useRef(false);
  const infoRef = useRef<UpdateCheckResult | null>(info);
  infoRef.current = info;

  /* Live progress/availability events; subscribed from mount. */
  useEffect(() => {
    const api = form.api;
    const offProgress = api.onUpdateProgress((progress) => {
      if (!progress || typeof progress !== "object") return;
      if (
        phaseRef.current !== "downloading" &&
        phaseRef.current !== "ready" &&
        !installingRef.current
      ) {
        return;
      }
      let percent = Number(progress.percent);
      if (!Number.isFinite(percent) && Number(progress.total) > 0) {
        percent = (Number(progress.received) / Number(progress.total)) * 100;
      }
      if (Number.isFinite(percent)) setProgressPercent(percent);
      if (progress.status === "ready") {
        setPhase("ready");
        setProgressPercent(100);
      } else if (progress.status === "downloading") {
        setPhase("downloading");
      }
    });
    const offAvailable = api.onUpdateAvailable((nextInfo) => {
      if (!nextInfo || (nextInfo as { ok?: boolean }).ok === false) return;
      /* Auto-check events are tagged with their channel; ignore a stale event
       * produced for the channel the user just switched away from. */
      if (nextInfo.channel && nextInfo.channel !== updateChannelRef.current) return;
      /* Never overwrite an install that is already downloading/replacing the exe. */
      if (
        installingRef.current ||
        phaseRef.current === "downloading" ||
        phaseRef.current === "ready"
      ) {
        return;
      }
      setInfo(nextInfo);
      setNotesExpanded(false);
      setPhase(nextInfo.hasUpdate ? "available" : "latest");
    });
    return () => {
      try {
        offProgress();
      } catch {
        /* already disposed */
      }
      try {
        offAvailable();
      } catch {
        /* already disposed */
      }
    };
  }, [form.api]);

  const openExternal = async (url: string) => {
    if (!form.api.live) {
      form.notify("info", t("settings.toast.previewNoExternal"));
      return;
    }
    try {
      await form.api.openExternal(url);
    } catch {
      /* fire-and-forget like the legacy bridge */
    }
  };

  const openDataDir = async () => {
    if (!form.api.live) {
      form.notify("info", t("settings.toast.previewNoOpenDir"));
      return;
    }
    let result: ApiResult;
    try {
      result = await form.api.openDir("data");
    } catch (error) {
      result = { ok: false, error: String(error) };
    }
    if (!result || result.ok === false) {
      form.notify("error", (result && result.error) || t("settings.error.openDir"));
    }
  };

  const checkForUpdates = async (automatic = false) => {
    if (!form.api || typeof form.api.checkUpdate !== "function") {
      if (!automatic) form.notify("error", t("settings.toast.checkUnsupported"));
      return;
    }
    if (checkingRef.current || installingRef.current) return;
    const currentPhase = phaseRef.current;
    if (currentPhase === "downloading" || currentPhase === "ready") return;
    if (automatic && currentPhase === "available" && infoRef.current?.hasUpdate) return;
    checkingRef.current = true;
    setBusyChecking(true);
    setInfo(null);
    setErrorKey("settings.error.checkUpdate");
    setErrorText("");
    setErrorHint("");
    setNotesExpanded(false);
    setPhase("checking");
    /* A channel toggle saves immediately; wait for the queued patch before
     * asking the backend to check, so the request always uses the new channel. */
    try {
      await form.flushQueue();
    } catch {
      /* A failed save rolls back through the normal form error path. */
    }
    let result: UpdateCheckResult;
    try {
      result = await form.api.checkUpdate();
    } catch (error) {
      result = { ok: false, error: String(error) };
    }
    checkingRef.current = false;
    setBusyChecking(false);
    if (!result || result.ok === false) {
      if (automatic) {
        setPhase("idle");
      } else {
        setPhase("error");
        setErrorKey("settings.error.checkUpdate");
        setErrorText((result && result.error) || "");
        setErrorHint((result && result.hint) || "");
      }
      return;
    }
    setInfo(result);
    setNotesExpanded(false);
    setPhase(result.hasUpdate ? "available" : "latest");
    if (
      result.hasUpdate &&
      result.latestVersion &&
      typeof form.api.notifyUpdateAvailable === "function"
    ) {
      try {
        void Promise.resolve(
          form.api.notifyUpdateAvailable(String(result.latestVersion))
        ).catch(() => undefined);
      } catch {
        /* the update card remains available if the native notification fails */
      }
    }
  };

  const installAppUpdate = async () => {
    if (!form.api || typeof form.api.installUpdate !== "function") {
      form.notify("error", t("settings.toast.installUnsupported"));
      return;
    }
    if (
      installingRef.current ||
      phaseRef.current === "downloading" ||
      phaseRef.current === "ready"
    ) {
      return;
    }
    installingRef.current = true;
    setBusyInstalling(true);
    setProgressPercent(0);
    setErrorKey("");
    setErrorText("");
    setErrorHint("");
    setPhase("downloading");
    let result: ApiResult;
    try {
      result = await form.api.installUpdate();
    } catch (error) {
      result = { ok: false, error: String(error) };
    }
    installingRef.current = false;
    setBusyInstalling(false);
    if (!result || result.ok === false) {
      setPhase("error");
      setErrorKey("settings.error.updateDownload");
      setErrorText((result && result.error) || "");
      setErrorHint((result && result.hint) || "");
      return;
    }
    setProgressPercent(100);
    setPhase("ready");
    form.notify("success", t("settings.toast.updateReady"));
  };

  const dismissUpdate = () => {
    if (phaseRef.current === "downloading" || phaseRef.current === "ready") return;
    setPhase("idle");
    setInfo(null);
    setNotesExpanded(false);
  };

  const changeUpdateChannel = (next: UpdateChannelSetting) => {
    if (next === updateChannel) return;
    if (
      checkingRef.current ||
      installingRef.current ||
      phaseRef.current === "checking" ||
      phaseRef.current === "downloading" ||
      phaseRef.current === "ready"
    ) {
      return;
    }
    form.save({ app: { updateChannel: next } });
    setPhase("idle");
    setInfo(null);
    setNotesExpanded(false);
    setErrorKey("settings.error.checkUpdate");
    setErrorText("");
    setErrorHint("");
  };

  const toggleUpdateNotes = () => {
    setNotesExpanded((previous) => !previous);
  };

  /* ---- Derived strings -------------------------------------------------- */

  const notes = updateNotesText(info?.notes);
  const showNotes = phase === "available" && notes.length > 0;
  const showNotesToggle = showNotes && (notesExpanded || notes.length > NOTES_CLAMP_CHARS);
  const timeText = formatUpdateTime(info?.publishedAt);
  const sizeText = info?.sizeBytes ? formatBytes(info.sizeBytes) : "";
  const showMeta = phase === "available" && Boolean(timeText || sizeText);

  let message = "";
  if (phase === "checking") message = t("settings.status.checkingUpdate");
  else if (phase === "latest") {
    const latest = info?.latestVersion || version;
    message = latest
      ? t("settings.update.latest", { version: latest })
      : t("settings.update.latestNoVersion");
  } else if (phase === "available") {
    const targetVersion = info?.latestVersion || "";
    const currentVersion = info?.currentVersion || version;
    const versionKey = targetVersion
      ? currentVersion
        ? "settings.update.available"
        : "settings.update.availableNoCurrent"
      : "settings.update.availableNoVersion";
    message = t(versionKey, { version: targetVersion, current: currentVersion });
  } else if (phase === "downloading") message = t("settings.update.downloading");
  else if (phase === "ready") message = t("settings.update.ready");
  else if (phase === "error") message = t(errorKey || "settings.error.checkUpdate");

  let checkLabel = t("settings.action.checkUpdate");
  if (phase === "checking") checkLabel = t("settings.action.checking");
  else if (phase === "downloading") checkLabel = t("settings.action.updating");
  else if (phase === "ready") checkLabel = t("settings.action.restartingSoon");
  else if (phase === "available" || phase === "latest" || phase === "error") {
    checkLabel = t("settings.action.recheck");
  }
  const checkDisabled =
    busyChecking ||
    phase === "checking" ||
    phase === "downloading" ||
    phase === "ready" ||
    busyInstalling;
  const channelDisabled =
    busyChecking ||
    phase === "checking" ||
    phase === "downloading" ||
    phase === "ready" ||
    busyInstalling;

  const progressRounded = Math.round(clampPercent(progressPercent));
  const noteErrorText = [
    errorText || t("settings.error.unknown"),
    errorHint || "",
  ]
    .filter(Boolean)
    .join("\n");

  const currentHint = version
    ? t("settings.update.versionHint", { version })
    : t("settings.update.versionHintUnknown");

  if (!app) return null;

  return (
    <div className="st-panel" data-panel="about" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard>
        <dl className="st-about-grid">
          <div>
            <dt>{t("settings.about.version")}</dt>
            <dd id="about-version" data-testid="about-version">
              {version ? `v${version}` : "—"}
            </dd>
          </div>
          <div>
            <dt>{t("settings.about.platform")}</dt>
            <dd id="about-platform" data-testid="about-platform">
              {platformLabel(app, t)}
            </dd>
          </div>
          <div>
            <dt>{t("settings.about.license")}</dt>
            <dd id="about-license" data-testid="about-license">
              {app.license || "MITNC-1.0"}
            </dd>
          </div>
          <div>
            <dt>{t("settings.about.engine")}</dt>
            <dd id="about-engine" data-testid="about-engine">
              {engineSummary(engine, t)}
            </dd>
          </div>
          <div className="st-about-wide">
            <dt>{t("settings.about.dataDir")}</dt>
            <dd>
              <code id="about-data-dir" >
                {app.dataDir || "—"}
              </code>
              <Button
                id="open-data-dir"
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void openDataDir();
                }}
              >
                {t("settings.action.open")}
              </Button>
            </dd>
          </div>
          <div className="st-about-wide">
            <dt>{t("settings.about.localModels")}</dt>
            <dd id="about-models" data-testid="about-models">
              {modelsSummary(models, engine, t)}
            </dd>
          </div>
        </dl>

        <div className="st-about-links">
          <Button
            id="open-repo"
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void openExternal(repoUrl);
            }}
          >
            {t("settings.action.githubRepo")}
          </Button>
          <span className="st-about-url">github.com/monk233/lexora</span>
          <span aria-hidden="true" className="st-about-sep">
            ·
          </span>
          <Button
            id="open-rare-ui"
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void openExternal("https://rareui.com");
            }}
          >
            {t("settings.action.rareUi")}
          </Button>
          <span className="st-about-url">rareui.com</span>
          <span aria-hidden="true" className="st-about-sep">
            ·
          </span>
          <span className="st-about-url">MIT + NO CLAUDE License (MITNC-1.0)</span>
        </div>
      </PanelCard>

      <PanelCard
        
        action={
          <Button
            id="check-update"
            type="button"
            variant="outline"
            size="sm"
            disabled={checkDisabled}
            onClick={() => {
              void checkForUpdates(false);
            }}
          >
            {checkLabel}
          </Button>
        }
      >
        <div className="st-update-channel">
          <div className="st-update-channel-copy">
            <span className="st-update-channel-label">{t("settings.update.channel")}</span>
            <p id="update-channel-hint" className="st-hint">
              {t("settings.update.channelHint")}
            </p>
          </div>
          <SegmentedControl<UpdateChannelSetting>
            id="update-channel"
            ariaLabel={t("settings.update.channel")}
            value={updateChannel}
            disabled={channelDisabled}
            onChange={changeUpdateChannel}
            options={[
              {
                value: "stable",
                label: t("settings.update.channelStable"),
                id: "update-channel-stable",
                testId: "update-channel-stable",
                data: { "data-channel": "stable" },
              },
              {
                value: "preview",
                label: t("settings.update.channelPreview"),
                id: "update-channel-preview",
                testId: "update-channel-preview",
                data: { "data-channel": "preview" },
              },
            ]}
          />
        </div>

        <p id="update-current-hint" className="st-hint">
          {currentHint}
        </p>

        <div
          id="update-status"
          data-testid="update-status"
          data-state={phase}
          aria-live="polite"
          hidden={phase === "idle"}
          className="st-update-status"
        >
          <p id="update-message" data-testid="update-message" className="st-update-message">
            {message}
          </p>

          {showNotes ? (
            <div id="update-notes" className="st-update-notes">
              <div
                id="update-notes-text"
                data-testid="update-notes-text"
                className={cn("st-notes-text markdown", !notesExpanded && "is-clamped")}
                onClick={(event) => {
                  const target = event.target as HTMLElement | null;
                  const anchor = target && target.closest ? target.closest("a") : null;
                  if (!anchor) return;
                  const href = String(anchor.getAttribute("href") || "");
                  if (!/^https?:\/\//i.test(href)) return;
                  event.preventDefault();
                  void openExternal(href);
                }}
                dangerouslySetInnerHTML={{ __html: renderMarkdown(notes) }}
              />
              {showNotesToggle ? (
                <Button
                  id="toggle-update-notes"
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-expanded={notesExpanded}
                  className="st-notes-toggle"
                  onClick={toggleUpdateNotes}
                >
                  {t(notesExpanded ? "settings.action.collapse" : "settings.action.expandNotes")}
                </Button>
              ) : null}
            </div>
          ) : null}

          {showMeta ? (
            <div id="update-meta" className="st-update-meta" >
              <span id="update-time" data-testid="update-time" className="st-meta-pill">
                {timeText}
              </span>
              <span id="update-size" data-testid="update-size" className="st-meta-pill">
                {sizeText}
              </span>
            </div>
          ) : null}

          {phase === "downloading" || phase === "ready" ? (
            <div id="update-progress" className="st-progress-row">
              <ProgressMeter
                value={progressRounded}
                ariaLabel={t("settings.update.downloading")}
                fillTestId="update-progress-fill"
                fillId="update-progress-fill"
              />
              <span id="update-progress-text" className="st-progress-text">
                {progressRounded}%
              </span>
            </div>
          ) : null}

          {phase === "available" ? (
            <div id="update-actions" className="st-inline-row">
              <Button
                id="install-update"
                type="button"
                size="sm"
                onClick={() => {
                  void installAppUpdate();
                }}
              >
                {t("settings.action.installUpdate")}
              </Button>
              <Button
                id="dismiss-update"
                type="button"
                size="sm"
                variant="ghost"
                onClick={dismissUpdate}
              >
                {t("settings.action.later")}
              </Button>
            </div>
          ) : null}

          <p
            id="update-error"
            data-testid="update-error"
            role="alert"
            className="st-error"
            hidden={phase !== "error"}
            style={{ whiteSpace: "pre-line" }}
          >
            {phase === "error" ? noteErrorText : ""}
          </p>
        </div>
      </PanelCard>
    </div>
  );
}
