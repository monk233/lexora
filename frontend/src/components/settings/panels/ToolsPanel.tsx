/* DeepSeek tool services: optional web search/fetch and TTS settings. */
import { useState } from "react";
import { Switch } from "@rare-ui/core";
import { Eye, EyeOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Field, PanelCard } from "@/components/settings/ui";
import { SettingsSelect } from "@/components/settings/provider/SettingsSelect";
import { useSettingsForm, useSettingsTextField } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";

export function ToolsPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [revealed, setRevealed] = useState(false);
  const tools = form.settings?.tools?.deepseek ?? {
    apiKey: "",
    web: { enabled: true, count: 5, fetchPages: true },
    tts: { enabled: false, voiceId: "stella" },
  };
  const keyField = useSettingsTextField({
    id: "tools-api-key",
    value: tools.apiKey || "",
    build: (value) => ({ tools: { deepseek: { apiKey: value.trim() } } }),
  });
  if (!form.settings) return null;
  const save = (deepseek: Record<string, unknown>) =>
    form.save({ tools: { deepseek } });
  const reuseModelKey = () => {
    const provider = form.settings?.provider;
    const profile = provider?.onlineProfiles?.deepseek;
    const fromProfile = profile?.apiKey?.trim() || "";
    const fromCurrent =
      provider?.online?.preset === "deepseek" ? provider.online.apiKey.trim() : "";
    const key = fromProfile || fromCurrent;
    if (!key) {
      form.notify("error", t("settings.tools.keyMissing"));
      return;
    }
    form.cancelDraft("tools-api-key");
    save({ apiKey: key });
    form.notify("success", t("settings.tools.reused"));
  };
  const voiceOptions = [
    { value: "stella", label: t("settings.tools.voice.stella") },
    { value: "tide", label: t("settings.tools.voice.tide") },
  ];

  return (
    <div className="st-panel" data-panel="tools" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard>
        <Field label={t("settings.tools.apiKey")} hint={t("settings.tools.apiKeyHint")}>
          <div className="st-inline-row">
            <input
              {...keyField}
              id="tools-api-key"
              data-testid="tools-api-key"
              type={revealed ? "text" : "password"}
              className="st-input st-grow"
              spellCheck={false}
              autoComplete="off"
              placeholder="sk-..."
            />
            <Button
              id="tools-key-toggle"
              type="button"
              variant="outline"
              size="icon"
              aria-label={t(revealed ? "settings.apiKey.hide" : "settings.apiKey.show")}
              aria-pressed={revealed}
              onClick={() => setRevealed((value) => !value)}
            >
              {revealed ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </Button>
            <Button
              id="tools-reuse-key"
              type="button"
              variant="outline"
              onClick={reuseModelKey}
            >
              {t("settings.tools.reuseKey")}
            </Button>
          </div>
        </Field>
        <p className="st-tools-billing">{t("settings.tools.billingWarning")}</p>
      </PanelCard>

      <PanelCard>
        <div className="st-tools-section-head">{t("settings.tools.webTitle")}</div>
        <Field
          label={t("settings.tools.webEnabled")}
          hint={t("settings.tools.webEnabledHint")}
          action={
            <Switch
              id="tools-web-enabled"
              size="sm"
              checked={tools.web?.enabled !== false}
              aria-label={t("settings.tools.webEnabled")}
              onCheckedChange={(checked) =>
                save({ web: { enabled: checked === true } })
              }
            />
          }
        />
        <Field label={t("settings.tools.webCount")} hint={t("settings.tools.webCountHint")}>
          <input
            id="tools-web-count"
            data-testid="tools-web-count"
            type="number"
            min={1}
            max={10}
            className="st-input st-tools-count"
            value={tools.web?.count ?? 5}
            onChange={(event) => {
              const next = Math.max(1, Math.min(10, Number(event.target.value) || 5));
              save({ web: { count: next } });
            }}
          />
        </Field>
        <Field
          label={t("settings.tools.fetchPages")}
          hint={t("settings.tools.fetchPagesHint")}
          action={
            <Switch
              id="tools-web-fetch-pages"
              size="sm"
              checked={tools.web?.fetchPages !== false}
              aria-label={t("settings.tools.fetchPages")}
              onCheckedChange={(checked) =>
                save({ web: { fetchPages: checked === true } })
              }
            />
          }
        />
      </PanelCard>

      <PanelCard>
        <div className="st-tools-section-head">{t("settings.tools.ttsTitle")}</div>
        <Field
          label={t("settings.tools.ttsEnabled")}
          hint={t("settings.tools.ttsEnabledHint")}
          action={
            <Switch
              id="tools-tts-enabled"
              size="sm"
              checked={tools.tts?.enabled === true}
              aria-label={t("settings.tools.ttsEnabled")}
              onCheckedChange={(checked) =>
                save({ tts: { enabled: checked === true } })
              }
            />
          }
        />
        <Field label={t("settings.tools.ttsVoice")} hint={t("settings.tools.ttsVoiceHint")}>
          <SettingsSelect
            id="tools-tts-voice"
            value={tools.tts?.voiceId === "tide" ? "tide" : "stella"}
            options={voiceOptions}
            onChange={(voiceId) => save({ tts: { voiceId } })}
            ariaLabel={t("settings.tools.ttsVoice")}
            data-testid="tools-tts-voice"
          />
        </Field>
        <p className="st-tools-billing">{t("settings.tools.ttsBilling")}</p>
      </PanelCard>
    </div>
  );
}
