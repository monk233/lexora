/* Translation service — local model panel (legacy web/settings.js:1039-1378,
 * 1393-1450, 4517-4612, 4789-4817).
 *
 * Owns local commands and view state; download progress comes from the
 * provider (`form.downloads`, merged window-wide from `download-progress`
 * events) and inline failures come from `form.localError` so they survive
 * switching away from this panel. `restart_local` flushes only the save queue
 * (already-enqueued patches such as the model selection) and never unrelated
 * text drafts.
 */
import { useRef, useState } from "react";
import { Switch } from "@rare-ui/core";
import { LoaderCircle } from "lucide-react";

import { InfoTip } from "@/components/ui/info-tip";
import {
  Field,
  InfoBadge,
  SegmentedControl,
  SelectControl,
  noticeText,
  type Tone,
} from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { isCancellation } from "@/lib/settings/downloads";
import { activeDownloadFor, formatBytes } from "@/lib/settings/format";
import { isQwen35 } from "@/lib/settings/skills";
import type { ApiResult, CatalogEntry, InlineMessage } from "@/lib/settings/types";

import { EngineRow } from "./EngineRow";
import { LocalModelList } from "./LocalModelList";
import { ModelCatalog } from "./ModelCatalog";

type LocalAction = "" | "start" | "stop" | "restart";
const MIN_LOADING_MS = 260;

async function keepLoadingVisible(startedAt: number) {
  const remaining = MIN_LOADING_MS - (performance.now() - startedAt);
  if (remaining > 0) {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, remaining);
    });
  }
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return error === undefined || error === null ? "" : String(error);
}

function resultNotice(
  result: ApiResult,
  fallbackKey: string
): InlineMessage {
  return {
    text: result.error ? String(result.error) : undefined,
    key: result.error ? undefined : fallbackKey,
    hint: result.hint ? String(result.hint) : undefined,
  };
}

function defaultError(text: string, fallbackKey: string): InlineMessage {
  return { text: text || undefined, key: text ? undefined : fallbackKey };
}

