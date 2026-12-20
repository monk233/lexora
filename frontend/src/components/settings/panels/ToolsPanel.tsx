/* Tool services: capability-first workspace.
 *
 * Layout scales by capability (web tools / speech) and renders one or more
 * provider cards inside each capability. Adding another provider later means
 * appending to that capability's provider list, not adding more flat cards to
 * the page. Credentials are write-only: saved keys are never shown again. */
import { useState, type ReactNode } from "react";
import { Switch } from "@rare-ui/core";
import { Check, Globe2, KeyRound, ShieldCheck, Trash2, Volume2 } from "lucide-react";

import { ProviderIcon } from "@/components/chat/ProviderIcon";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/settings/ui";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type ToolTab = "web" | "tts";

function ProviderBadge({ tone, children }: { tone: "ok" | "idle" | "warn"; children: ReactNode }) {
  return (
    <span className={cn("st-tools-badge", `is-${tone}`)}>
      <span className="st-tools-badge-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function ToolsPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [tab, setTab] = useState<ToolTab>("web");
  const [keyDraft, setKeyDraft] = useState("");
  const tools = form.settings?.tools?.deepseek ?? {
    apiKeySet: false,
    web: { enabled: true, count: 5, fetchPages: true },
    tts: { enabled: false, voiceId: "stella" },
  };
  if (!form.settings) return null;

  const webEnabled = tools.web?.enabled !== false;
  const ttsEnabled = tools.tts?.enabled === true;
  const keySet = tools.apiKeySet === true;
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

  const statusLabel = (enabled: boolean) =>
    !enabled
      ? t("settings.tools.statusStopped")
      : keySet
        ? t("settings.tools.statusEnabled")
        : t("settings.tools.statusNeedsKey");

  const credential = (
    <div className="st-tools-credential">
      <div className="st-tools-credential-head">
        <span className="st-tools-credential-label">
          <KeyRound size={13} aria-hidden="true" />
          {t("settings.tools.apiKey")}
        </span>
        <ProviderBadge tone={keySet ? "ok" : "idle"}>
          {keySet ? t("settings.tools.keySavedBadge") : t("settings.tools.keyUnsavedBadge")}
        </ProviderBadge>
      </div>
      <p className="st-tools-credential-hint">{t("settings.tools.apiKeyHint")}</p>
      <div className="st-tools-key-row">
        <input
          id="tools-api-key"
          data-testid="tools-api-key"
          type="password"
          className="st-input st-grow"
          spellCheck={false}
          autoComplete="new-password"
          value={keyDraft}
          placeholder={keySet ? t("settings.tools.keyReplacePlaceholder") : t("settings.tools.keyPlaceholder")}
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
            <Trash2 size={13} aria-hidden="true" />
            {t("settings.tools.clearKey")}
          </Button>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="st-panel st-tools-panel" data-panel="tools" aria-labelledby="workspace-title" hidden={hidden}>
      <div className="st-tools-shell">
        <aside className="st-tools-rail" aria-label={t("settings.tools.catalog")}>
          <div className="st-tools-rail-title">{t("settings.tools.catalog")}</div>
          <button
            type="button"
            className={cn("st-tools-tab", tab === "web" && "is-active")}
            data-testid="tools-tab-web"
            aria-pressed={tab === "web"}
            onClick={() => setTab("web")}
          >
            <span className="st-tools-tab-icon" aria-hidden="true">
              <Globe2 size={16} />
            </span>
            <span className="st-tools-tab-copy">
              <span className="st-tools-tab-name">{t("settings.tools.webTitle")}</span>
              <span className="st-tools-tab-meta">{statusLabel(webEnabled)}</span>
            </span>
            <span
              className={cn("st-tools-dot", webEnabled && keySet && "is-on")}
              aria-hidden="true"
            />
          </button>
          <button
            type="button"
            className={cn("st-tools-tab", tab === "tts" && "is-active")}
            data-testid="tools-tab-tts"
            aria-pressed={tab === "tts"}
            onClick={() => setTab("tts")}
          >
            <span className="st-tools-tab-icon" aria-hidden="true">
              <Volume2 size={16} />
            </span>
            <span className="st-tools-tab-copy">
              <span className="st-tools-tab-name">{t("settings.tools.ttsTitle")}</span>
              <span className="st-tools-tab-meta">{statusLabel(ttsEnabled)}</span>
            </span>
            <span
              className={cn("st-tools-dot", ttsEnabled && keySet && "is-on")}
              aria-hidden="true"
            />
          </button>
          <div className="st-tools-rail-foot">
            <ShieldCheck size={14} aria-hidden="true" />
            <span>{t("settings.tools.storageNote")}</span>
          </div>
        </aside>

        <section className="st-tools-work">
          <header className="st-tools-work-head">
            <span className="st-tools-work-icon" aria-hidden="true">
              {tab === "web" ? <Globe2 size={18} /> : <Volume2 size={18} />}
            </span>
            <div className="st-tools-work-heading">
              <h3>{tab === "web" ? t("settings.tools.webTitle") : t("settings.tools.ttsTitle")}</h3>
              <p>{tab === "web" ? t("settings.tools.webDesc") : t("settings.tools.ttsDesc")}</p>
            </div>
          </header>

          <section className="st-tools-provider" data-testid={`tools-provider-${tab}`}>
            <header className="st-tools-provider-head">
              <div className="st-tools-provider-id">
                <span className="st-tools-provider-logo" aria-hidden="true">
                  <ProviderIcon id="deepseek" size={22} />
                </span>
                <div className="st-tools-provider-copy">
                  <span className="st-tools-provider-name">DeepSeek</span>
                  <span className="st-tools-provider-role">
                    {tab === "web"
                      ? t("settings.tools.providerWebRole")
                      : t("settings.tools.providerTtsRole")}
                  </span>
                </div>
              </div>
              <div className="st-tools-provider-actions">
                <ProviderBadge
                  tone={!(tab === "web" ? webEnabled : ttsEnabled) ? "idle" : keySet ? "ok" : "warn"}
                >
                  {statusLabel(tab === "web" ? webEnabled : ttsEnabled)}
                </ProviderBadge>
                {tab === "web" ? (
                  <Switch
                    id="tools-web-enabled"
                    size="sm"
                    checked={webEnabled}
                    aria-label={t("settings.tools.webEnabled")}
                    onCheckedChange={(checked) => save({ web: { enabled: checked === true } })}
                  />
                ) : (
                  <Switch
                    id="tools-tts-enabled"
                    size="sm"
                    checked={ttsEnabled}
                    aria-label={t("settings.tools.ttsEnabled")}
                    onCheckedChange={(checked) => save({ tts: { enabled: checked === true } })}
                  />
                )}
              </div>
            </header>

            <div className="st-tools-provider-body">
              {credential}
              {tab === "web" ? (
                <div className="st-tools-options">
                  <Field
                    label={t("settings.tools.webCount")}
                    hint={t("settings.tools.webCountHint")}
                  >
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
                  <div className="st-tools-option-row">
                    <div>
                      <div className="st-tools-option-label">{t("settings.tools.fetchPages")}</div>
                      <div className="st-tools-option-hint">{t("settings.tools.fetchPagesHint")}</div>
                    </div>
                    <Switch
                      id="tools-web-fetch-pages"
                      size="sm"
                      checked={tools.web?.fetchPages !== false}
                      aria-label={t("settings.tools.fetchPages")}
                      onCheckedChange={(checked) => save({ web: { fetchPages: checked === true } })}
                    />
                  </div>
                  <div className="st-tools-note">{t("settings.tools.billingWarning")}</div>
                </div>
              ) : (
                <div className="st-tools-options">
                  <div className="st-tools-option-label">{t("settings.tools.ttsVoice")}</div>
                  <p className="st-tools-option-hint">{t("settings.tools.ttsVoiceHint")}</p>
                  <div className="st-tools-voices" role="radiogroup" aria-label={t("settings.tools.ttsVoice")}>
                    {[
                      { id: "stella", name: t("settings.tools.voice.stella"), desc: t("settings.tools.voice.stellaHint") },
                      { id: "tide", name: t("settings.tools.voice.tide"), desc: t("settings.tools.voice.tideHint") },
                    ].map((voice) => {
                      const active = (tools.tts?.voiceId === "tide" ? "tide" : "stella") === voice.id;
                      return (
                        <button
                          key={voice.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          data-testid={`tools-tts-voice-${voice.id}`}
                          className={cn("st-tools-voice", active && "is-active")}
                          onClick={() => save({ tts: { voiceId: voice.id } })}
                        >
                          <span className="st-tools-voice-mark" aria-hidden="true">
                            <Volume2 size={15} />
                          </span>
                          <span className="st-tools-voice-copy">
                            <span className="st-tools-voice-name">{voice.name}</span>
                            <span className="st-tools-voice-desc">{voice.desc}</span>
                          </span>
                          {active ? (
                            <span className="st-tools-voice-check" aria-hidden="true">
                              <Check size={13} />
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                  <div className="st-tools-note">{t("settings.tools.ttsBilling")}</div>
                </div>
              )}
            </div>
          </section>
        </section>
      </div>
    </div>
  );
}
