/* Quick-translate panel (docs/quick-translate.md §7; legacy quick card
 * bindings web/settings.js:1800-2054, 4843-4870).
 *
 * Enable switch, two prompt editors (paragraph / word-and-phrase) with their
 * own default from `state.promptDefaults`, placeholder guidance and reset
 * button, and the two-step armed clear-history action. The hotkey recorder for
 * `quick.hotkey` lives in the shortcuts panel; source/target/pinned are owned
 * by the quicktranslate window itself.
 */
import { useState } from "react";
import { Switch } from "@rare-ui/core";

import { Field, PanelCard } from "@/components/settings/ui";
import { useArmedConfirm } from "@/components/settings/useArmedConfirm";
import { PromptEditor } from "@/components/settings/picker/PromptEditor";
import { Button } from "@/components/ui/button";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";

type QuickPromptSlot = "prompt" | "wordLookupPrompt";

const PROMPT_SLOTS: Array<{
  slot: QuickPromptSlot;
  draftId: string;
  textareaId: string;
  resetId: string;
  defaultKey: string;
  labelKey: string;
  hintKey: string;
  detailKey: string;
}> = [
  {
    slot: "prompt",
    draftId: "quick:prompt",
    textareaId: "quick-prompt",
    resetId: "quick-prompt-reset",
    defaultKey: "quickTranslate",
    labelKey: "settings.quick.promptLabel",
    hintKey: "settings.quick.promptHint",
    detailKey: "settings.quick.promptHintDetail",
  },
  {
    slot: "wordLookupPrompt",
    draftId: "quick:wordLookupPrompt",
    textareaId: "quick-word-prompt",
    resetId: "quick-word-prompt-reset",
    defaultKey: "quickTranslateWordLookup",
    labelKey: "settings.quick.wordPromptLabel",
    hintKey: "settings.quick.promptHint",
    detailKey: "settings.quick.wordPromptHintDetail",
  },
];

export function QuickPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [historyErrorKey, setHistoryErrorKey] = useState<string | null>(null);

  const clearHistory = async () => {
    if (!form.api.live) {
      setHistoryErrorKey("settings.quick.error.apiUnsupported");
      return;
    }
    setHistoryErrorKey(null);
    let result;
    try {
      result = await form.api.clearQuickHistory();
    } catch (error) {
      result = { ok: false, error: String(error) };
    }
    if (result.ok) {
      form.notify("success", t("settings.quick.toast.historyCleared"));
    } else {
      form.notify(
        "error",
        t("settings.quick.error.clearFailed", {
          error: result.error || t("common.unknownError"),
        })
      );
    }
  };

  const historyClear = useArmedConfirm(() => {
    void clearHistory();
  });

  const quick = form.settings?.quick;
  const promptDefaults = form.state?.promptDefaults ?? {};
  if (!quick) return null;

  return (
    <div className="st-panel" data-panel="quick" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard>
        <Field
          label={t("settings.quick.enabled")}
          hint={t("settings.quick.enabledHint")}
          action={
            <Switch
              id="quick-enabled"
              size="sm"
              checked={quick.enabled !== false}
              aria-label={t("settings.quick.enabled")}
              onCheckedChange={(checked) => form.save({ quick: { enabled: checked === true } })}
            />
          }
        />

        {PROMPT_SLOTS.map((config) => {
          const defaultPrompt = String(promptDefaults[config.defaultKey] ?? "");
          return (
            <div className="st-quick-prompt" key={config.slot}>
              <PromptEditor
                title={t(config.labelKey)}
                draftId={config.draftId}
                
                headingHint={t(config.hintKey)}
                hint={t(config.detailKey)}
                placeholder={t("settings.quick.promptPlaceholder")}
                value={typeof quick[config.slot] === "string" ? quick[config.slot] : ""}
                defaultPrompt={defaultPrompt}
                buildPatch={(normalized) => ({
                  quick: { [config.slot]: normalized },
                })}
                onReset={() => {
                  form.save({ quick: { [config.slot]: "" } });
                  form.notify("success", t("settings.toast.promptReset"));
                }}
                resetLabel={t("settings.quick.resetPrompt")}
                collapsible={false}
                textareaId={config.textareaId}
                resetButtonId={config.resetId}
                testId={`quick-prompt-editor-${config.slot}`}
              />
            </div>
          );
        })}
      </PanelCard>

      <PanelCard>
        <Field
          label={t("settings.quick.history")}
          hint={t("settings.quick.historyHint")}
          error={historyErrorKey ? t(historyErrorKey) : undefined}
        >
          <div className="st-inline-row">
            <Button
              id="quick-history-clear"
              type="button"
              variant="destructive"
              size="sm"
              data-armed={historyClear.armed ? "1" : undefined}
              onClick={historyClear.arm}
            >
              {t(
                historyClear.armed
                  ? "settings.quick.confirmClear"
                  : "settings.quick.clearHistory"
              )}
            </Button>
          </div>
        </Field>
      </PanelCard>
    </div>
  );
}
