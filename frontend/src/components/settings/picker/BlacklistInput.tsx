/* Application blacklist chips editor (legacy web/settings.js:4629-4666,
 * 5013-5044).
 *
 * Enter or blur adds the typed process name; Backspace on an empty input
 * removes the last entry; entries dedupe case-insensitively after dropping a
 * trailing `.exe`; one entry is capped at 120 chars and the list at 200.
 */
import { useState, type KeyboardEvent } from "react";

import { useSettingsForm } from "@/hooks/useSettingsForm";
import { useI18n } from "@/lib/i18n";

export const BLACKLIST_ENTRY_MAX = 120;
export const BLACKLIST_MAX = 200;

/** Lowercase without the trailing `.exe`, for duplicate detection only. */
export function normalizeProcessName(entry: string): string {
  return String(entry ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.exe$/, "");
}

export interface BlacklistInputProps {
  entries: string[];
  onChange: (next: string[]) => void;
  idPrefix?: string;
  ariaLabel?: string;
  placeholder?: string;
  removeAriaKey?: string;
  fullErrorKey?: string;
  chipDataAttr?: string;
  entryDataAttr?: string;
}

export function BlacklistInput({
  entries,
  onChange,
  idPrefix = "blacklist",
  ariaLabel,
  placeholder,
  removeAriaKey = "settings.aria.removeBlacklist",
  fullErrorKey = "settings.error.blacklistFull",
  chipDataAttr = "data-blacklist-chip",
  entryDataAttr = "data-blacklist-entry",
}: BlacklistInputProps) {
  const { t } = useI18n();
  const { notify } = useSettingsForm();
  const [draft, setDraft] = useState("");

  const add = (raw: string) => {
    const entry = raw.trim();
    if (!entry) return;
    if (entry.length > BLACKLIST_ENTRY_MAX) {
      notify("error", t("settings.error.processNameTooLong"));
      return;
    }
    const normalized = normalizeProcessName(entry);
    if (entries.some((item) => normalizeProcessName(item) === normalized)) {
      setDraft("");
      return;
    }
    if (entries.length >= BLACKLIST_MAX) {
      notify("error", t(fullErrorKey));
      return;
    }
    onChange([...entries, entry]);
    setDraft("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      add(draft);
      return;
    }
    if (event.key === "Backspace" && draft === "" && entries.length > 0) {
      onChange(entries.slice(0, -1));
    }
  };

  const chipsId = `${idPrefix}-chips`;
  const inputId = `${idPrefix}-input`;

  return (
    <div className="st-blacklist">
      <div className="st-chips" id={chipsId} data-testid={chipsId}>
        {entries.map((entry) => (
          <span key={entry} className="st-chip" {...{ [chipDataAttr]: entry }}>
            <span className="st-chip-text">{entry}</span>
            <button
              type="button"
              className="st-chip-remove"
              {...{ [entryDataAttr]: entry }}
              aria-label={t(removeAriaKey, { name: entry })}
              onClick={() => onChange(entries.filter((item) => item !== entry))}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <input
        id={inputId}
        type="text"
        className="st-input"
        aria-label={ariaLabel ?? t("settings.field.blacklist")}
        placeholder={placeholder ?? t("settings.placeholder.blacklist")}
        autoComplete="off"
        spellCheck={false}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (draft.trim()) add(draft);
        }}
      />
    </div>
  );
}
