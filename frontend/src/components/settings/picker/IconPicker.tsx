/* Icon picker for custom skills.
 *
 * Collapsed: preview + current key + "change icon" toggle. Expanded: an
 * English-key search over the bundled 202-icon SVG gallery, rendered as a
 * role=radiogroup with one role=radio per icon. Esc precedence follows legacy:
 * a non-empty search clears first and keeps the panel open; an empty search
 * closes the panel. Selecting an icon closes it and returns focus to the
 * toggle. The gallery scrolls internally instead of stretching the editor.
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Input } from "@rare-ui/core";

import { useI18n } from "@/lib/i18n";
import { CUSTOM_SKILL_ICON_SVGS } from "@/lib/settings/skill-icons";
import { CUSTOM_SKILL_ICON_KEYS, normalizeIconKey } from "@/lib/settings/skills";
import { cn } from "@/lib/utils";

/** Friendly names for the legacy v0.1.x icon keys. */
const FRIENDLY_LABEL_KEYS: Record<string, string> = {
  sparkles: "settings.icon.sparkles",
  "wand-sparkles": "settings.icon.wandSparkles",
  languages: "settings.icon.languages",
  "pen-line": "settings.icon.penLine",
  "book-open": "settings.icon.bookOpen",
  earth: "settings.icon.earth",
  code: "settings.icon.code",
  list: "settings.icon.list",
  "message-circle": "settings.icon.messageCircle",
  lightbulb: "settings.icon.lightbulb",
  quote: "settings.icon.quote",
  briefcase: "settings.icon.briefcase",
  star: "settings.icon.star",
  search: "settings.icon.search",
  "circle-help": "settings.icon.circleHelp",
  "volume-2": "settings.icon.volume2",
  copy: "settings.icon.copy",
};

export interface IconPickerProps {
  value: string;
  onChange: (icon: string) => void;
}

export function IconPicker({ value, onChange }: IconPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const toggleRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const selected = normalizeIconKey(value);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return CUSTOM_SKILL_ICON_KEYS;
    return CUSTOM_SKILL_ICON_KEYS.filter((key) => key.toLowerCase().includes(needle));
  }, [query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    searchRef.current?.focus();
    const current = gridRef.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);

  const close = () => {
    setOpen(false);
    setQuery("");
    toggleRef.current?.focus();
  };

  const choose = (key: string) => {
    onChange(normalizeIconKey(key));
    close();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopPropagation();
    if (query) {
      setQuery("");
      searchRef.current?.focus();
      return;
    }
    close();
  };

  const selectedLabelKey = FRIENDLY_LABEL_KEYS[selected];
  const friendlyTitle = selectedLabelKey
    ? t("settings.icon.title", { key: selected, label: t(selectedLabelKey) })
    : selected;

  return (
    <div className="st-icon-picker" data-testid="icon-picker" onKeyDown={onKeyDown}>
      <div className="st-icon-current-row">
        <span
          aria-hidden="true"
          id="custom-skill-icon-preview"
          className="st-icon-preview"
          data-testid="icon-picker-preview"
          dangerouslySetInnerHTML={{ __html: CUSTOM_SKILL_ICON_SVGS[selected] ?? "" }}
        />
        <span
          id="custom-skill-icon-current"
          className="st-icon-current"
          title={friendlyTitle}
        >
          {selected}
        </span>
        <button
          ref={toggleRef}
          id="toggle-icon-picker"
          type="button"
          aria-expanded={open}
          aria-controls="custom-skill-icon-panel"
          className="st-btn-secondary"
          onClick={() => {
            if (open) {
              setOpen(false);
              return;
            }
            setOpen(true);
          }}
        >
          {t(open ? "settings.action.hideIcons" : "settings.action.changeIcon")}
        </button>
      </div>

      <div
        id="custom-skill-icon-panel"
        className="st-icon-panel"
        hidden={!open}
      >
        <Input
          ref={searchRef}
          id="custom-skill-icon-search"
          type="search"
          value={query}
          placeholder={t("settings.placeholder.iconSearch")}
          aria-label={t("settings.field.iconSearch")}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div
          ref={gridRef}
          id="custom-skill-icons"
          role="radiogroup"
          aria-label={t("settings.field.iconGrid")}
          className="st-icon-grid"
        >
          {filtered.map((key) => {
            const checked = key === selected;
            const labelKey = FRIENDLY_LABEL_KEYS[key];
            const label = labelKey ? t(labelKey) : key;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={checked}
                aria-label={t("settings.aria.icon", { label })}
                title={key}
                data-icon-key={key}
                className={cn("st-icon-option", checked && "is-selected")}
                onClick={() => choose(key)}
                dangerouslySetInnerHTML={{ __html: CUSTOM_SKILL_ICON_SVGS[key] }}
              />
            );
          })}
        </div>
        <p id="custom-skill-icon-empty" className="st-hint" hidden={filtered.length > 0}>
          {t("settings.hint.iconEmpty")}
        </p>
      </div>
    </div>
  );
}
