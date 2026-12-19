/* Qwen3.5 model catalog (legacy `catalogRow` / `renderCatalog` /
 * `updateCatalogProgress`, web/settings.js:1209-1378).
 *
 * The toggle owns `aria-expanded`; the open panel lists the catalog entries.
 * While a task for the entry is active the download button and installed badge
 * are replaced by the live progress line; the cancel button only shows while
 * the task is actually downloading (not while verifying).
 */
import type { ReactNode } from "react";
import { Button as RareButton } from "@rare-ui/core";

import { InfoBadge, ProgressMeter } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import {
  activeDownloadFor,
  catalogProgressText,
  formatBytes,
  quantLabel,
} from "@/lib/settings/format";
import type { CatalogEntry, DownloadProgress } from "@/lib/settings/types";

export interface ModelCatalogProps {
  open: boolean;
  catalog: CatalogEntry[];
  downloads: DownloadProgress[];
  recommendedModelId: string;
  isPending: (id: string) => boolean;
  onToggle: () => void;
  onDownload: (id: string) => void;
  onCancel: (id: string) => void;
  /** Extra action rendered next to the catalog toggle (import GGUF). */
  extraAction?: ReactNode;
}

export function ModelCatalog({
  open,
  catalog,
  downloads,
  recommendedModelId,
  isPending,
  onToggle,
  onDownload,
  onCancel,
  extraAction,
}: ModelCatalogProps) {
  const { t } = useI18n();
  return (
    <div className="st-catalog-wrap">
      <div className="st-inline-row">
        <RareButton
          id="toggle-catalog"
          hierarchy="secondary-gray"
          size="sm"
          aria-expanded={open}
          onClick={onToggle}
        >
          {t(open ? "settings.action.collapseCatalog" : "settings.action.downloadModel")}
        </RareButton>
        {extraAction}
      </div>
      <div id="catalog" className="st-catalog" hidden={!open} data-testid="catalog-panel">
        <div className="st-catalog-head">
          <span className="st-catalog-title">{t("settings.catalog.title")}</span>
          <span className="st-catalog-sub">{t("settings.catalog.sub")}</span>
        </div>
        <ul id="catalog-list" data-testid="catalog-list" className="st-catalog-list">
          {catalog.map((entry) => {
            const download = activeDownloadFor(downloads, entry.id);
            const quant = quantLabel(entry.filename);
            const installed = entry.installed === true;
            const recommended = entry.id === recommendedModelId;
            return (
              <li
                key={entry.id}
                data-testid="catalog-row"
                data-catalog-id={entry.id}
                data-installed={installed ? "1" : "0"}
                className="st-catalog-row"
              >
                <div className="st-catalog-main">
                  <div className="st-catalog-name-row">
                    <span className="st-catalog-name">{entry.name || entry.id}</span>
                    {entry.vision ? (
                      <InfoBadge tone="muted">{t("settings.modelRole.builtin")}</InfoBadge>
                    ) : null}
                    {recommended ? (
                      <InfoBadge tone="ok" className="st-recommended">
                        {t("settings.badge.recommended")}
                      </InfoBadge>
                    ) : null}
                  </div>
                  {entry.description ? (
                    <p className="st-catalog-desc">{entry.description}</p>
                  ) : null}
                  <div className="st-meta-row">
                    <span className="st-meta-pill">{formatBytes(entry.sizeBytes)}</span>
                    {quant ? <span className="st-meta-pill">{quant}</span> : null}
                    {entry.license ? <span className="st-meta-pill">{entry.license}</span> : null}
                    {entry.languages ? (
                      <span className="st-meta-pill">{entry.languages}</span>
                    ) : null}
                  </div>
                </div>

                <div className="st-catalog-action">
                  {download ? (
                    <>
                      <div className="st-progress-row st-catalog-progress">
                        <ProgressMeter
                          value={download.percent}
                          ariaLabel={entry.name || entry.id}
                          fillTestId="catalog-progress-fill"
                          fillId="catalog-progress-fill"
                        />
                        <span
                          data-testid="catalog-progress-text"
                          title={String(download.filename ?? "")}
                          className="st-progress-text"
                        >
                          {catalogProgressText(download, t)}
                        </span>
                      </div>
                      {download.status === "downloading" ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-catalog-cancel={entry.id}
                          onClick={() => onCancel(entry.id)}
                        >
                          {t("common.cancel")}
                        </Button>
                      ) : null}
                    </>
                  ) : installed ? (
                    <InfoBadge tone="ok" data-catalog-installed={entry.id}>
                      {t("settings.badge.installed")}
                    </InfoBadge>
                  ) : (
                    <RareButton
                      type="button"
                      hierarchy="secondary-gray"
                      size="sm"
                      data-catalog-download={entry.id}
                      disabled={isPending(entry.id)}
                      onClick={() => onDownload(entry.id)}
                    >
                      {t("settings.action.download")}
                    </RareButton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
