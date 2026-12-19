/* Selection behavior panel: picker switches, panel mode, text/image skill
 * lists with drag ordering, prompt editors, custom skill editor, default target
 * language and the application blacklist.
 *
 * Fresh layout inside one workspace panel; IDs/data attributes preserve the
 * legacy automation contract (`picker-enabled`, `skill-list`,
 * `capture-action-list`, `default-target-lang`, `blacklist-input`, ...).
 */
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Switch } from "@rare-ui/core";

import { Field, PanelCard, SegmentedControl } from "@/components/settings/ui";
import { BlacklistInput } from "@/components/settings/picker/BlacklistInput";
import { CustomSkillEditor } from "@/components/settings/picker/CustomSkillEditor";
import { SkillList } from "@/components/settings/picker/SkillList";
import { Button } from "@/components/ui/button";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { LANGUAGES } from "@/lib/settings/constants";
import { useI18n } from "@/lib/i18n";
import {
  DEFAULT_TEXT_SKILLS,
  customSkillKind,
  customSkillSyncPatch,
  countTextSkills,
  enabledCaptureSkills,
  enabledSkills,
  generateCustomSkillId,
  normalizeCustomSkills,
} from "@/lib/settings/skills";
import type { CustomSkill } from "@/lib/settings/types";

type SkillTab = "text" | "image";

interface EditorState {
  draft: CustomSkill;
  editing: boolean;
}

const TARGET_LANGUAGES = ["auto", ...LANGUAGES.map((language) => language.value)];

