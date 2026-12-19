/* Search skill engine picker: role=radiogroup with one radio per engine
 * (legacy `searchEnginePanel`, web/settings.js:2136-2176). Selecting saves
 * immediately. Host names are shown as secondary technical text. */
import { useI18n } from "@/lib/i18n";

export type SearchEngineValue = "google" | "baidu" | "bing";

export const SEARCH_ENGINES: Array<{
  value: SearchEngineValue;
  labelKey: string;
  host: string;
}> = [
  { value: "google", labelKey: "settings.searchEngine.google", host: "google.com" },
  { value: "baidu", labelKey: "settings.searchEngine.baidu", host: "baidu.com" },
  { value: "bing", labelKey: "settings.searchEngine.bing", host: "bing.com" },
];

export function normalizeSearchEngine(value: string): SearchEngineValue {
  const match = SEARCH_ENGINES.find((engine) => engine.value === value);
  return match ? match.value : "google";
}

export interface SearchEnginePanelProps {
  value: string;
  onChange: (engine: SearchEngineValue) => void;
  "data-testid"?: string;
}

export function SearchEnginePanel({ value, onChange, ...rest }: SearchEnginePanelProps) {
  const { t } = useI18n();
  const current = normalizeSearchEngine(value);

  return (
    <div className="st-search-panel" data-testid="search-engine-panel" {...rest}>
      <div
        role="radiogroup"
        aria-label={t("settings.aria.searchEngine")}
        className="st-search-engines"
      >
        {SEARCH_ENGINES.map((engine) => {
          const checked = engine.value === current;
          const name = t(engine.labelKey);
          return (
            <button
              key={engine.value}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={t("settings.aria.searchWith", { engine: name })}
              data-search-engine={engine.value}
              data-state={checked ? "active" : "inactive"}
              className="st-search-engine"
              onClick={() => onChange(engine.value)}
            >
              <span className="st-search-engine-name">{name}</span>
              <span className="st-search-engine-host">{engine.host}</span>
            </button>
          );
        })}
      </div>
      <p className="st-hint">{t("settings.hint.searchEngine")}</p>
    </div>
  );
}
