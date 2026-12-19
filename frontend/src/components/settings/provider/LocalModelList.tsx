/* Installed local model list (legacy `localModelRow`, web/settings.js:858-934).
 *
 * Qwen3.5 rows expose the select / selected / "complete the download first"
 * button; the manual selection is the only local model choice. Other local
 * GGUF files (`catalogId === ""`) expose a two-step armed delete button.
 */
import { Button as RareButton } from "@rare-ui/core";

import { InfoBadge } from "@/components/settings/ui";
import { useArmedConfirm } from "@/components/settings/useArmedConfirm";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { isQwen35 } from "@/lib/settings/skills";
import { formatBytes } from "@/lib/settings/format";
import type { CatalogEntry, ModelInfo } from "@/lib/settings/types";
import { cn } from "@/lib/utils";

export interface LocalModelListProps {
  models: ModelInfo[];
  catalog: CatalogEntry[];
  selectedModel: string;
  recommendedModelId: string;
  removingFile: string | null;
  onSelect: (catalogId: string) => void;
  onRemove: (file: string) => void;
}

export function LocalModelList({
  models,
  catalog,
  selectedModel,
  recommendedModelId,
  removingFile,
  onSelect,
  onRemove,
}: LocalModelListProps) {
  if (!models.length) return null;
  return (
    <div id="local-models" data-testid="local-models" className="st-model-list">
      {models.map((model) => {
        const catalogId = model.catalogId ?? "";
        const entry = catalog.find((item) => item.id === catalogId);
        return (
          <LocalModelRow
            key={model.file}
            model={model}
            installed={!!entry && entry.installed === true}
            selectedModel={selectedModel}
            recommended={catalogId === recommendedModelId}
            removing={removingFile === model.file}
            onSelect={onSelect}
            onRemove={onRemove}
          />
        );
      })}
    </div>
  );
}

interface LocalModelRowProps {
  model: ModelInfo;
  installed: boolean;
  selectedModel: string;
  recommended: boolean;
  removing: boolean;
  onSelect: (catalogId: string) => void;
  onRemove: (file: string) => void;
}

function LocalModelRow({
  model,
  installed,
  selectedModel,
  recommended,
  removing,
  onSelect,
  onRemove,
}: LocalModelRowProps) {
  const { t } = useI18n();
  const catalogId = model.catalogId ?? "";
  const builtin = isQwen35(catalogId);
  const selectable = builtin && installed;
  const selected = selectable && selectedModel === catalogId;
  const name = model.name || model.file || t("settings.model.unnamed");
  const confirmDelete = useArmedConfirm(() => onRemove(model.file));

  return (
    <div
      data-testid="local-model-row"
      data-file={model.file}
      data-catalog-id={catalogId}
      data-selected={selected ? "true" : undefined}
      className={cn("st-model-row", selected && "is-selected")}
    >
      <div className="st-model-main">
        <span className="st-model-name">{name}</span>
        <div className="st-meta-row">
          <InfoBadge tone={builtin ? "accent" : "muted"}>
            {t(builtin ? "settings.modelRole.builtin" : "settings.modelRole.other")}
          </InfoBadge>
          <span className="st-meta-text">{formatBytes(model.sizeBytes)}</span>
          {recommended ? (
            <InfoBadge tone="ok" data-testid="recommended-badge">
              {t("settings.badge.recommended")}
            </InfoBadge>
          ) : null}
        </div>
      </div>

      {builtin ? (
        <RareButton
          type="button"
          hierarchy={selected ? "primary" : "secondary-gray"}
          size="sm"
          data-testid="local-model-select"
          aria-pressed={selected}
          disabled={!selectable}
          aria-label={t(
            selected ? "settings.aria.currentModel" : "settings.aria.selectModel",
            { name }
          )}
          onClick={() => {
            if (selected) return;
            onSelect(catalogId);
          }}
        >
          {selected
            ? t("settings.action.selected")
            : selectable
              ? t("settings.action.select")
              : t("settings.action.completeDownload")}
        </RareButton>
      ) : null}

      {catalogId === "" ? (
        <Button
          type="button"
          size="sm"
          variant="destructive"
          data-testid="local-model-delete"
          data-armed={confirmDelete.armed ? "1" : undefined}
          disabled={removing}
          aria-label={t("settings.aria.deleteModel", { name })}
          onClick={confirmDelete.arm}
        >
          {confirmDelete.armed
            ? t("settings.action.confirmDelete")
            : t("settings.action.delete")}
        </Button>
      ) : null}
    </div>
  );
}
