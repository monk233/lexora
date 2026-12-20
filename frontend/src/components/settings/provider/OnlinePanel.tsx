/* Translation service — online API panel (legacy web/settings.js:597-837,
 * 4405-4515, 4750-4788).
 *
 * Text inputs keep their draft in the shared store (500ms debounce, blur /
 * Enter flush) so fetch/test read the typed values before autosave lands.
 * Fetched model lists live only in an in-memory cache keyed by baseUrl + API
 * key (never on disk) and are cleared when the preset changes. The custom-model
 * input is a mode, not a stored sentinel: `__custom__` only reveals the input,
 * `__none__` writes the empty model name.
 */
import { useEffect, useRef, useState } from "react";
import { Input } from "@rare-ui/core";

import { ProviderIcon } from "@/components/chat/ProviderIcon";
import { Field, InfoBadge, noticeText, type Tone } from "@/components/settings/ui";
import { Button } from "@/components/ui/button";
import { SettingsSelect } from "./SettingsSelect";
import { useSettingsForm, useSettingsTextField } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";
import { formatMs } from "@/lib/settings/format";
import {
  CUSTOM_MODEL_FIELD,
  MODEL_CUSTOM,
  MODEL_NONE,
  buildModelOptions,
  cleanModels,
  modelCacheKey,
  modelPatch,
  readModels,
} from "@/lib/settings/online";
import {
  apiKeyUrlFor,
  PRESETS,
  presetHintKey,
  presetLabelKey,
  presetPatch,
  resolvePresetValue,
  validateBaseUrl,
} from "@/lib/settings/presets";
import type { InlineMessage } from "@/lib/settings/types";

interface TestBadge {
  tone: Tone;
  parts: InlineMessage[];
}

