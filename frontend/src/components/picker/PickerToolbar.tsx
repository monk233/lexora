/* Word-selection toolbar capsule (new R2 layout).
 *
 * Keeps the legacy overflow algorithm (web/picker.js renderToolbar): every
 * enabled skill is measured unconstrained, the longest leading run that fits
 * the 560/420px budget together with the divider, the "more" button and the
 * capsule chrome stays visible and the rest moves to the toolbar overflow menu.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { MoreHorizontal } from "lucide-react";

import type { PickerController } from "@/lib/picker/controller";
import { computeToolbarCutoff, STAGE_PADDING } from "@/lib/picker/model";
import { cn } from "@/lib/utils";
import { SpeechIcon } from "@/components/speech/SpeechIcon";

import { SkillIcon } from "./SkillIcon";

export interface PickerToolbarProps {
  controller: PickerController;
  t: (key: string, params?: Record<string, unknown>) => string;
  /** True while system speech is active (highlights the 朗读 skill, legacy syncSpeakUi). */
  speaking?: boolean;
}

interface DragState {
  id: string;
  startX: number;
  startY: number;
  active: boolean;
}

export function PickerToolbar({ controller, t, speaking = false }: PickerToolbarProps) {
  const { skills, compact, overflowBias, panelOpen, menuOpen, locale, toolbarResizeNonce } =
    controller.state;
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const [cutoff, setCutoff] = useState(skills.length);
  const [settled, setSettled] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);
  const suppressClickRef = useRef<{ id: string; until: number } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const metas = useMemo(
    () =>
      skills.map((id) => ({
        id,
        meta: controller.skillMeta(id),
      })),
    // controller.skillMeta reads the current locale + custom skill metadata.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [skills, locale, controller.state.customSkills]
  );
  /* ---- Overflow + size measurement ------------------------------------ */
  useLayoutEffect(() => {
    setSettled(false);
    const strip = stripRef.current;
    if (!strip) return;
    const nodes = Array.from(strip.querySelectorAll<HTMLElement>("[data-measure-skill]"));
    const divider = strip.querySelector<HTMLElement>("[data-measure-divider]");
    const more = strip.querySelector<HTMLElement>("[data-measure-more]");
    const style = window.getComputedStyle(strip);
    const gap = parseFloat(style.columnGap) || 2;
    const chrome =
      (parseFloat(style.paddingLeft) || 0) +
      (parseFloat(style.paddingRight) || 0) +
      (parseFloat(style.borderLeftWidth) || 0) +
      (parseFloat(style.borderRightWidth) || 0) +
      STAGE_PADDING * 2;
    const buttonWidths = nodes.map((node) => node.getBoundingClientRect().width);
    const next = computeToolbarCutoff(buttonWidths, {
      gap,
      chrome,
      dividerWidth: divider ? divider.getBoundingClientRect().width : 0,
      moreWidth: more ? more.getBoundingClientRect().width : 0,
      maxWidth: controller.maxToolbarWidth(),
      overflowBias,
    });
    setCutoff((current) => (current === next ? current : next));
    controller.setOverflowSkills(skills.slice(next));
    // Locale is a dependency because labels change the measured widths.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skills, compact, overflowBias, locale, controller]);

  useEffect(() => {
    if (panelOpen || menuOpen) return;
    const toolbar = toolbarRef.current;
    if (!toolbar) return;
    const rect = toolbar.getBoundingClientRect();
    const width = Math.max(
      1,
      Math.min(Math.ceil(rect.width + STAGE_PADDING * 2), controller.maxToolbarWidth())
    );
    const height = Math.max(1, Math.ceil(rect.height + STAGE_PADDING * 2));
    let cancelled = false;
    void controller.resize(width, height).then(() => {
      if (cancelled) return;
      window.requestAnimationFrame(() => {
        if (cancelled) return;
        const node = toolbarRef.current;
        if (!node || controller.state.panelOpen || controller.state.menuOpen) return;
        const previousBias = controller.state.overflowBias;
        controller.guardToolbarClipping(node.scrollWidth, window.innerWidth);
        // If clipping still needs to move another skill into overflow, stay
        // hidden and let the next measure/resize cycle finish first.
        if (controller.state.overflowBias !== previousBias) return;
        setSettled(true);
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cutoff, skills, compact, locale, panelOpen, menuOpen, toolbarResizeNonce, overflowBias, controller]);

  /* Keep the overflow list in sync when the visible run is recalculated. */
  useEffect(() => {
    controller.setOverflowSkills(skills.slice(cutoff));
  }, [cutoff, skills, controller]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  /* ---- Additive pointer reorder (persists picker.skills) --------------- */
  const beginReorder = (event: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (event.button !== 0) return;
    dragCleanupRef.current?.();
    const drag: DragState = { id, startX: event.clientX, startY: event.clientY, active: false };
    let target: { id: string; after: boolean } | null = null;
    const onMove = (moveEvent: PointerEvent) => {
      if (!drag.active) {
        const dx = moveEvent.clientX - drag.startX;
        const dy = moveEvent.clientY - drag.startY;
        if (Math.sqrt(dx * dx + dy * dy) < 8) return;
        drag.active = true;
        setDraggingId(id);
      }
      const under = document
        .elementFromPoint?.(moveEvent.clientX, moveEvent.clientY)
        ?.closest?.("[data-skill]") as HTMLElement | null;
      const overId = under?.getAttribute("data-skill") || "";
      if (!overId || overId === id) {
        target = null;
        setDropTarget(null);
        return;
      }
      const rect = under!.getBoundingClientRect();
      target = { id: overId, after: moveEvent.clientX > rect.left + rect.width / 2 };
      setDropTarget(target);
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      dragCleanupRef.current = null;
      if (drag.active) {
        suppressClickRef.current = { id, until: Date.now() + 400 };
        if (commit && target && target.id !== id) {
          controller.reorderSkill(id, target.id, target.after);
        }
      }
      setDraggingId(null);
      setDropTarget(null);
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    dragCleanupRef.current = () => finish(false);
  };

  const runSkill = (id: string) => {
    const suppressed = suppressClickRef.current;
    if (suppressed && suppressed.id === id && Date.now() <= suppressed.until) {
      suppressClickRef.current = null;
      return;
    }
    controller.runSkill(id);
  };

  const renderButton = (id: string, meta: ReturnType<PickerController["skillMeta"]>, measure = false) => {
    const isDragging = draggingId === id;
    const drop = dropTarget && dropTarget.id === id ? dropTarget : null;
    return (
      <button
        key={measure ? `measure-${id}` : id}
        type="button"
        data-skill={id}
        data-kind={meta.kind === "image" ? "image" : "text"}
        data-measure-skill={measure ? "1" : undefined}
        tabIndex={measure ? -1 : undefined}
        
        aria-label={meta.label}
        aria-hidden={measure ? "true" : undefined}
        aria-pressed={!measure && id === "read" ? speaking : undefined}
        className={cn(
          "pk-skill tool-btn",
          meta.kind === "image" && "is-image-skill",
          !measure && id === "read" && speaking && "is-active",
          isDragging && "is-dragging",
          drop && (drop.after ? "is-drop-after" : "is-drop-before")
        )}
        onPointerDown={measure ? undefined : (event) => beginReorder(event, id)}
        onClick={measure ? undefined : () => runSkill(id)}
      >
        {!measure && id === "read" && speaking ? (
          <SpeechIcon speaking size={15} />
        ) : (
          <SkillIcon icon={meta.icon} size={15} />
        )}
        <span className="pk-skill-label label">{meta.label}</span>
      </button>
    );
  };

  return (
    <>
      <div
        id="toolbar"
        ref={toolbarRef}
        role="toolbar"
        aria-label={t("picker.aria.toolbar")}
        hidden={panelOpen}
        data-testid="picker-toolbar"
        data-settled={settled ? "true" : "false"}
        data-compact={compact ? "true" : "false"}
        data-reordering={draggingId ? "true" : "false"}
        className={cn("pk-toolbar", compact && "is-compact compact")}
      >
        {metas.slice(0, cutoff).map(({ id, meta }) => renderButton(id, meta))}
        <span className="pk-toolbar-divider divider" aria-hidden="true" />
        <button
          type="button"
          className={cn("pk-tool more-btn", menuOpen && "is-active")}
          data-testid="picker-more"
          
          aria-label={t("picker.toolbar.more")}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(event) => {
            event.stopPropagation();
            controller.toggleMenu();
          }}
        >
          <MoreHorizontal size={16} aria-hidden="true" />
        </button>
      </div>

      {/* Measurement strip: unconstrained copy of the capsule used only by the
          overflow algorithm (never visible, never interactive). */}
      <div
        ref={stripRef}
        aria-hidden="true"
        data-testid="picker-toolbar-measure"
        className={cn("pk-toolbar pk-toolbar-measure", compact && "is-compact")}
      >
        {metas.map(({ id, meta }) => renderButton(id, meta, true))}
        <span className="pk-toolbar-divider" data-measure-divider="1" />
        <button type="button" tabIndex={-1} className="pk-tool more-btn" data-measure-more="1">
          <MoreHorizontal size={16} aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