export function LocalPanel() {
  const form = useSettingsForm();
  const { t } = useI18n();
  const engine = form.state?.engine;
  const models = form.state?.models ?? [];
  const catalog: CatalogEntry[] = form.state?.catalog ?? [];
  const hardware = form.state?.hardwareRecommendation ?? {
    totalMemoryBytes: 0,
    cpuThreads: 0,
    gpuVramBytes: 0,
    gpuName: "",
    recommendedModelId: "",
    recommendedQuant: "",
    reason: "",
  };

  const selectedModel = form.settings?.provider.local.selectedModel ?? "";
  const keepRunning = form.settings?.provider.local.keepRunning === true;
  const device =
    form.settings?.provider.local.device === "gpu"
      ? ("gpu" as const)
      : ("cpu" as const);
  const lowResource = form.settings?.provider.local.lowResource !== false;
  const idleTimeout = String(form.settings?.provider.local.idleTimeoutMinutes ?? 5);
  const downloads = form.downloads;
  const engineDownload = activeDownloadFor(downloads, "engine");

  const [localBusy, setLocalBusy] = useState(false);
  const [localAction, setLocalAction] = useState<LocalAction>("");
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [removingFile, setRemovingFile] = useState<string | null>(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const busyRef = useRef(false);

  if (!engine) return <div data-testid="provider-local" />;

  const localError = form.localError;
  const setLocalError = form.setLocalError;

  const localState = engine.localState ?? "stopped";
  const starting = localState === "starting";
  const running = localState === "ready" || localState === "running";

  const markPending = (key: string, value: boolean) => {
    setPending((previous) => {
      if (value) return { ...previous, [key]: true };
      if (!(key in previous)) return previous;
      const next = { ...previous };
      delete next[key];
      return next;
    });
  };

  const handleDownloadEngine = async () => {
    if (pending.engine) return;
    markPending("engine", true);
    setLocalError(null);
    try {
      const result = await form.api.downloadEngine();
      if (!result.ok && !isCancellation(result.error)) {
        setLocalError(resultNotice(result, "settings.error.engineDownload"));
      }
    } catch (error) {
      setLocalError(defaultError(errorText(error), "settings.error.engineDownload"));
    } finally {
      markPending("engine", false);
    }
    await form.refresh();
  };

  const handleCancelDownload = async (id: string) => {
    try {
      await form.api.cancelDownload(id);
    } finally {
      await form.refresh();
    }
  };

  const handleDownloadModel = async (id: string) => {
    if (activeDownloadFor(downloads, id)) {
      form.notify("info", t("settings.toast.modelDownloading"));
      return;
    }
    if (pending[id]) return;
    markPending(id, true);
    setLocalError(null);
    try {
      const result = await form.api.downloadModel(id);
      if (!result.ok && !isCancellation(result.error)) {
        form.notify(
          "error",
          t("settings.toast.modelDownloadFailed", {
            error: result.error || t("settings.error.unknown"),
          })
        );
        setLocalError(resultNotice(result, "settings.error.modelDownload"));
      }
    } catch (error) {
      setLocalError(defaultError(errorText(error), "settings.error.modelDownload"));
    } finally {
      markPending(id, false);
    }
    await form.refresh();
  };

  const handleImportModel = async () => {
    setLocalError(null);
    try {
      const result = await form.api.importModel();
      if (!result.ok) {
        setLocalError(resultNotice(result, "settings.error.importModel"));
        return;
      }
      form.notify("success", t("settings.toast.modelImported"));
      await form.refresh();
    } catch (error) {
      setLocalError(defaultError(errorText(error), "settings.error.importModel"));
    }
  };

  const handleRemoveModel = async (file: string) => {
    if (removingFile) return;
    setRemovingFile(file);
    setLocalError(null);
    try {
      const result = await form.api.removeModel(file);
      await form.refresh();
      if (result.ok) {
        form.notify("success", t("settings.toast.modelDeleted"));
      } else {
        setLocalError(resultNotice(result, "settings.error.modelDelete"));
      }
    } catch (error) {
      setLocalError(defaultError(errorText(error), "settings.error.modelDelete"));
    } finally {
      setRemovingFile(null);
    }
  };

  const handleSelectModel = (catalogId: string) => {
    if (selectedModel === catalogId) return;
    form.save({ provider: { local: { selectedModel: catalogId } } });
    if (running || starting) {
      form.notify("info", t("settings.toast.modelSwitched"));
    }
  };

  const handleDeviceChange = (value: "cpu" | "gpu") => {
    if (value === device || engineDownload) return;
    if (running || starting) {
      form.notify("info", t("settings.toast.deviceSwitched"));
    }
    form.save({ provider: { local: { device: value } } });
  };

  const idleOptions = [0, 1, 5, 10, 30, 60].map((minutes) => ({
    value: String(minutes),
    label:
      minutes === 0
        ? t("settings.local.idle.never")
        : t("settings.local.idle.minutes", { minutes }),
  }));

  const runLocalAction = async (
    action: "start" | "stop",
    invoke: () => Promise<ApiResult>,
    fallbackKey: string
  ) => {
    if (busyRef.current) return;
    const startedAt = performance.now();
    busyRef.current = true;
    setLocalBusy(true);
    setLocalAction(action);
    setLocalError(null);
    try {
      const result = await invoke();
      await form.refresh();
      if (!result.ok) {
        setLocalError(resultNotice(result, fallbackKey));
      }
    } catch (error) {
      setLocalError(defaultError(errorText(error), fallbackKey));
    } finally {
      if (action === "stop") {
        await keepLoadingVisible(startedAt);
      }
      busyRef.current = false;
      setLocalBusy(false);
      setLocalAction("");
    }
  };

  const handleRestart = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setLocalBusy(true);
    setLocalAction("restart");
    setLocalError(null);
    try {
      /* Only the save queue: unrelated text drafts (e.g. an online API key
       * being typed) are deliberately left alone. */
      const flushed = await form.flushQueue();
      if (!flushed.ok) {
        setLocalError(
          flushed.error
            ? { text: flushed.error }
            : { key: "settings.error.restartLocal" }
        );
        return;
      }
      const result = await form.api.restartLocal();
      await form.refresh();
      if (!result.ok) {
        setLocalError(resultNotice(result, "settings.error.restartLocal"));
      }
    } catch (error) {
      setLocalError(defaultError(errorText(error), "settings.error.restartLocal"));
    } finally {
      busyRef.current = false;
      setLocalBusy(false);
      setLocalAction("");
    }
  };

  /* ---- Derived view state ---------------------------------------------- */

  let stateTone: Tone = "muted";
  let stateKey = "settings.engine.notStarted";
  if (starting) {
    stateTone = "warn";
    stateKey = "settings.status.starting";
  } else if (running) {
    stateTone = "ok";
    stateKey = "settings.status.running";
  } else if (localState === "error") {
    stateTone = "error";
    stateKey = "settings.status.startFailed";
  }

  let stateHintKey = "settings.hint.notStartedAuto";
  if (running) stateHintKey = "settings.hint.modelReady";
  else if (starting) stateHintKey = "settings.hint.modelLoading";
  else if (keepRunning) stateHintKey = "settings.hint.idleStopped";

  const hardwareParts: string[] = [];
  if (hardware.totalMemoryBytes) {
    hardwareParts.push(
      t("settings.hardware.memory", { size: formatBytes(hardware.totalMemoryBytes) })
    );
  }
  if (hardware.cpuThreads) {
    hardwareParts.push(t("settings.hardware.cpuThreads", { count: hardware.cpuThreads }));
  }
  if (hardware.gpuName) hardwareParts.push(String(hardware.gpuName));
  if (hardware.gpuVramBytes) {
    hardwareParts.push(
      t("settings.hardware.vram", { size: formatBytes(hardware.gpuVramBytes) })
    );
  }
  const hardwareSummary = hardwareParts.length
    ? hardwareParts.join(" · ")
    : t("settings.hardware.none");
  const hardwareReason = hardware.reason
    ? t("settings.hardware.recommendation", { reason: hardware.reason })
    : t("settings.hardware.recommendationFallback");

  const selectionInstalled = catalog.some(
    (entry) =>
      entry.id === selectedModel && isQwen35(entry.id) && entry.installed === true
  );

  const shownError: InlineMessage | null =
    localError ?? (engine.localError ? { text: engine.localError } : null);
  const engineBusy = localBusy || pending.engine === true;
  const stopping = localAction === "stop";
  const restarting = localAction === "restart";
  const startingPending =
    !running && (localAction === "start" || (starting && !stopping && !restarting));
  const restartingPending = restarting;
  const hideStart = running || stopping || restarting;
  const showRestart = (running || restarting) && !stopping;
  const showStop = running || stopping;
  const showStart = !hideStart;
  const booting = startingPending || restartingPending;
  const bootLabel = startingPending
    ? t("settings.local.bootStart")
    : t("settings.local.bootRestart");

  return (
    <div data-testid="provider-local" className="st-panel-stack">
      <Field
        label={t("settings.local.device")}
        hint={t("settings.local.deviceHint")}
      >
        <SegmentedControl
          id="local-device"
          value={device}
          options={[
            {
              value: "cpu",
              label: t("settings.local.deviceCpu"),
              id: "local-device-cpu",
              testId: "local-device-cpu",
              ariaLabel: t("settings.local.deviceCpu"),
            },
            {
              value: "gpu",
              label: t("settings.local.deviceGpu"),
              id: "local-device-gpu",
              testId: "local-device-gpu",
              ariaLabel: t("settings.local.deviceGpu"),
            },
          ]}
          onChange={(value) => handleDeviceChange(value)}
          ariaLabel={t("settings.local.device")}
          disabled={localBusy || starting || engineDownload !== undefined}
        />
      </Field>

      <EngineRow
        engine={engine}
        device={device}
        download={engineDownload}
        busy={engineBusy}
        onDownload={() => {
          void handleDownloadEngine();
        }}
        onCancel={() => {
          void handleCancelDownload("engine");
        }}
      />

      <Field
        label={t("settings.field.localModel")}
        hint={t("settings.hint.localModel")}
      >
        <div
          data-testid="local-hardware"
          aria-live="polite"
          className="st-hardware"
        >
          <p id="local-hardware-summary" data-testid="local-hardware-summary">
            {hardwareSummary}
          </p>
          <p
            id="local-hardware-reason"
            data-testid="local-hardware-reason"
            className="st-hint"
          >
            {hardwareReason}
          </p>
        </div>

        <LocalModelList
          models={models}
          catalog={catalog}
          selectedModel={selectedModel}
          recommendedModelId={hardware.recommendedModelId}
          removingFile={removingFile}
          onSelect={handleSelectModel}
          onRemove={(file) => {
            void handleRemoveModel(file);
          }}
        />

        <p id="local-models-hint" data-testid="local-models-hint" className="st-hint">
          {t(
            selectionInstalled
              ? "settings.hint.modelSelectionReady"
              : "settings.hint.modelSelectionMissing"
          )}
        </p>

        <ModelCatalog
          open={catalogOpen}
          catalog={catalog}
          downloads={downloads}
          recommendedModelId={hardware.recommendedModelId}
          isPending={(id) => pending[id] === true}
          onToggle={() => setCatalogOpen((open) => !open)}
          onDownload={(id) => {
            void handleDownloadModel(id);
          }}
          onCancel={(id) => {
            void handleCancelDownload(id);
          }}
          extraAction={
            <Button
              id="import-model"
              type="button"
              variant="outline"
              onClick={() => {
                void handleImportModel();
              }}
            >
              {t("settings.action.importModel")}
            </Button>
          }
        />
      </Field>

      <Field
        label={
          <span className="st-label-with-tip">
            <span>{t("settings.local.performanceMode")}</span>
            <InfoTip
              label={t("common.infoTip")}
              content={t("settings.local.performanceModeTip")}
              testId="local-performance-tip"
            />
          </span>
        }
        action={
          <Switch
            id="local-low-resource"
            data-testid="local-low-resource"
            size="sm"
            checked={lowResource}
            aria-label={t("settings.local.performanceMode")}
            onCheckedChange={(checked) => {
              form.save({
                provider: { local: { lowResource: checked === true } },
              });
            }}
          />
        }
      />

      <Field
        label={t("settings.local.idleTimeout")}
        htmlFor="local-idle-timeout"
        hint={t("settings.local.idleTimeoutHint")}
      >
        <div className="st-narrow">
          <SelectControl
            id="local-idle-timeout"
            value={idleTimeout}
            options={idleOptions}
            onChange={(value) => {
              form.save({
                provider: { local: { idleTimeoutMinutes: Number(value) } },
              });
            }}
            ariaLabel={t("settings.local.idleTimeout")}
            data-testid="local-idle-timeout"
          />
        </div>
      </Field>

      <Field label={t("settings.field.runtime")} hint={t("settings.hint.runtime")}>
        <div className="st-inline-row st-runtime-row">
          <InfoBadge id="local-state-badge" data-testid="local-state-badge" tone={stateTone}>
            {t(stateKey)}
          </InfoBadge>
          {showStart ? (
            <Button
              id="start-local"
              type="button"
              disabled={localBusy || starting}
              data-loading={startingPending ? "true" : undefined}
              aria-busy={startingPending || undefined}
              onClick={() => {
                void runLocalAction("start", () => form.api.startLocal(), "settings.error.startLocal");
              }}
            >
              {startingPending ? (
                <span className="st-btn-loading">
                  <LoaderCircle className="st-btn-spinner" size={14} aria-hidden="true" />
                  <span>{t("settings.status.starting")}</span>
                </span>
              ) : (
                t("settings.action.start")
              )}
            </Button>
          ) : null}
          {showRestart ? (
            <Button
              id="restart-local"
              type="button"
              variant="outline"
              disabled={localBusy || starting}
              data-loading={restartingPending ? "true" : undefined}
              aria-busy={restartingPending || undefined}
              onClick={() => {
                void handleRestart();
              }}
            >
              {restartingPending ? (
                <span className="st-btn-loading">
                  <LoaderCircle className="st-btn-spinner" size={14} aria-hidden="true" />
                  <span>{t("settings.status.restarting")}</span>
                </span>
              ) : (
                t("settings.action.restart")
              )}
            </Button>
          ) : null}
          {showStop ? (
            <Button
              id="stop-local"
              type="button"
              variant="outline"
              disabled={localBusy}
              data-loading={stopping ? "true" : undefined}
              aria-busy={stopping || undefined}
              onClick={() => {
                void runLocalAction("stop", () => form.api.stopLocal(), "settings.error.stopLocal");
              }}
            >
              {stopping ? (
                <span className="st-btn-loading">
                  <LoaderCircle className="st-btn-spinner" size={14} aria-hidden="true" />
                  <span>{t("settings.local.stopping")}</span>
                </span>
              ) : (
                t("settings.action.stop")
              )}
            </Button>
          ) : null}
        </div>

        {booting ? (
          <div
            className="st-boot-stage"
            data-mode={startingPending ? "start" : "restart"}
            data-testid="local-boot-stage"
            role="status"
            aria-live="polite"
          >
            <span className="st-boot-orbit" aria-hidden="true" />
            <span className="st-boot-label">{bootLabel}</span>
            <span className="st-boot-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </div>
        ) : null}

        <p id="local-state-hint" data-testid="local-state-hint" className="st-hint">
          {t(stateHintKey)}
        </p>

        <p
          id="local-error"
          data-testid="local-error"
          role="alert"
          className="st-error"
          hidden={!shownError}
          style={{ whiteSpace: "pre-line" }}
        >
          {shownError ? noticeText(t, shownError) : ""}
        </p>
      </Field>
    </div>
  );
}
