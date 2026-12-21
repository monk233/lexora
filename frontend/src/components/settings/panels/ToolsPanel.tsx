/* Tools settings: capability cards pick a provider, and the selected
 * provider's credential editor appears directly below that selector. Free
 * providers (SearXNG, Wikipedia, Google Translate TTS) need no API key. */
import { useState } from "react";
import { Switch } from "@rare-ui/core";

import { ProviderIcon } from "@/components/chat/ProviderIcon";
import { Button } from "@/components/ui/button";
import { Field, InfoBadge, PanelCard, SegmentedControl } from "@/components/settings/ui";
import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { toolApiKeyUrlFor } from "@/lib/settings/presets";
import { cn } from "@/lib/utils";

type Capability = "web" | "tts";
type KeyProvider = "deepseek" | "tavily" | "voicerss";

const WEB_PROVIDERS = [
  { id: "deepseek", name: "DeepSeek" },
  { id: "searxng", name: "SearXNG", badge: "free" },
  { id: "wikipedia", name: "Wikipedia", badge: "free" },
  { id: "tavily", name: "Tavily", badge: "freeTier" },
] as const;

const TTS_PROVIDERS = [
  { id: "deepseek", name: "DeepSeek" },
  { id: "google", name: "Google 翻译", nameKey: "settings.tools.ttsProviderName.google", badge: "free" },
  { id: "voicerss", name: "VoiceRSS", badge: "freeTier" },
] as const;

const VOICE_OPTIONS: Record<string, readonly string[]> = {
  deepseek: ["stella", "tide"],
  google: ["zh-CN", "en-US", "en-GB", "ja-JP", "ko-KR"],
  voicerss: ["zh-cn", "en-us", "en-gb", "ja-jp", "ko-kr"],
};

const VOICE_LABEL: Record<string, string> = {
  stella: "settings.tools.voice.stella",
  tide: "settings.tools.voice.tide",
  "zh-CN": "settings.tools.voice.zhCN",
  "en-US": "settings.tools.voice.enUS",
  "en-GB": "settings.tools.voice.enGB",
  "ja-JP": "settings.tools.voice.jaJP",
  "ko-KR": "settings.tools.voice.koKR",
  "zh-cn": "settings.tools.voice.zhCN",
  "en-us": "settings.tools.voice.enUS",
  "en-gb": "settings.tools.voice.enGB",
  "ja-jp": "settings.tools.voice.jaJP",
  "ko-kr": "settings.tools.voice.koKR",
};

const DEFAULT_TOOLS = {
  webProvider: "deepseek",
  ttsProvider: "deepseek",
  deepseek: {
    apiKeySet: false,
    web: { enabled: true, count: 5, fetchPages: true },
    tts: { enabled: false, voiceId: "stella" },
  },
  tavily: { apiKeySet: false },
  searxng: { instanceUrl: "https://searxng.world" },
  google: { tts: { enabled: false, voiceId: "zh-CN" } },
  voicerss: { apiKeySet: false, tts: { enabled: false, voiceId: "zh-cn" } },
};

