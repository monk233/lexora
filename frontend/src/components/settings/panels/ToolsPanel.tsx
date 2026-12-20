/* Tools settings: one credential card per provider plus one card per
 * capability. Each capability picks its provider explicitly, so adding another
 * search/TTS provider only extends the registry and its provider card. */
import { useState } from "react";
import { Switch } from "@rare-ui/core";

import { ProviderIcon } from "@/components/chat/ProviderIcon";
import { Button } from "@/components/ui/button";
import { Field, InfoBadge, PanelCard, SegmentedControl } from "@/components/settings/ui";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { apiKeyUrlFor } from "@/lib/settings/presets";
import { cn } from "@/lib/utils";

const PROVIDERS = [{ id: "deepseek", name: "DeepSeek" }] as const;

type Capability = "web" | "tts";

export function ToolsPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [keyDraft, setKeyDraft] = useState("");
  if (!form.settings) return null;

  const tools = form.settings.tools ?? {
    webProvider: "deepseek",
    ttsProvider: "deepseek",
    deepseek: {
      apiKeySet: false,
      web: { enabled: true, count: 5, fetchPages: true },
      tts: { enabled: false, voiceId: "stella" },
    },
  };
  const deepseek = tools.deepseek;
  const keySet = deepseek.apiKeySet === true;
  const web = deepseek.web ?? { enabled: true, count: 5, fetchPages: true };
  const tts = deepseek.tts ?? { enabled: false, voiceId: "stella" };
  const webProvider = tools.webProvider ?? "deepseek";
  const ttsProvider = tools.ttsProvider ?? "deepseek";
  const keyUrl = apiKeyUrlFor("deepseek");

  const save = (deepseek: Record<string, unknown>) =>
    form.save({ tools: { deepseek } });
  const saveKey = () => {
    const value = keyDraft.trim();
    if (!value) return;
    save({ apiKey: value });
    setKeyDraft("");
    form.notify("success", t("settings.tools.keySaved"));
  };
  const clearKey = () => {
    save({ apiKey: "" });
    setKeyDraft("");
    form.notify("success", t("settings.tools.keyCleared"));
  };

  const providerOptions = (capability: Capability) =>
    PROVIDERS.map((provider) => ({
      value: provider.id,
      testId: `tools-${capability}-provider-${provider.id}`,
      label: (
        <span className="st-tools-provider-option">
          <ProviderIcon id={provider.id} size={15} />
          <span>{provider.name}</span>
        </span>
      ),
    }));

  return (
    <div className="st-panel st-tools-panel" data-panel="tools" aria-labelledby="workspace-title" hidden={hidden}>
      <PanelCard
        data-testid="tools-provider-deepseek"
        title={
          <span className="st-tools-provider-title">
            <ProviderIcon id="deepseek" size={18} />
            <span>DeepSeek</span>
          </span>
        }
        action={
          <InfoBadge tone={keySet ? "ok" : "muted"} data-testid="tools-key-state">
            {keySet ? t("settings.tools.keySavedBadge") : t("settings.tools.keyUnsavedBadge")}
          </InfoBadge>
        }
      >
        <Field
          label={
            <span className="st-key-label">
              {t("settings.tools.apiKey")}
              {keyUrl ? (
                <a
                  className="st-key-get"
                  data-testid="tools-key-link"
                  href={keyUrl}
                  rel="noreferrer"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    void form.api.openExternal(keyUrl);
                  }}
                >
                  {t("settings.apiKey.get")}
                </a>
              ) : null}
            </span>
          }
          hint={t("settings.tools.apiKeyHint")}
        >
          <div className="st-inline-row st-tools-key-row">
            <input
              id="tools-api-key"
              data-testid="tools-api-key"
              type="password"
              className="st-input st-grow"
              spellCheck={false}
              autoComplete="new-password"
              value={keyDraft}
              placeholder={
                keySet
                  ? t("settings.tools.keyReplacePlaceholder")
                  : t("settings.tools.keyPlaceholder")
              }
              aria-label={t("settings.tools.apiKey")}
              onChange={(event) => setKeyDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  saveKey();
                }
              }}
            />
            <Button
              id="tools-save-key"
              data-testid="tools-save-key"
              type="button"
              variant="default"
              size="sm"
              disabled={!keyDraft.trim()}
              onClick={saveKey}
            >
              {t("settings.tools.saveKey")}
            </Button>
            {keySet ? (
              <Button
                id="tools-clear-key"
                data-testid="tools-clear-key"
                type="button"
                variant="outline"
                size="sm"
                onClick={clearKey}
              >
                {t("settings.tools.clearKey")}
              </Button>
            ) : null}
          </div>
        </Field>
      </PanelCard>

      <PanelCard
        data-testid="tools-provider-web"
        title={t("settings.tools.webTitle")}
        description={t("settings.tools.webDesc")}
        action={
          <Switch
            id="tools-web-enabled"
            size="sm"
            checked={web.enabled !== false}
            aria-label={t("settings.tools.webEnabled")}
            onCheckedChange={(checked) => save({ web: { enabled: checked === true } })}
          />
        }
      >
        <Field label={t("settings.tools.provider")}>
          <SegmentedControl
            ariaLabel={`${t("settings.tools.webTitle")} · ${t("settings.tools.provider")}`}
            value={webProvider}
            options={providerOptions("web")}
            onChange={(next) => form.save({ tools: { webProvider: next } })}
          />
        </Field>
        <Field label={t("settings.tools.webCount")} hint={t("settings.tools.webCountHint")}>
          <input
            id="tools-web-count"
            data-testid="tools-web-count"
            type="number"
            min={1}
            max={10}
            className="st-input st-tools-count"
            value={web.count ?? 5}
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
              checked={web.fetchPages !== false}
              aria-label={t("settings.tools.fetchPages")}
              onCheckedChange={(checked) => save({ web: { fetchPages: checked === true } })}
            />
          }
        />
      </PanelCard>

      <PanelCard
        data-testid="tools-provider-tts"
        title={t("settings.tools.ttsTitle")}
        description={t("settings.tools.ttsDesc")}
        action={
          <Switch
            id="tools-tts-enabled"
            size="sm"
            checked={tts.enabled === true}
            aria-label={t("settings.tools.ttsEnabled")}
            onCheckedChange={(checked) => save({ tts: { enabled: checked === true } })}
          />
        }
      >
        <Field label={t("settings.tools.provider")}>
          <SegmentedControl
            ariaLabel={`${t("settings.tools.ttsTitle")} · ${t("settings.tools.provider")}`}
            value={ttsProvider}
            options={providerOptions("tts")}
            onChange={(next) => form.save({ tools: { ttsProvider: next } })}
          />
        </Field>
        <Field label={t("settings.tools.ttsVoice")}>
          <div
            className="st-tools-voices"
            role="radiogroup"
            aria-label={t("settings.tools.ttsVoice")}
          >
            {(["stella", "tide"] as const).map((voiceId) => {
              const active = (tts.voiceId === "tide" ? "tide" : "stella") === voiceId;
              return (
                <button
                  key={voiceId}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`tools-tts-voice-${voiceId}`}
                  className={cn("st-tools-voice", active && "is-active")}
                  onClick={() => save({ tts: { voiceId } })}
                >
                  {t(`settings.tools.voice.${voiceId}`)}
                </button>
              );
            })}
          </div>
        </Field>
      </PanelCard>

      <p className="st-tools-footnote">{t("settings.tools.billingNote")}</p>
    </div>
  );
}
