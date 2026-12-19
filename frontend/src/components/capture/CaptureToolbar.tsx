/* Floating action bar for the capture overlay (contract §10.2 / §11.2).
 *
 * Configurable buttons (`pin`, drawing tools, built-in image actions, custom
 * image skills, `longshot`) are rendered from `picker.captureSkills` in order
 * with group separators. Undo / redo / cancel / confirm are fixed at the end;
 * confirm is the right-most, green button that copies and exits.
 *
 * All legacy ids and data attributes are kept so the existing Appium/CDP
 * selectors continue to find the same controls.
 */
import type { ReactNode, RefObject } from "react";
import {
  ArrowUpRight,
  Check,
  Grid2X2,
  Hash,
  Languages,
  PenLine,
  Pin,
  Redo2,
  ScanText,
  ScrollText,
  Sparkles,
  Square,
  Type,
  Undo2,
  X,
} from "lucide-react";

import type { AnnotationHistoryState, AnnotationTool } from "@/lib/annotation-editor";
import {
  ANNOTATION_TOOLS,
  configGroup,
  toolbarDisabledState,
  toolbarEntries,
} from "@/lib/capture/model";
import type { CaptureSnapshot } from "@/hooks/useCaptureSession";
import { customSkillIconSvg } from "@/lib/capture/skillIcons";
import type { TranslateFunction } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const ICON_PROPS = { size: 15, strokeWidth: 1.9, "aria-hidden": true } as const;

function BuiltinIcon({ id }: { id: string }) {
  switch (id) {
    case "pin":
      return <Pin {...ICON_PROPS} />;
    case "shape":
      return <Square {...ICON_PROPS} />;
    case "arrow":
      return <ArrowUpRight {...ICON_PROPS} />;
    case "pen":
      return <PenLine {...ICON_PROPS} />;
    case "text":
      return <Type {...ICON_PROPS} />;
    case "number":
      return <Hash {...ICON_PROPS} />;
    case "mosaic":
      return <Grid2X2 {...ICON_PROPS} />;
    case "ocr":
      return <ScanText {...ICON_PROPS} />;
    case "translate":
      return <Languages {...ICON_PROPS} />;
    case "explain":
      return <Sparkles {...ICON_PROPS} />;
    case "longshot":
      return <ScrollText {...ICON_PROPS} />;
    default:
      return <Sparkles {...ICON_PROPS} />;
  }
}

function toolLabelKey(id: string): string {
  return `capture.${id}`;
}

export interface CaptureToolbarProps {
  snapshot: CaptureSnapshot;
  history: AnnotationHistoryState;
  t: TranslateFunction;
  barRef: RefObject<HTMLDivElement>;
  /** Hidden while the selection is dragged / the overlay is not owner / live longshot. */
  visible: boolean;
  onAction(action: string, skillId?: string): void;
  onSelectTool(tool: AnnotationTool): void;
  onPreset(): void;
}

