/* One skill row: drag handle, icon, label/description, prompt/search/custom
 * actions and the enable switch. Disabled rows stay visible but are not
 * draggable. Custom rows are keyboard operable (Enter opens the editor, Delete
 * arms the two-step delete, Esc disarms it). */
import type { DragEvent, ReactNode } from "react";
import { GripVertical, Pencil, SlidersHorizontal, Trash2 } from "lucide-react";
import { Switch } from "@rare-ui/core";

import { useArmedConfirm } from "@/components/settings/useArmedConfirm";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface SkillRowProps {
  kind: "text" | "image";
  id: string;
  label: string;
  description?: string;
  /** SVG markup (from the bundled icon gallery). */
  iconSvg: string;
  enabled: boolean;
  custom: boolean;
  canDrag: boolean;
  dragging: boolean;
  dropBefore: boolean;
  dropAfter: boolean;
  onToggle: (enabled: boolean) => void;
  drag: {
    draggable: boolean;
    onDragStart: (event: DragEvent<HTMLElement>) => void;
    onDragOver: (event: DragEvent<HTMLElement>) => void;
    onDragLeave: () => void;
    onDrop: (event: DragEvent<HTMLElement>) => void;
    onDragEnd: () => void;
  };
  hasPrompt?: boolean;
  promptOpen?: boolean;
  onPromptToggle?: () => void;
  promptNode?: ReactNode;
  searchConfig?: { open: boolean; onToggle: () => void };
  onEdit?: () => void;
  onDelete?: () => void;
  editing?: boolean;
  badge?: ReactNode;
}

export function SkillRow({
  kind,
  id,
  label,
  description,
  iconSvg,
  enabled,
  custom,
  canDrag,
  dragging,
  dropBefore,
  dropAfter,
  onToggle,
  drag,
  hasPrompt = false,
  promptOpen = false,
  onPromptToggle,
  promptNode,
  searchConfig,
  onEdit,
  onDelete,
  editing = false,
  badge,
}: SkillRowProps) {
  const { t } = useI18n();
  const remove = useArmedConfirm(() => onDelete?.());

  const dragLabel = t(
    enabled ? "settings.aria.dragReorder" : "settings.aria.dragReorderDisabled"
  );
  const deleteLabel = remove.armed
    ? t("settings.action.confirmDeleteAgain")
    : t("settings.aria.deleteSkill", { name: label });

  const toggleAttrs =
    kind === "image"
      ? { "data-capture-toggle": id }
      : { "data-skill-toggle": id };

  return (
    <li
      data-skill={kind === "text" ? id : undefined}
      data-capture-skill={kind === "image" ? id : undefined}
      data-testid={`skill-row-${kind}-${id}`}
      data-disabled={enabled ? undefined : "true"}
      data-dragging={dragging ? "true" : undefined}
      data-drop={dropBefore ? "before" : dropAfter ? "after" : undefined}
      tabIndex={custom ? 0 : undefined}
      className={cn(
        "st-skill-item",
        !enabled && "is-disabled",
        dragging && "is-dragging",
        dropBefore && "is-drop-before",
        dropAfter && "is-drop-after"
      )}
      onKeyDown={(event) => {
        if (!custom) return;
        if (event.key === "Escape") {
          remove.cancel();
          return;
        }
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter") {
          event.preventDefault();
          onEdit?.();
          return;
        }
        if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          remove.arm();
        }
      }}
      {...drag}
    >
      <div className="st-skill-line">
        <span
          role="img"
          aria-label={dragLabel}
          title={dragLabel}
          data-testid={`skill-handle-${id}`}
          className={cn("st-skill-handle", canDrag && "can-drag")}
        >
          <GripVertical size={16} aria-hidden="true" />
        </span>

        <span
          aria-hidden="true"
          className="st-skill-icon"
          dangerouslySetInnerHTML={{ __html: iconSvg }}
        />

        <div className="st-skill-main">
          <div className="st-skill-name-row">
            <span className="st-skill-name">{label}</span>
            {badge}
          </div>
          {description ? <span className="st-skill-desc">{description}</span> : null}
        </div>

        <div className="st-skill-actions">
          {hasPrompt && onPromptToggle ? (
            <button
              type="button"
              className="st-icon-btn"
              data-prompt-toggle={kind === "text" ? id : undefined}
              data-capture-prompt-toggle={kind === "image" ? id : undefined}
              aria-label={t("settings.action.editPrompt")}
              aria-expanded={promptOpen}
              title={t("settings.action.editPrompt")}
              onClick={onPromptToggle}
            >
              <Pencil size={14} aria-hidden="true" />
            </button>
          ) : null}

          {searchConfig ? (
            <button
              type="button"
              className="st-icon-btn"
              data-search-config="1"
              aria-label={t("settings.action.configureSearch")}
              aria-expanded={searchConfig.open}
              title={t("settings.action.configureSearch")}
              onClick={searchConfig.onToggle}
            >
              <SlidersHorizontal size={14} aria-hidden="true" />
            </button>
          ) : null}

          {custom && onEdit ? (
            <button
              type="button"
              className="st-icon-btn"
              data-custom-edit={id}
              aria-label={t("settings.action.editSkill")}
              aria-expanded={editing}
              title={t("settings.action.editSkill")}
              onClick={onEdit}
            >
              <Pencil size={14} aria-hidden="true" />
            </button>
          ) : null}

          {custom && onDelete ? (
            <button
              type="button"
              className={cn("st-icon-btn st-icon-danger", remove.armed && "is-armed")}
              data-custom-delete={id}
              data-armed={remove.armed ? "1" : undefined}
              aria-label={deleteLabel}
              title={deleteLabel}
              onClick={remove.arm}
            >
              <Trash2 size={14} aria-hidden="true" />
            </button>
          ) : null}

          <Switch
            {...toggleAttrs}
            size="sm"
            checked={enabled}
            aria-label={t("settings.aria.enableSkill", { name: label })}
            onCheckedChange={(next) => onToggle(next === true)}
          />
        </div>
      </div>

      {promptOpen && promptNode ? (
        <div className="st-skill-prompt">{promptNode}</div>
      ) : null}
    </li>
  );
}
