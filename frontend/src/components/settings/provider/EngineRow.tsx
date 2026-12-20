/* Engine status row of the local model panel (legacy `renderLocal` engine
 * header/progress, web/settings.js:1048-1065, 1110-1137).
 *
 * Read-only state line, download / cancel actions and the engine download
 * progress. Everything is driven by props; LocalPanel owns the commands.
 */
import { Button as RareButton } from "@rare-ui/core";

import { ProgressMeter, StatusDot, type Tone } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { engineProgressText } from "@/lib/settings/format";
import type { DownloadProgress, EngineStatus } from "@/lib/settings/types";

export interface EngineRowProps {
  engine: EngineStatus;
  device: "cpu" | "gpu";
  download?: DownloadProgress;
  busy: boolean;
  onDownload: () => void;
  onCancel: () => void;
}

export function EngineRow({
  engine,
  device,
  download,
  busy,
  onDownload,
  onCancel,
}: EngineRowProps) {
  const { t } = useI18n();
  const gpu = device === "gpu";
  const tone: Tone = engine.engineAvailable ? "ok" : "warn";

  let title = gpu ? t("settings.engine.gpuMissing") : t("settings.engine.missing");
  let sub = gpu ? t("settings.engine.gpuMissingSub") : t("settings.engine.missingSub");
  if (download) {
    title = t("settings.engine.downloading");
    sub = String(download.filename ?? "");
  } else if (engine.engineAvailable && engine.engineOutdated) {
    title = t("settings.engine.updateTitle");
    sub = t("settings.engine.updateSub", { size: gpu ? "30" : "26" });
  } else if (engine.engineAvailable) {
    title = gpu ? t("settings.engine.gpuInstalled") : t("settings.engine.installed");
    sub = gpu ? t("settings.engine.gpuInstalledSub") : t("settings.engine.installedSub");
  }

  return (
    <div data-testid="engine-row" className="st-engine">
      <div className="st-engine-main">
        <div className="st-engine-info">
          <span data-testid="engine-dot" data-tone={tone} className="st-engine-dot">
            <StatusDot tone={tone} />
          </span>
          <div className="st-engine-text">
            <span id="engine-title" data-testid="engine-title" className="st-engine-title">
              {title}
            </span>
            <span id="engine-sub" data-testid="engine-sub" className="st-engine-sub">
              {sub}
            </span>
          </div>
        </div>
        <div className="st-inline-row">
          {download ? (
            <Button
              id="cancel-engine-download"
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={onCancel}
            >
              {t("common.cancel")}
            </Button>
          ) : !engine.engineAvailable ? (
            <RareButton
              id="download-engine"
              hierarchy="secondary-gray"
              size="sm"
              disabled={busy}
              onClick={onDownload}
            >
              {gpu
                ? t("settings.action.downloadGpuEngine")
                : t("settings.action.downloadEngine")}
            </RareButton>
          ) : engine.engineOutdated ? (
            <RareButton
              id="download-engine"
              hierarchy="secondary-gray"
              size="sm"
              disabled={busy}
              onClick={onDownload}
            >
              {t("settings.action.updateEngine")}
            </RareButton>
          ) : null}
        </div>
      </div>
      {download ? (
        <div data-testid="engine-progress" className="st-progress-row">
          <ProgressMeter
            value={download.percent}
            ariaLabel={t("settings.engine.downloading")}
            fillTestId="engine-progress-fill"
            fillId="engine-progress-fill"
          />
          <span
            id="engine-progress-text"
            data-testid="engine-progress-text"
            className="st-progress-text"
          >
            {engineProgressText(download, t)}
          </span>
        </div>
      ) : null}
    </div>
  );
}