export function CaptureToolbar({
  snapshot,
  history,
  t,
  barRef,
  visible,
  onAction,
  onSelectTool,
  onPreset,
}: CaptureToolbarProps) {
  const disabled = toolbarDisabledState({
    busy: snapshot.busy,
    longshotActive: snapshot.longshotActive,
    crossScreen: snapshot.crossScreen,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
  });
  const preset = snapshot.preset;
  const presetId = preset && preset.skillId ? preset.skillId : "";
  const presetVisible = !!presetId;
  const presetLabel = preset && preset.skillId ? preset.label || t("capture.imageSkill") : t("capture.imageSkill");
  const entries = toolbarEntries(snapshot.captureSkills, presetId, snapshot.customSkills);

  const nodes: ReactNode[] = [];
  let previousGroup: string | null = null;
  for (const entry of entries) {
    const group = configGroup(entry);
    if (previousGroup !== null && previousGroup !== group) {
      nodes.push(
        <span
          key={`sep-${entry}`}
          className="capture-bar-sep bar-sep capture-bar-items-sep"
          aria-hidden="true"
        />
      );
    }
    previousGroup = group;
    const custom = snapshot.customSkills ? snapshot.customSkills[entry] : undefined;
    if (custom) {
      nodes.push(
        <button
          key={entry}
          type="button"
          className="capture-tool capture-tool-btn capture-tool-custom tool-btn"
          data-action="custom"
          data-skill-id={custom.id}
          data-testid={`capture-custom-${custom.id}`}
          title={custom.label}
          aria-label={custom.label}
          disabled={disabled.actions}
          onClick={() => onAction("custom", custom.id)}
        >
          <span
            className="capture-tool-icon capture-skill-svg"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: customSkillIconSvg(custom.icon) }}
          />
          <span className="label capture-tool-label">{custom.label}</span>
        </button>
      );
      continue;
    }
    if ((ANNOTATION_TOOLS as readonly string[]).includes(entry)) {
      const active = snapshot.tool === entry;
      const label = t(toolLabelKey(entry));
      const crossTitle = t("capture.crossScreenAnnotate");
      nodes.push(
        <span
          key={`tool-${entry}`}
          className="capture-tool-split"
          data-tool-split={entry === "shape" ? "shape" : undefined}
        >
          <button
            type="button"
            id={`capture-tool-${entry}`}
            data-testid={`capture-tool-${entry}`}
            data-tool={entry}
            className={cn(
              "capture-tool capture-tool-btn capture-tool-draw tool-btn capture-tool",
              active && "is-active"
            )}
            aria-pressed={active}
            aria-label={label}
            title={disabled.tools && snapshot.crossScreen ? crossTitle : label}
            disabled={disabled.tools}
            onClick={() => onSelectTool(entry as AnnotationTool)}
          >
            <span className="capture-tool-icon" aria-hidden="true">
              <BuiltinIcon id={entry} />
            </span>
            <span className="label capture-tool-label">{label}</span>
          </button>
        </span>
      );
      continue;
    }
    if (entry === "pin") {
      nodes.push(
        <button
          key="pin"
          type="button"
          id="capture-pin"
          data-testid="capture-action-pin"
          data-action="pin"
          className="capture-tool capture-tool-btn tool-btn"
          title={t("capture.pin")}
          aria-label={t("capture.pin")}
          disabled={disabled.actions}
          onClick={() => onAction("pin")}
        >
          <span className="capture-tool-icon" aria-hidden="true">
            <BuiltinIcon id="pin" />
          </span>
          <span className="label capture-tool-label">{t("capture.pin")}</span>
        </button>
      );
      continue;
    }
    if (entry === "longshot") {
      const cross = snapshot.crossScreen;
      nodes.push(
        <button
          key="longshot"
          type="button"
          id="capture-longshot"
          data-testid="capture-action-longshot"
          data-action="longshot"
          className="capture-tool capture-tool-btn tool-btn"
          title={cross ? t("capture.crossScreenLongshot") : t("capture.longshot")}
          aria-label={t("capture.longshot")}
          disabled={disabled.longshot || disabled.actions}
          onClick={() => onAction("longshot")}
        >
          <span className="capture-tool-icon" aria-hidden="true">
            <BuiltinIcon id="longshot" />
          </span>
          <span className="label capture-tool-label">{t("capture.longshot")}</span>
        </button>
      );
      continue;
    }
    /* ocr / translate / explain */
    const label = t(toolLabelKey(entry));
    nodes.push(
      <button
        key={entry}
        type="button"
        data-testid={`capture-action-${entry}`}
        data-action={entry}
        className="capture-tool capture-tool-btn tool-btn"
        title={label}
        aria-label={label}
        disabled={disabled.actions}
        onClick={() => onAction(entry)}
      >
        <span className="capture-tool-icon" aria-hidden="true">
          <BuiltinIcon id={entry} />
        </span>
        <span className="label capture-tool-label">{label}</span>
      </button>
    );
  }

  return (
    <div
      ref={barRef}
      id="capture-bar"
      data-testid="capture-bar"
      className={cn("capture-bar tool-bar", snapshot.compact && "compact is-compact")}
      role="toolbar"
      aria-label={t("capture.toolbar.aria")}
      data-compact={snapshot.compact ? "true" : "false"}
      hidden={!visible}
    >
      <button
        type="button"
        id="capture-preset"
        data-testid="capture-preset"
        className="capture-tool capture-tool-btn capture-tool-preset tool-btn tool-btn-preset"
        hidden={!presetVisible}
        disabled={disabled.preset}
        title={presetLabel}
        aria-label={presetLabel}
        onClick={onPreset}
      >
        <span className="capture-tool-icon" aria-hidden="true">
          <BuiltinIcon id="preset" />
        </span>
        <span className="label capture-tool-label" id="capture-preset-label">
          {presetLabel}
        </span>
      </button>
      <span
        className="capture-bar-sep bar-sep capture-bar-sep"
        id="capture-preset-sep"
        hidden={!presetVisible}
        aria-hidden="true"
      />
      <div
        className="capture-bar-items"
        id="capture-bar-items"
        role="group"
        aria-label={t("capture.toolbar.toolsAria")}
      >
        {nodes}
      </div>
      <span className="capture-bar-sep bar-sep capture-bar-fixed-sep" aria-hidden="true" />
      <button
        type="button"
        id="capture-undo"
        data-testid="capture-undo"
        data-action="undo"
        className="capture-tool capture-tool-btn capture-tool-icon-btn tool-btn tool-btn-icon"
        title={t("capture.undoHint")}
        aria-label={t("capture.undo")}
        disabled={disabled.undo}
        onClick={() => onAction("undo")}
      >
        <span className="capture-tool-icon" aria-hidden="true">
          <Undo2 {...ICON_PROPS} />
        </span>
      </button>
      <button
        type="button"
        id="capture-redo"
        data-testid="capture-redo"
        data-action="redo"
        className="capture-tool capture-tool-btn capture-tool-icon-btn tool-btn tool-btn-icon"
        title={t("capture.redoHint")}
        aria-label={t("capture.redo")}
        disabled={disabled.redo}
        onClick={() => onAction("redo")}
      >
        <span className="capture-tool-icon" aria-hidden="true">
          <Redo2 {...ICON_PROPS} />
        </span>
      </button>
      <span className="capture-bar-sep bar-sep capture-bar-fixed-sep" aria-hidden="true" />
      <button
        type="button"
        data-testid="capture-cancel"
        data-action="cancel"
        className="capture-tool capture-tool-btn capture-tool-cancel tool-btn tool-btn-danger"
        title={t("capture.cancelHint")}
        aria-label={t("common.cancel")}
        onClick={() => onAction("cancel")}
      >
        <span className="capture-tool-icon" aria-hidden="true">
          <X {...ICON_PROPS} />
        </span>
        <span className="label capture-tool-label">{t("common.cancel")}</span>
      </button>
      <button
        type="button"
        data-testid="capture-confirm"
        data-action="confirm"
        className="capture-tool capture-tool-btn capture-tool-confirm tool-btn tool-btn-confirm"
        title={t("capture.confirmHint")}
        aria-label={t("capture.confirm")}
        disabled={disabled.actions}
        onClick={() => onAction("confirm")}
      >
        <span className="capture-tool-icon" aria-hidden="true">
          <Check {...ICON_PROPS} />
        </span>
        <span className="label capture-tool-label">{t("capture.confirm")}</span>
      </button>
    </div>
  );
}
