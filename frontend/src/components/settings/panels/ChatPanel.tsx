/* Quick-chat settings: enable switch and the system-prompt override.
 * The shortcut recorder lives in HotkeyPanel; pin state is owned by the chat
 * window itself. */
import { Switch } from "@rare-ui/core";

import { Field, PanelCard } from "@/components/settings/ui";
import { PromptEditor } from "@/components/settings/picker/PromptEditor";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";

export function ChatPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const chat = form.settings?.chat;
  const defaultPrompt = String(form.state?.promptDefaults?.chatSystem ?? "");
  if (!chat) return null;

  return (
    <div className="st-panel" data-panel="chat" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard>
        <Field
          label={t("settings.chat.enabled")}
          hint={t("settings.chat.enabledHint")}
          action={
            <Switch
              id="chat-enabled"
              size="sm"
              checked={chat.enabled !== false}
              aria-label={t("settings.chat.enabled")}
              onCheckedChange={(checked) => form.save({ chat: { enabled: checked === true } })}
            />
          }
        />

        <div className="st-quick-prompt">
          <PromptEditor
            title={t("settings.chat.promptLabel")}
            draftId="chat:systemPrompt"
            textareaId="chat-system-prompt"
            resetButtonId="chat-system-prompt-reset"
            headingHint={t("settings.chat.promptHint")}
            hint={t("settings.chat.promptHintDetail")}
            placeholder={t("settings.chat.promptPlaceholder")}
            value={typeof chat.systemPrompt === "string" ? chat.systemPrompt : ""}
            defaultPrompt={defaultPrompt}
            buildPatch={(normalized) => ({ chat: { systemPrompt: normalized } })}
            onReset={() => {
              form.save({ chat: { systemPrompt: "" } });
              form.notify("success", t("settings.toast.promptReset"));
            }}
            resetLabel={t("settings.chat.resetPrompt")}
            collapsible={false}
            testId="chat-prompt-editor"
          />
        </div>
      </PanelCard>
    </div>
  );
}