export function ToolsPanel({ hidden }: { hidden?: boolean }) {
  const form = useSettingsForm();
  const { t } = useI18n();
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [searxngDraft, setSearxngDraft] = useState<string | null>(null);
  if (!form.settings) return null;

  const tools = form.settings.tools ?? DEFAULT_TOOLS;
  const deepseek = tools.deepseek ?? DEFAULT_TOOLS.deepseek;
  const keySet = deepseek.apiKeySet === true;
  const web = deepseek.web ?? DEFAULT_TOOLS.deepseek.web;
  const tts = deepseek.tts ?? DEFAULT_TOOLS.deepseek.tts;
  const webProvider = tools.webProvider ?? "deepseek";
  const ttsProvider = tools.ttsProvider ?? "deepseek";
  const tavily = tools.tavily ?? DEFAULT_TOOLS.tavily;
  const searxng = tools.searxng ?? DEFAULT_TOOLS.searxng;
  const google = tools.google ?? DEFAULT_TOOLS.google;
  const voicerss = tools.voicerss ?? DEFAULT_TOOLS.voicerss;
  const searxngUrl = searxng.instanceUrl ?? DEFAULT_TOOLS.searxng.instanceUrl;
  const searxngValue = searxngDraft ?? searxngUrl;

  const saveDeepSeek = (deepseek: Record<string, unknown>) =>
    form.save({ tools: { deepseek } });

  const saveProviderKey = (provider: KeyProvider, value: string) => {
    if (provider === "deepseek") {
      saveDeepSeek({ apiKey: value });
    } else {
      form.save({ tools: { [provider]: { apiKey: value } } });
    }
  };

  const saveKey = (provider: KeyProvider) => {
    const value = (keyDrafts[provider] ?? "").trim();
    if (!value) return;
    saveProviderKey(provider, value);
    setKeyDrafts((current) => ({ ...current, [provider]: "" }));
    form.notify("success", t("settings.tools.keySaved"));
  };

  const clearKey = (provider: KeyProvider) => {
    saveProviderKey(provider, "");
    setKeyDrafts((current) => ({ ...current, [provider]: "" }));
    form.notify("success", t("settings.tools.keyCleared"));
  };

  const commitSearxng = () => {
    if (searxngDraft === null) return;
    form.save({ tools: { searxng: { instanceUrl: searxngDraft.trim() } } });
    setSearxngDraft(null);
  };

  const keySetFor = (provider: KeyProvider) => {
    if (provider === "deepseek") return keySet;
    if (provider === "tavily") return tavily.apiKeySet === true;
    return voicerss.apiKeySet === true;
  };

  const keyHintFor = (provider: KeyProvider) => {
    if (provider === "tavily") return t("settings.tools.tavilyKeyHint");
    if (provider === "voicerss") return t("settings.tools.voicerssKeyHint");
    return t("settings.tools.apiKeyHint");
  };

  const renderKeyFields = (provider: KeyProvider, capability: Capability) => {
    const prefix = `tools-${capability}`;
    const keyUrl = toolApiKeyUrlFor(provider);
    const draft = keyDrafts[provider] ?? "";
    const apiKeySet = keySetFor(provider);
    return (
      <div
        className="st-tools-key-block"
        data-testid={`${prefix}-key-block`}
        data-provider={provider}
      >
        <Field
          label={
            <span className="st-key-label">
              {t("settings.tools.apiKey")}
              {keyUrl ? (
                <a
                  className="st-key-get"
                  data-testid={`${prefix}-key-link`}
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
              <InfoBadge
                tone={apiKeySet ? "ok" : "muted"}
                data-testid={`${prefix}-key-state`}
              >
                {apiKeySet
                  ? t("settings.tools.keySavedBadge")
                  : t("settings.tools.keyUnsavedBadge")}
              </InfoBadge>
            </span>
          }
          hint={keyHintFor(provider)}
        >
          <div className="st-inline-row st-tools-key-row">
            <input
              id={`${prefix}-api-key`}
              data-testid={`${prefix}-api-key`}
              type="password"
              className="st-input st-grow"
              spellCheck={false}
              autoComplete="new-password"
              value={draft}
              placeholder={
                apiKeySet
                  ? t("settings.tools.keyReplacePlaceholder")
                  : t("settings.tools.keyPlaceholder")
              }
              aria-label={`${provider === "deepseek" ? "DeepSeek" : provider === "tavily" ? "Tavily" : "VoiceRSS"} ${t("settings.tools.apiKey")}`}
              onChange={(event) =>
                setKeyDrafts((current) => ({ ...current, [provider]: event.target.value }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  saveKey(provider);
                }
              }}
            />
            <Button
              id={`${prefix}-save-key`}
              data-testid={`${prefix}-save-key`}
              type="button"
              variant="default"
              size="sm"
              disabled={!draft.trim()}
              onClick={() => saveKey(provider)}
            >
              {t("settings.tools.saveKey")}
            </Button>
            {apiKeySet ? (
              <Button
                id={`${prefix}-clear-key`}
                data-testid={`${prefix}-clear-key`}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => clearKey(provider)}
              >
                {t("settings.tools.clearKey")}
              </Button>
            ) : null}
          </div>
        </Field>
      </div>
    );
  };

  const providerOptions = (capability: Capability) =>
    (capability === "web" ? WEB_PROVIDERS : TTS_PROVIDERS).map((provider) => ({
      value: provider.id,
      testId: `tools-${capability}-provider-${provider.id}`,
      label: (
        <span className="st-tools-provider-option">
          <ProviderIcon id={provider.id} size={15} />
          <span>{"nameKey" in provider ? t(provider.nameKey) : provider.name}</span>
          {"badge" in provider && provider.badge ? (
            <span className="st-tools-free-badge">
              {provider.badge === "free"
                ? t("settings.tools.free")
                : t("settings.tools.freeTier")}
            </span>
          ) : null}
        </span>
      ),
    }));

  const voiceIdFor = (provider: string) => {
    const options = VOICE_OPTIONS[provider] ?? VOICE_OPTIONS.deepseek;
    if (provider === "google") {
      const value = google.tts?.voiceId ?? "";
      return options.find((option) => option.toLowerCase() === value.toLowerCase()) ?? "zh-CN";
    }
    if (provider === "voicerss") {
      const value = (voicerss.tts?.voiceId ?? "").toLowerCase();
      return options.includes(value) ? value : "zh-cn";
    }
    return tts.voiceId === "tide" ? "tide" : "stella";
  };

  const saveVoice = (provider: string, voiceId: string) => {
    if (provider === "deepseek") {
      saveDeepSeek({ tts: { voiceId } });
    } else if (provider === "google") {
      form.save({ tools: { google: { tts: { voiceId } } } });
    } else if (provider === "voicerss") {
      form.save({ tools: { voicerss: { tts: { voiceId } } } });
    }
  };

  const voices = VOICE_OPTIONS[ttsProvider] ?? VOICE_OPTIONS.deepseek;
  const activeVoice = voiceIdFor(ttsProvider);

  return (
    <div className="st-panel st-tools-panel" data-panel="tools" aria-labelledby="workspace-title" hidden={hidden}>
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
            onCheckedChange={(checked) => saveDeepSeek({ web: { enabled: checked === true } })}
          />
        }
      >
        <Field
          label={t("settings.tools.provider")}
          hint={t(`settings.tools.webProviderHint.${webProvider}`)}
        >
          <SegmentedControl
            ariaLabel={`${t("settings.tools.webTitle")} · ${t("settings.tools.provider")}`}
            value={webProvider}
            options={providerOptions("web")}
            onChange={(next) => form.save({ tools: { webProvider: next } })}
          />
        </Field>
        {webProvider === "deepseek" || webProvider === "tavily"
          ? renderKeyFields(webProvider, "web")
          : null}
        {webProvider === "searxng" ? (
          <Field label={t("settings.tools.searxngInstance")} hint={t("settings.tools.searxngInstanceHint")}>
            <input
              id="tools-searxng-instance"
              data-testid="tools-searxng-instance"
              type="url"
              className="st-input"
              spellCheck={false}
              value={searxngValue}
              placeholder="https://searxng.world"
              onChange={(event) => setSearxngDraft(event.target.value)}
              onBlur={commitSearxng}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitSearxng();
                }
              }}
            />
          </Field>
        ) : null}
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
              saveDeepSeek({ web: { count: next } });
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
              onCheckedChange={(checked) => saveDeepSeek({ web: { fetchPages: checked === true } })}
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
            onCheckedChange={(checked) => saveDeepSeek({ tts: { enabled: checked === true } })}
          />
        }
      >
        <Field
          label={t("settings.tools.provider")}
          hint={t(`settings.tools.ttsProviderHint.${ttsProvider}`)}
        >
          <SegmentedControl
            ariaLabel={`${t("settings.tools.ttsTitle")} · ${t("settings.tools.provider")}`}
            value={ttsProvider}
            options={providerOptions("tts")}
            onChange={(next) => form.save({ tools: { ttsProvider: next } })}
          />
        </Field>
        {ttsProvider === "deepseek" || ttsProvider === "voicerss"
          ? renderKeyFields(ttsProvider, "tts")
          : null}
        <Field
          label={t("settings.tools.ttsVoice")}
          hint={ttsProvider === "deepseek" ? t("settings.tools.ttsVoiceHint") : undefined}
        >
          <div
            className="st-tools-voices"
            role="radiogroup"
            aria-label={t("settings.tools.ttsVoice")}
          >
            {voices.map((voiceId) => {
              const active = activeVoice === voiceId;
              return (
                <button
                  key={voiceId}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-testid={`tools-tts-voice-${voiceId}`}
                  className={cn("st-tools-voice", active && "is-active")}
                  onClick={() => saveVoice(ttsProvider, voiceId)}
                >
                  {t(VOICE_LABEL[voiceId] ?? "settings.tools.ttsVoice")}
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
