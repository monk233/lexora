/* Custom skill editor (legacy web/settings.js:3595-3721, 4972-5019).
 *
 * Layout: icon gallery → skill kind → name → prompt → save / cancel / armed
 * delete. The card owns persistence and list syncing; this component only
 * validates the draft (label required ≤20, prompt required ≤4000), focuses the
 * first invalid field, and calls `onSave` with the normalized draft. Esc closes
 * (the icon gallery consumes its own Esc first); Ctrl/Cmd+Enter saves.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Input, InputArea } from "@rare-ui/core";

import { useArmedConfirm } from "@/components/settings/useArmedConfirm";
import { SegmentedControl, StatusDot } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import {
  normalizeCustomSkillDraft,
  validateCustomSkill,
  type CustomSkillErrors,
} from "@/lib/settings/skills";
import type { CustomSkill } from "@/lib/settings/types";
import { cn } from "@/lib/utils";

import { IconPicker } from "./IconPicker";

export type CustomSkillDraft = CustomSkill;

export interface CustomSkillEditorProps {
  draft: CustomSkillDraft;
  /** true → edit title + delete button; false → new skill. */
  editing: boolean;
  onSave: (draft: CustomSkillDraft) => void;
  onCancel: () => void;
  onDelete?: () => void;
}

export function CustomSkillEditor({
  draft,
  editing,
  onSave,
  onCancel,
  onDelete,
}: CustomSkillEditorProps) {
  const { t } = useI18n();
  const [value, setValue] = useState<CustomSkillDraft>(() => ({ ...draft }));
  const [errors, setErrors] = useState<CustomSkillErrors>({});
  const rootRef = useRef<HTMLDivElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const remove = useArmedConfirm(() => onDelete?.());

  /* One editor is mounted for one draft at a time: focus the name and bring
   * the editor into view (legacy `openCustomEditor`). */
  useEffect(() => {
    rootRef.current?.scrollIntoView?.({ block: "nearest" });
    nameRef.current?.focus();
  }, []);

  const patch = (next: Partial<CustomSkillDraft>) => {
    setValue((previous) => ({ ...previous, ...next }));
  };

  const save = () => {
    const normalized = normalizeCustomSkillDraft(value);
    const nextErrors = validateCustomSkill(normalized);
    setErrors(nextErrors);
    if (nextErrors.label) {
      nameRef.current?.focus();
      return;
    }
    if (nextErrors.prompt) {
      promptRef.current?.focus();
      return;
    }
    onSave(normalized);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onCancel();
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      save();
    }
  };

  const activeError = errors.label ?? errors.prompt;
  const errorText = activeError ? t(activeError) : "";

  return (
    <div
      ref={rootRef}
      id="custom-skill-editor"
      data-testid="custom-skill-editor"
      role="group"
      aria-label={t(editing ? "settings.editor.editTitle" : "settings.editor.newTitle")}
      className="st-editor"
      onKeyDown={onKeyDown}
    >
      <div className="st-editor-head">
        <div className="st-editor-title-wrap">
          <span className="st-editor-title" id="custom-skill-editor-title">
            {t(editing ? "settings.editor.editTitle" : "settings.editor.newTitle")}
          </span>
          <span className="st-editor-sub">{t("settings.editor.subtitle")}</span>
        </div>
      </div>

      <div className="st-editor-body">
        <div className="st-editor-section">
          <span className="st-label">{t("settings.field.icon")}</span>
          <IconPicker value={value.icon} onChange={(icon) => patch({ icon })} />
        </div>

        <div className="st-editor-section">
          <span className="st-label">{t("settings.field.skillKind")}</span>
          <SegmentedControl
            ariaLabel={t("settings.field.skillKind")}
            mode="pressed"
            value={value.kind}
            options={[
              {
                value: "text",
                label: t("settings.skillKind.text"),
                id: "custom-skill-kind-text",
                ariaLabel: t("settings.skillKind.textAria"),
                data: { "data-skill-kind": "text" },
              },
              {
                value: "image",
                label: t("settings.skillKind.image"),
                id: "custom-skill-kind-image",
                ariaLabel: t("settings.skillKind.imageAria"),
                data: { "data-skill-kind": "image" },
              },
            ]}
            onChange={(kind) => {
              patch({ kind });
              setErrors((previous) => ({ ...previous, prompt: undefined }));
            }}
          />
          <p className="st-hint" id="custom-skill-kind-hint">
            {t(`settings.hint.customKind.${value.kind}`)}
          </p>
        </div>

        <div className="st-editor-section">
          <label htmlFor="custom-skill-name" className="st-label">
            {t("settings.field.name")}
          </label>
          <Input
            ref={nameRef}
            id="custom-skill-name"
            type="text"
            maxLength={20}
            autoComplete="off"
            spellCheck={false}
            placeholder={t("settings.placeholder.skillName")}
            value={value.label}
            className={cn(errors.label && "st-input-invalid")}
            onChange={(event) => {
              patch({ label: event.target.value });
              setErrors((previous) => ({ ...previous, label: undefined }));
            }}
          />
        </div>

        <div className="st-editor-section">
          <label htmlFor="custom-skill-prompt" className="st-label">
            {t("settings.field.prompt")}
          </label>
          <InputArea
            ref={promptRef}
            id="custom-skill-prompt"
            rows={6}
            maxLength={4000}
            spellCheck={false}
            placeholder={t("settings.placeholder.skillPrompt")}
            value={value.prompt}
            className={cn("st-textarea", errors.prompt && "st-input-invalid")}
            onChange={(event) => {
              patch({ prompt: event.target.value });
              setErrors((previous) => ({ ...previous, prompt: undefined }));
            }}
          />
          <p
            className="st-hint st-vars-hint"
            id="custom-skill-vars-hint"
            dangerouslySetInnerHTML={{ __html: t(`settings.varsHint.${value.kind}`) }}
          />
        </div>

        <p
          id="custom-skill-error"
          role="alert"
          className="st-error"
          hidden={!activeError}
        >
          {activeError ? (
            <>
              <StatusDot tone="error" />
              <span>{errorText}</span>
            </>
          ) : null}
        </p>

        <div className="st-editor-actions">
          <Button id="save-custom-skill" type="button" size="sm" onClick={save}>
            {t("settings.action.save")}
          </Button>
          <Button
            id="cancel-custom-skill"
            type="button"
            size="sm"
            variant="ghost"
            onClick={onCancel}
          >
            {t("common.cancel")}
          </Button>
          {editing && onDelete ? (
            <Button
              id="delete-custom-skill"
              type="button"
              size="sm"
              variant="destructive"
              className="ml-auto"
              data-armed={remove.armed ? "1" : undefined}
              onClick={remove.arm}
            >
              {t(remove.armed ? "settings.action.confirmDeleteAgain" : "settings.action.delete")}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