export function PickerPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [tab, setTab] = useState<SkillTab>("text");
  const [editor, setEditor] = useState<EditorState | null>(null);

  const picker = form.settings?.picker;
  const customSkills = normalizeCustomSkills(picker?.customSkills);

  /* A state refresh (or delete from another surface) that removes the skill
   * being edited closes the editor, matching the legacy render pass. */
  useEffect(() => {
    if (editor?.editing && !customSkills.some((skill) => skill.id === editor.draft.id)) {
      setEditor(null);
    }
  }, [customSkills, editor]);

  if (!picker) return null;

  const textCount = countTextSkills(customSkills);
  const imageCount = enabledCaptureSkills(picker.captureSkills, customSkills).length;
  const panelMode: "auto" | "scroll" = picker.panelMode === "scroll" ? "scroll" : "auto";
  const targetLang = TARGET_LANGUAGES.includes(picker.defaultTargetLang)
    ? picker.defaultTargetLang
    : "auto";
  const blacklist = Array.isArray(picker.blacklist) ? picker.blacklist : [];

  const openNewSkill = () => {
    const id = generateCustomSkillId(customSkills.map((skill) => skill.id));
    setEditor({
      draft: { id, label: "", icon: "sparkles", kind: tab, prompt: "" },
      editing: false,
    });
  };

  const openEditSkill = (id: string) => {
    const custom = customSkills.find((skill) => skill.id === id);
    if (!custom) {
      form.notify("error", t("settings.error.skillMissing"));
      void form.refresh();
      return;
    }
    setEditor({
      draft: {
        id: custom.id,
        label: custom.label,
        icon: custom.icon,
        kind: customSkillKind(custom),
        prompt: custom.prompt,
      },
      editing: true,
    });
  };

  const saveCustomSkill = (draft: CustomSkill) => {
    const stored = customSkills.slice();
    const index = stored.findIndex((skill) => skill.id === draft.id);
    if (editor?.editing && index < 0) {
      form.notify("error", t("settings.error.skillMissing"));
      setEditor(null);
      void form.refresh();
      return;
    }
    if (index >= 0) stored[index] = draft;
    else stored.push(draft);

    const patch = customSkillSyncPatch({
      customSkills: stored,
      skills: enabledSkills(picker.skills, customSkills),
      captureSkills: enabledCaptureSkills(picker.captureSkills, customSkills),
      draft,
    });
    form.save(patch);
    form.notify(
      "success",
      t(editor?.editing ? "settings.toast.skillSaved" : "settings.toast.skillAdded", {
        label: draft.label,
      })
    );
    setEditor(null);
    setTab(draft.kind);
  };

  const deleteCustomSkill = (id: string) => {
    const custom = customSkills.find((skill) => skill.id === id);
    if (!custom) {
      form.notify("error", t("settings.error.skillMissing"));
      void form.refresh();
      return;
    }
    const remaining = customSkills.filter((skill) => skill.id !== id);
    let skills = enabledSkills(picker.skills, customSkills).filter(
      (skillId) => skillId !== id
    );
    if (skills.length === 0) skills = DEFAULT_TEXT_SKILLS.slice();
    const captureSkills = enabledCaptureSkills(picker.captureSkills, customSkills).filter(
      (skillId) => skillId !== id
    );
    if (editor?.draft.id === id) setEditor(null);
    form.save({ picker: { customSkills: remaining, skills, captureSkills } });
    form.notify(
      "success",
      t("settings.toast.skillDeleted", { label: custom.label })
    );
  };

  return (
    <div className="st-panel" data-panel="picker" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard>
        <Field
          label={t("settings.field.pickerEnabled")}
          hint={t("settings.hint.pickerEnabled")}
          action={
            <Switch
              id="picker-enabled"
              size="sm"
              checked={picker.enabled !== false}
              aria-label={t("settings.field.pickerEnabled")}
              onCheckedChange={(checked) => form.save({ picker: { enabled: checked === true } })}
            />
          }
        />
        <Field
          label={t("settings.field.compactMode")}
          hint={t("settings.hint.compactMode")}
          action={
            <Switch
              id="picker-compact"
              size="sm"
              checked={picker.compact === true}
              aria-label={t("settings.field.compactMode")}
              onCheckedChange={(checked) => form.save({ picker: { compact: checked === true } })}
            />
          }
        />
        <Field
          label={t("settings.field.clipboardFallback")}
          hint={t("settings.hint.clipboardFallback")}
          action={
            <Switch
              id="picker-clipboard-fallback"
              size="sm"
              checked={picker.clipboardFallback !== false}
              aria-label={t("settings.field.clipboardFallback")}
              onCheckedChange={(checked) =>
                form.save({ picker: { clipboardFallback: checked === true } })
              }
            />
          }
        />
        <Field
          label={t("settings.field.panelMode")}
          hint={t("settings.hint.panelMode")}
        >
          <SegmentedControl
            ariaLabel={t("settings.field.panelMode")}
            mode="pressed"
            value={panelMode}
            options={[
              {
                value: "auto",
                label: t("settings.panelMode.auto"),
                id: "panel-mode-auto",
                ariaLabel: t("settings.panelMode.autoAria"),
                title: t("settings.panelMode.autoTitle"),
                data: { "data-panel-mode": "auto" },
              },
              {
                value: "scroll",
                label: t("settings.panelMode.scroll"),
                id: "panel-mode-scroll",
                ariaLabel: t("settings.panelMode.scrollAria"),
                title: t("settings.panelMode.scrollTitle"),
                data: { "data-panel-mode": "scroll" },
              },
            ]}
            onChange={(next) => {
              if (next === panelMode) return;
              form.save({ picker: { panelMode: next } });
            }}
          />
        </Field>
      </PanelCard>

      <PanelCard
        title={t("settings.field.toolbarSkills")}
        description={t("settings.hint.toolbarSkills")}
      >
        <div className="st-skill-tabs-row">
          <SegmentedControl
            ariaLabel={t("settings.tabs.skillKind")}
            mode="tab"
            value={tab}
            options={[
              {
                value: "text",
                label: t("settings.skills.textTab"),
                id: "skill-tab-text",
                ariaControls: "skill-list",
                data: { "data-skill-tab": "text" },
                badge: (
                  <span className="st-segment-count" id="skill-tab-text-count">
                    ({textCount})
                  </span>
                ),
              },
              {
                value: "image",
                label: t("settings.skills.imageTab"),
                id: "skill-tab-image",
                ariaControls: "capture-action-list",
                data: { "data-skill-tab": "image" },
                badge: (
                  <span className="st-segment-count" id="skill-tab-image-count">
                    ({imageCount})
                  </span>
                ),
              },
            ]}
            onChange={setTab}
          />
          <Button
            id="add-custom-skill"
            type="button"
            variant="outline"
            size="sm"
            className="st-add-skill"
            onClick={openNewSkill}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("settings.action.addSkill")}
          </Button>
        </div>

        <div className="st-skill-lists">
          <SkillList
            kind="text"
            hidden={tab !== "text"}
            editingId={editor?.draft.id}
            onEditCustom={openEditSkill}
            onDeleteCustom={deleteCustomSkill}
          />
          <SkillList
            kind="image"
            hidden={tab !== "image"}
            editingId={editor?.draft.id}
            onEditCustom={openEditSkill}
            onDeleteCustom={deleteCustomSkill}
          />
          <p
            id="capture-actions-empty"
            className="st-hint st-skill-empty"
            hidden={tab !== "image" || imageCount > 0}
          >
            {t("settings.hint.captureEmpty")}
          </p>
        </div>

        {editor ? (
          <CustomSkillEditor
            key={`${editor.draft.id}:${editor.editing ? "edit" : "new"}`}
            draft={editor.draft}
            editing={editor.editing}
            onSave={saveCustomSkill}
            onCancel={() => setEditor(null)}
            onDelete={editor.editing ? () => deleteCustomSkill(editor.draft.id) : undefined}
          />
        ) : null}
      </PanelCard>

      <PanelCard>
        <Field
          label={t("settings.field.defaultTargetLang")}
          htmlFor="default-target-lang"
          hint={t("settings.hint.defaultTargetLang")}
        >
          <div className="st-narrow">
            <select
              id="default-target-lang"
              className="st-select"
              aria-label={t("settings.field.defaultTargetLang")}
              value={targetLang}
              onChange={(event) => {
                form.save({ picker: { defaultTargetLang: event.target.value } });
              }}
            >
              {TARGET_LANGUAGES.map((value) => (
                <option key={value} value={value}>
                  {t(`settings.targetLang.${value}`)}
                </option>
              ))}
            </select>
          </div>
        </Field>

        <Field
          label={t("settings.field.blacklist")}
          htmlFor="blacklist-input"
          hint={t("settings.hint.blacklist")}
        >
          <BlacklistInput
            entries={blacklist}
            onChange={(next) => form.save({ picker: { blacklist: next } })}
          />
        </Field>
      </PanelCard>
    </div>
  );
}