export function OnlinePanel() {
  const form = useSettingsForm();
  const { t } = useI18n();
  const online = form.settings?.provider.online;
  const savedModel = online?.model ?? "";
  const baseUrlValue = online?.baseUrl ?? "";
  const apiKeySet = online?.apiKeySet === true;
  const timeoutMs = online?.timeoutMs || 60000;
  const selectedPreset = resolvePresetValue(online?.preset ?? "");
  const keyUrl = apiKeyUrlFor(selectedPreset);

  const [customMode, setCustomMode] = useState(false);
  const [keyDraft, setKeyDraft] = useState("");
  const [fetching, setFetching] = useState(false);
  const [testing, setTesting] = useState(false);
  const [modelCache, setModelCache] = useState<Record<string, string[]>>({});
  const [modelHint, setModelHint] = useState<InlineMessage | null>(null);
  const [modelError, setModelError] = useState<InlineMessage | null>(null);
  const [testError, setTestError] = useState<InlineMessage | null>(null);
  const [testBadge, setTestBadge] = useState<TestBadge | null>(null);

  const fetchingRef = useRef(false);
  const testingRef = useRef(false);
  const customInputRef = useRef<HTMLInputElement | null>(null);

  const baseUrlField = useSettingsTextField({
    id: "online-base-url",
    value: baseUrlValue,
    build: (value) => ({ provider: { online: { baseUrl: value.trim() } } }),
  });
  const customField = useSettingsTextField({
    id: CUSTOM_MODEL_FIELD,
    value: savedModel,
    build: (value) => ({ provider: { online: { model: value.trim() } } }),
  });

  useEffect(() => {
    if (!customMode) return;
    const input = customInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [customMode]);

  if (!online) return null;

  const typedKey = keyDraft.trim();
  const credentialToken = typedKey || (apiKeySet ? "__saved__" : "");
  const draftCacheKey = modelCacheKey(baseUrlField.value.trim(), credentialToken);
  const persistedModels =
    !typedKey &&
    draftCacheKey === modelCacheKey(baseUrlValue, apiKeySet ? "__saved__" : "")
      ? cleanModels(online.models ?? [])
      : [];
  const models = modelCache[draftCacheKey] ?? persistedModels;
  const options = buildModelOptions({
    models,
    savedModel,
    customMode,
    labels: {
      none: t("settings.onlineModel.none"),
      current: (model) => t("settings.onlineModel.current", { model }),
      custom: t("settings.action.customModel"),
    },
  });
  const selectedModelValue = customMode ? MODEL_CUSTOM : savedModel || MODEL_NONE;

  const handlePresetChange = (value: string) => {
    /* Switching providers must never keep the previous provider's leftovers:
     * drop pending drafts so the optimistic preset values render immediately,
     * clear the key / model / fetched list / stale feedback. */
    form.cancelDraft("online-base-url");
    setKeyDraft("");
    form.cancelDraft(CUSTOM_MODEL_FIELD);
    setCustomMode(false);
    setModelCache({});
    setModelHint(null);
    setModelError(null);
    setTestBadge(null);
    setTestError(null);
    form.save(presetPatch(value));
  };

  const handleModelChange = (value: string) => {
    if (value === MODEL_CUSTOM) {
      form.cancelDraft(CUSTOM_MODEL_FIELD);
      setModelError(null);
      setCustomMode(true);
      return;
    }
    form.cancelDraft(CUSTOM_MODEL_FIELD);
    setCustomMode(false);
    setModelError(null);
    form.save(modelPatch(value));
  };

  const handleCustomBlur = () => {
    const trimmed = customField.value.trim();
    if (!trimmed || trimmed === savedModel.trim()) {
      /* Empty / unchanged custom name: cancel the pending draft before leaving
       * custom mode so no late timer can write the stored model back. */
      form.cancelDraft(CUSTOM_MODEL_FIELD);
      setCustomMode(false);
      return;
    }
    customField.onBlur();
  };

  const saveKey = () => {
    if (!typedKey) return;
    form.save({ provider: { online: { apiKey: typedKey } } });
    setKeyDraft("");
    form.notify("success", t("settings.onlineKey.saved"));
  };
  const clearKey = () => {
    form.save({ provider: { online: { apiKey: "" } } });
    setKeyDraft("");
    form.notify("success", t("settings.onlineKey.cleared"));
  };

  const handleFetchModels = async () => {
    if (fetchingRef.current) return;
    const validation = validateBaseUrl(baseUrlField.value);
    if (!validation.ok) {
      setModelHint(null);
      setModelError({ key: validation.key });
      return;
    }
    const apiKey = typedKey;
    const cacheCredential = apiKey.trim() || (apiKeySet ? "__saved__" : "");
    const key = modelCacheKey(validation.url, cacheCredential);
    fetchingRef.current = true;
    setFetching(true);
    setModelHint(null);
    setModelError(null);
    let result;
    try {
      result = await form.api.listOnlineModels({ baseUrl: validation.url, apiKey });
    } catch (error) {
      result = { ok: false, models: [], error: String(error), hint: "" };
    }
    fetchingRef.current = false;
    setFetching(false);
    if (result.ok) {
      const cleaned = cleanModels(result.models);
      const limits = result.limits && typeof result.limits === "object" ? result.limits : {};
      setModelCache((previous) => ({ ...previous, [key]: cleaned }));
      form.save({ provider: { online: { models: cleaned, modelLimits: limits } } });
      setModelError(null);
      setModelHint(
        cleaned.length
          ? { key: "settings.hint.modelsLoaded", params: { count: cleaned.length } }
          : { key: "settings.hint.modelsEmpty" }
      );
      return;
    }
    setModelError(
      result.error
        ? { text: result.error }
        : { key: "settings.error.fetchModels" }
    );
    setModelHint(
      result.hint
        ? { text: result.hint }
        : { key: "settings.hint.fetchModelsFallback" }
    );
  };

  const handleTestConnection = async () => {
    if (testingRef.current) return;
    const validation = validateBaseUrl(baseUrlField.value);
    if (!validation.ok) {
      setTestBadge(null);
      setTestError({ key: validation.key });
      return;
    }
    const apiKey = typedKey;
    const model = customMode ? customField.value.trim() : savedModel;
    testingRef.current = true;
    setTesting(true);
    setTestBadge(null);
    setTestError(null);
    let result;
    try {
      result = await form.api.testOnline({
        baseUrl: validation.url,
        apiKey,
        model,
        timeoutMs,
      });
    } catch (error) {
      result = { ok: false, error: String(error) };
    }
    testingRef.current = false;
    setTesting(false);
    if (result.ok) {
      const latencyMs = typeof result.latencyMs === "number" ? result.latencyMs : 0;
      const returned = cleanModels(readModels(result.models));
      const parts: InlineMessage[] = [
        { key: "settings.status.connected" },
        { text: formatMs(latencyMs) },
      ];
      if (returned.length) {
        parts.push({
          key: "settings.hint.modelsAvailable",
          params: { count: returned.length },
        });
        setModelCache((previous) => ({
          ...previous,
          [modelCacheKey(validation.url, apiKey.trim() || (apiKeySet ? "__saved__" : ""))]: returned,
        }));
        form.save({ provider: { online: { models: returned } } });
        setModelError(null);
        setModelHint({
          key: "settings.hint.modelsLoaded",
          params: { count: returned.length },
        });
        if (model && !returned.includes(model)) {
          setTestError({
            key: "settings.error.modelMissing",
            params: { model },
          });
        }
      }
      setTestBadge({ tone: "ok", parts });
      return;
    }
    const hint = typeof result.hint === "string" && result.hint ? result.hint : undefined;
    setTestBadge({ tone: "error", parts: [{ key: "settings.badge.connectionFailed" }] });
    setTestError({
      text: result.error ? String(result.error) : undefined,
      key: result.error ? undefined : "settings.error.testConnection",
      hint,
    });
  };

  const presetHint = t(presetHintKey(selectedPreset));

  return (
    <div data-testid="provider-online-panel" className="st-panel-stack">
      <Field
        label={t("settings.field.providerPreset")}
        htmlFor="online-preset"
        hint={presetHint}
      >
        <SettingsSelect
          id="online-preset"
          value={selectedPreset}
          options={PRESETS.map((preset) => ({
            value: preset.id,
            label: t(presetLabelKey(preset.id)),
            icon: <ProviderIcon id={preset.id} size={16} />,
          }))}
          onChange={handlePresetChange}
          ariaLabel={t("settings.field.providerPreset")}
          data-testid="online-preset"
        />
      </Field>

      <Field
        label={t("settings.field.baseUrl")}
        htmlFor="online-base-url"
        hint={t("settings.hint.baseUrl")}
      >
        <Input
          {...baseUrlField}
          id="online-base-url"
          type="url"
          spellCheck={false}
          autoComplete="off"
          placeholder="https://api.example.com/v1"
          onChange={(event) => {
            setModelHint(null);
            setModelError(null);
            baseUrlField.onChange(event);
          }}
        />
      </Field>

      <Field
        label={
          <span className="st-key-label">
            {t("settings.field.apiKey")}
            {keyUrl ? (
              <a
                className="st-key-get"
                data-testid="online-key-link"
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
        htmlFor="online-api-key"
        hint={t("settings.hint.apiKey")}
      >
        <div className="st-inline-row st-key-row">
          <input
            id="online-api-key"
            data-testid="online-api-key"
            type="password"
            className="st-input st-grow"
            spellCheck={false}
            autoComplete="new-password"
            value={keyDraft}
            placeholder={
              apiKeySet
                ? t("settings.onlineKey.replacePlaceholder")
                : t("settings.onlineKey.placeholder")
            }
            onChange={(event) => {
              setModelHint(null);
              setModelError(null);
              setKeyDraft(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                saveKey();
              }
            }}
          />
          <Button
            id="save-online-key"
            data-testid="save-online-key"
            type="button"
            variant="default"
            size="sm"
            disabled={!typedKey}
            onClick={saveKey}
          >
            {t("settings.onlineKey.save")}
          </Button>
          {apiKeySet ? (
            <Button
              id="clear-online-key"
              data-testid="clear-online-key"
              type="button"
              variant="outline"
              size="sm"
              onClick={clearKey}
            >
              {t("settings.onlineKey.clear")}
            </Button>
          ) : null}
        </div>
      </Field>

      <Field
        label={t("settings.field.modelName")}
        htmlFor="online-model"
        hint={t("settings.hint.modelName")}
      >
        <div className="st-inline-row">
          <SettingsSelect
            id="online-model"
            className="st-grow"
            value={selectedModelValue}
            options={options.map((option) => ({ value: option.value, label: option.label }))}
            onChange={handleModelChange}
            ariaLabel={t("settings.field.modelName")}
            searchable
            searchPlaceholder={t("settings.action.searchModels")}
            data-testid="online-model"
          />
          <Button
            id="fetch-online-models"
            type="button"
            variant="outline"
            disabled={fetching}
            onClick={() => {
              void handleFetchModels();
            }}
          >
            {fetching ? t("settings.status.fetching") : t("settings.action.fetchModels")}
          </Button>
        </div>
        {customMode ? (
          <Input
            {...customField}
            ref={customInputRef}
            id="online-model-custom"
            type="text"
            spellCheck={false}
            autoComplete="off"
            placeholder="deepseek-chat"
            aria-label={t("settings.field.customModelName")}
            onBlur={handleCustomBlur}
          />
        ) : null}
        <p
          id="online-model-hint"
          data-testid="online-model-hint"
          className="st-hint"
          hidden={!modelHint}
        >
          {modelHint ? noticeText(t, modelHint) : ""}
        </p>
        <p
          id="online-model-error"
          data-testid="online-model-error"
          role="alert"
          className="st-error"
          hidden={!modelError}
        >
          {modelError ? noticeText(t, modelError) : ""}
        </p>
      </Field>

      <Field
        label={t("settings.field.connection")}
        hint={t("settings.hint.connection")}
      >
        <div className="st-inline-row">
          <Button
            id="test-connection"
            type="button"
            variant="outline"
            disabled={testing}
            onClick={() => {
              void handleTestConnection();
            }}
          >
            {testing ? t("settings.status.testing") : t("settings.action.testConnection")}
          </Button>
          {testBadge ? (
            <InfoBadge
              id="test-badge"
              data-testid="test-badge"
              tone={testBadge.tone}
              className="st-test-badge"
            >
              {testBadge.parts.map((part) => noticeText(t, part)).join(" · ")}
            </InfoBadge>
          ) : null}
        </div>
        <p
          id="test-error"
          data-testid="test-error"
          role="alert"
          className="st-error"
          hidden={!testError}
          style={{ whiteSpace: "pre-line" }}
        >
          {testError ? noticeText(t, testError) : ""}
        </p>
      </Field>
    </div>
  );
}
