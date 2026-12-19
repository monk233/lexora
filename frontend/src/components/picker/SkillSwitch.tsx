import { useEffect, useState, type CSSProperties } from "react";

import { useI18n } from "@/lib/i18n";
import type { PickerController } from "@/lib/picker/controller";
import { cn } from "@/lib/utils";

import { SkillIcon } from "./SkillIcon";

/** Emblem center inside the panel (matches the header padding + 28px emblem). */
const HUB_X = 26;
const HUB_Y = 23;
export const SKILL_OPTION_SIZE = 38;

export interface BloomPoint {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/**
 * Radial fan geometry for the quick-switch "bloom": options shoot out of the
 * emblem along a quarter-circle arc. Larger skill sets bloom into a compact
 * honeycomb tail so buttons never overlap each other or leave the panel.
 * Coordinates are centres relative to the panel's top-left corner.
 */
export function skillBloomPoints(count: number): BloomPoint[] {
  const points: BloomPoint[] = [];
  if (count <= 0) return points;
  if (count === 1) {
    return [{ x: HUB_X + 64, y: HUB_Y + 8, dx: 64, dy: 8 }];
  }
  if (count <= 8) {
    const rx =
      count <= 3 ? 96 : count === 4 ? 114 : count === 5 ? 134 : count === 6 ? 154 : count === 7 ? 180 : 220;
    const ry =
      count <= 3 ? 96 : count === 4 ? 112 : count === 5 ? 128 : count === 6 ? 144 : count === 7 ? 158 : 190;
    const start = (8 * Math.PI) / 180;
    const end = (86 * Math.PI) / 180;
    for (let index = 0; index < count; index += 1) {
      const angle = start + ((end - start) * index) / (count - 1);
      const dx = rx * Math.cos(angle);
      const dy = ry * Math.sin(angle);
      points.push({ x: HUB_X + dx, y: HUB_Y + dy, dx, dy });
    }
    return points;
  }
  const columns = Math.min(6, Math.ceil(count / 2));
  for (let index = 0; index < count; index += 1) {
    const dx = 58 + (index % columns) * 44;
    const dy = 44 + Math.floor(index / columns) * 44;
    points.push({ x: HUB_X + dx, y: HUB_Y + dy, dx, dy });
  }
  return points;
}

/**
 * Icon-only skill switcher that blooms out of the panel's top-left emblem.
 * Text panels switch between enabled text skills; screenshot panels switch
 * between enabled image skills on the already captured image.
 */
export function SkillSwitch({ controller }: { controller: PickerController }) {
  const { t } = useI18n();
  const state = controller.state;
  const open = state.panelOpen && state.skillSwitchOpen;
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      controller.closeSkillSwitch();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, controller]);

  useEffect(() => {
    if (!open) setHoveredId(null);
  }, [open]);

  if (!open) return null;
  const options = controller.skillSwitchOptions();
  if (!options.length) return null;
  const activeId = controller.currentPanelSkill();
  const points = skillBloomPoints(options.length);
  const hovered = options.find((option) => option.id === hoveredId) || null;

  return (
    <div className="pk-skill-switcher" data-testid="picker-skill-switcher">
      <div
        className="pk-skill-switcher-scrim"
        data-testid="picker-skill-switcher-scrim"
        aria-hidden="true"
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          controller.closeSkillSwitch();
        }}
      />
      <div
        className="pk-skill-bloom"
        role="menu"
        aria-label={t("picker.skillSwitch.label")}
        data-testid="picker-skill-bloom"
        onMouseDown={(event) => event.stopPropagation()}
      >
        {options.map((option, index) => {
          const point = points[index];
          const active = option.id === activeId;
          const style = {
            left: `${point.x - SKILL_OPTION_SIZE / 2}px`,
            top: `${point.y - SKILL_OPTION_SIZE / 2}px`,
            "--pk-from-x": `${-point.dx}px`,
            "--pk-from-y": `${-point.dy}px`,
            "--pk-delay": `${72 + index * 38}ms`,
          } as CSSProperties;
          return (
            <button
              key={option.id}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              aria-label={option.label}
              data-testid={`picker-skill-option-${option.id}`}
              data-skill-switch-option={option.id}
              data-skill-kind={option.kind}
              data-active={active ? "true" : "false"}
              className={cn("pk-skill-option", active && "is-active")}
              style={style}
              onMouseDown={(event) => event.stopPropagation()}
              onMouseEnter={() => setHoveredId(option.id)}
              onMouseLeave={() => setHoveredId((current) => (current === option.id ? null : current))}
              onFocus={() => setHoveredId(option.id)}
              onBlur={() => setHoveredId((current) => (current === option.id ? null : current))}
              onClick={(event) => {
                event.stopPropagation();
                controller.switchSkill(option.id);
              }}
            >
              <SkillIcon icon={option.icon} size={17} />
            </button>
          );
        })}
        {hovered ? (
          <div
            key={hovered.id}
            className="pk-skill-bloom-caption"
            data-testid="picker-skill-bloom-caption"
            role="tooltip"
          >
            {hovered.label}
          </div>
        ) : null}
      </div>
    </div>
  );
}
