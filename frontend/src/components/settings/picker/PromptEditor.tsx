/* Inline prompt editor (text skills, screenshot actions, quick-translate card).
 *
 * The controlled textarea draft lives in the shared settings store
 * (`useSettingsTextField`): 500ms debounce, composition pauses, Ctrl/Cmd+Enter
 * flushes, blur flushes. Saved values are normalized first: empty or
 * default-equal content persists as the empty override sentinel so the backend
 * falls back to the bundled prompt. Collapsing flushes before hiding so a
 * keystroke can never be lost; resetting discards the draft and writes "".
 */
import { useState } from "react";
import { Pencil } from "lucide-react";
import { InputArea } from "@rare-ui/core";

import { Button } from "@/components/ui/button";
import { useSettingsForm, useSettingsTextField } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { normalizePrompt } from "@/lib/settings/skills";
import type { SettingsPatch } from "@/lib/settings/types";
import { cn } from "@/lib/utils";

export interface PromptEditorProps {
  /** Stable draft id in the settings store. */
  draftId: string;
  title: string;
  /** Hint shown above the textarea (quick card). */
  headingHint?: string;
  /** Hint shown in the footer next to the reset button. */
  hint?: string;
  placeholder?: string;
  /** Stored override value (empty = default). */
  value: string;
  /** System default from `state.promptDefaults`. */
  defaultPrompt: string;
  /** Build the patch for the normalized stored value. */
  buildPatch: (normalized: string) => SettingsPatch;
  /** Called after the draft is discarded; caller persists "" and toasts. */
  onReset: () => void;
  resetLabel?: string;
  /** `false` for always-open editors (quick card / expanded skill panel). */
  collapsible?: boolean;
  textareaId?: string;
  resetButtonId?: string;
  /** Legacy data attributes for automation (`data-prompt-input` etc.). */
  inputDataAttr?: Record<string, string>;
  resetDataAttr?: Record<string, string>;
  testId?: string;
}

export function PromptEditor({
  draftId,
  title,
  headingHint,
  hint,
  placeholder,
  value,
  defaultPrompt,
  buildPatch,
  onReset,
  resetLabel,
  collapsible = true,
  textareaId,
  resetButtonId,
  inputDataAttr,
  resetDataAttr,
  testId,
}: PromptEditorProps) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [open, setOpen] = useState(!collapsible);

  const field = useSettingsTextField({
    id: draftId,
    value: value || defaultPrompt,
    build: (raw) => buildPatch(normalizePrompt(raw, defaultPrompt)),
    multiline: true,
  });

  const toggle = () => {
    if (open) {
      /* Flush before unmounting the textarea so a keystroke is never lost. */
      form.flushDraft(draftId);
    }
    setOpen((previous) => !previous);
  };

  const reset = () => {
    /* Reset discards the uncommitted draft and writes the empty override. */
    form.cancelDraft(draftId);
    onReset();
  };

  return (
    <div
      className={cn("st-prompt", collapsible ? "st-prompt-collapsible" : "st-prompt-open")}
      data-testid={testId}
    >
      <div className="st-prompt-head">
        <div className="st-prompt-heading">
          <span className="st-prompt-title">{title}</span>
          {headingHint ? <p className="st-hint">{headingHint}</p> : null}
        </div>
        {collapsible ? (
          <button
            type="button"
            aria-label={t("settings.action.editPrompt")}
            aria-expanded={open}
            title={t("settings.action.editPrompt")}
            className="st-icon-btn"
            onClick={toggle}
          >
            <Pencil size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {open ? (
        <>
          <InputArea
            {...field}
            {...(inputDataAttr ?? {})}
            id={textareaId}
            className="st-textarea"
            rows={6}
            maxLength={4000}
            spellCheck={false}
            placeholder={placeholder}
            aria-label={title}
          />
          <div className="st-prompt-foot">
            {hint ? <p className="st-hint st-prompt-hint">{hint}</p> : <span />}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              id={resetButtonId}
              className="st-prompt-reset"
              {...(resetDataAttr ?? {})}
              onClick={reset}
            >
              {resetLabel ?? t("common.reset")}
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
