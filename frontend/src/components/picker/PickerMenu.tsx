/* Overflow / configuration menus for the toolbar and the result panel. */
import { useLayoutEffect, useRef, useState } from "react";
import { Power, Settings, Shield } from "lucide-react";

import type { PickerController } from "@/lib/picker/controller";
import { STAGE_PADDING } from "@/lib/picker/model";
import { cn } from "@/lib/utils";

import { SkillIcon } from "./SkillIcon";

export interface PickerMenuProps {
  controller: PickerController;
  t: (key: string, params?: Record<string, unknown>) => string;
}

interface ConfigItemProps {
  icon: "shield" | "settings" | "power";
  label: string;
  sublabel: string;
  disabled?: boolean;
  testId: string;
  onClick: () => void;
}

function ConfigMenuItem({ icon, label, sublabel, disabled, testId, onClick }: ConfigItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      className={cn("pk-menu-item", disabled && "is-disabled")}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="pk-menu-item-icon" aria-hidden="true">
        {icon === "shield" ? (
          <Shield size={15} />
        ) : icon === "settings" ? (
          <Settings size={15} />
        ) : (
          <Power size={15} />
        )}
      </span>
      <span className="pk-menu-item-text">
        <span className="pk-menu-item-label">{label}</span>
        <span className="pk-menu-item-sub">{sublabel}</span>
      </span>
    </button>
  );
}

function configItems(controller: PickerController, t: PickerMenuProps["t"], close: () => void) {
  const programName = controller.state.programName || "";
  return (
    <>
      <ConfigMenuItem
        icon="shield"
        testId="picker-menu-disable-in-app"
        label={t("picker.menu.disableInApp")}
        sublabel={programName || t("picker.menu.unknownApp")}
        disabled={!programName}
        onClick={() => {
          close();
          controller.disableInApp();
        }}
      />
      <ConfigMenuItem
        icon="settings"
        testId="picker-menu-open-settings"
        label={t("picker.menu.openSettings")}
        sublabel={t("picker.menu.openSettingsHint")}
        onClick={() => {
          close();
          controller.openSettings();
        }}
      />
      <ConfigMenuItem
        icon="power"
        testId="picker-menu-disable-tool"
        label={t("picker.menu.disableTool")}
        sublabel={t("picker.menu.disableToolHint")}
        onClick={() => {
          close();
          controller.disableTool();
        }}
      />
    </>
  );
}

/** Menu opened from the toolbar "more" button: overflowed skills first. */
export function PickerToolbarMenu({ controller, t }: PickerMenuProps) {
  const state = controller.state;
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const overflow = state.overflowSkills;
  const programName = state.programName;
  const locale = state.locale;
  const open = state.menuOpen;

  useLayoutEffect(() => {
    if (!open) return;
    setVisible(false);
    const menu = menuRef.current;
    const toolbar = document.querySelector<HTMLElement>('[data-testid="picker-toolbar"]');
    if (!menu || !toolbar) return;
    const toolbarRect = toolbar.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const width = Math.ceil(Math.max(toolbarRect.width, menuRect.width) + STAGE_PADDING * 2);
    // Same 8px breathing gap as the recording capsule popovers.
    const height = Math.ceil(toolbarRect.height + menuRect.height + STAGE_PADDING * 2 + 8);
    let cancelled = false;
    let firstFrame = 0;
    let secondFrame = 0;
    void controller
      .resize(Math.min(780, Math.max(220, width)), Math.min(620, height))
      .then(() => {
        if (cancelled) return;
        // Resize first with the card invisible; reveal only after two frames
        // so the final native size has been painted (same two-phase reveal as
        // the recording capsule dropdowns).
        firstFrame = window.requestAnimationFrame(() => {
          secondFrame = window.requestAnimationFrame(() => {
            if (!cancelled && controller.state.menuOpen) setVisible(true);
          });
        });
      });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
    // Re-measure whenever the labels or the overflow list change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, overflow, programName, locale, controller]);

  if (!open) return null;

  return (
    <div
      ref={menuRef}
      className="pk-menu"
      data-testid="picker-menu"
      data-visible={visible ? "true" : "false"}
      role="menu"
      aria-label={t("picker.toolbar.more")}
    >
      {overflow.length ? (
        <>
          {overflow.map((skill) => {
            const meta = controller.skillMeta(skill);
            return (
              <button
                key={skill}
                type="button"
                role="menuitem"
                data-skill={skill}
                data-kind={meta.kind === "image" ? "image" : "text"}
                data-testid={`picker-menu-skill-${skill}`}
                className="pk-menu-item pk-menu-skill-item"
                onClick={() => {
                  controller.closeMenu();
                  controller.runSkill(skill);
                }}
              >
                <span className="pk-menu-item-icon" aria-hidden="true">
                  <SkillIcon icon={meta.icon} size={15} />
                </span>
                <span className="pk-menu-item-text">
                  <span className="pk-menu-item-label">{meta.label}</span>
                </span>
              </button>
            );
          })}
          <div className="pk-menu-divider" role="separator" />
        </>
      ) : null}
      {configItems(controller, t, () => controller.closeMenu())}
    </div>
  );
}

/** Compact configuration menu in the result panel header (does not resize the window). */
export function PickerPanelMenu({ controller, t }: PickerMenuProps) {
  if (!controller.state.panelMenuOpen) return null;
  return (
    <>
      <div
        className="pk-menu-scrim"
        data-testid="picker-panel-menu-scrim"
        aria-hidden="true"
        onMouseDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          controller.closeMenu();
        }}
      />
      <div
        className="pk-panel-menu"
        data-testid="picker-panel-menu"
        role="menu"
        aria-label={t("picker.toolbar.more")}
      >
        {configItems(controller, t, () => controller.closeMenu())}
      </div>
    </>
  );
}
