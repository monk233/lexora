/* Settings dropdown with optional brand icon and searchable option list.
 * Built in-house because native <select> cannot render provider logos or a
 * search field reliably across the WebView. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Search } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface SettingsSelectOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

export interface SettingsSelectProps {
  id: string;
  value: string;
  options: SettingsSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  className?: string;
  "data-testid"?: string;
}

export function SettingsSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  searchable = false,
  searchPlaceholder,
  className,
  "data-testid": testId,
}: SettingsSelectProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const selected = options.find((option) => option.value === value) ?? options[0];
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return options;
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(needle) ||
        option.value.toLowerCase().includes(needle)
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    if (searchable) {
      window.setTimeout(() => searchRef.current?.focus(), 0);
    }
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open, searchable]);

  useEffect(() => {
    setActiveIndex(0);
  }, [open, query]);

  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery("");
    triggerRef.current?.focus();
  };
  const close = () => {
    setOpen(false);
    setQuery("");
    triggerRef.current?.focus();
  };
  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen(true);
    }
  };
  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (!searchable && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      if (filtered.length === 0) return;
      setActiveIndex((index) =>
        event.key === "ArrowDown"
          ? (index + 1) % filtered.length
          : (index - 1 + filtered.length) % filtered.length
      );
    }
  };
  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length) setActiveIndex((index) => (index + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length) {
        setActiveIndex((index) => (index - 1 + filtered.length) % filtered.length);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = filtered[activeIndex] ?? filtered[0];
      if (option) choose(option.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  return (
    <div
      ref={rootRef}
      className={cn("st-dropdown", open && "is-open", className)}
      data-testid={testId ? `${testId}-dropdown` : undefined}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="st-dropdown-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-testid={testId}
        data-value={selected?.value}
        onClick={() => setOpen((previous) => !previous)}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="st-dropdown-value">
          {selected?.icon}
          <span className="st-dropdown-label">{selected?.label ?? ""}</span>
        </span>
        <ChevronDown size={14} aria-hidden="true" className="st-dropdown-chevron" />
      </button>
      {open ? (
        <div
          className="st-dropdown-menu"
          role="listbox"
          aria-label={ariaLabel}
          onKeyDown={onMenuKeyDown}
        >
          {searchable ? (
            <label className="st-dropdown-search">
              <Search size={13} aria-hidden="true" />
              <input
                ref={searchRef}
                id={`${id}-search`}
                type="search"
                value={query}
                placeholder={searchPlaceholder ?? t("settings.action.searchModels")}
                aria-label={searchPlaceholder ?? t("settings.action.searchModels")}
                data-testid={testId ? `${testId}-search` : undefined}
                autoComplete="off"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onSearchKeyDown}
              />
            </label>
          ) : null}
          <div className="st-dropdown-options">
            {filtered.length === 0 ? (
              <p className="st-dropdown-empty">{t("settings.action.noMatchingOptions")}</p>
            ) : (
              filtered.map((option, index) => (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  className={cn(
                    "st-dropdown-option",
                    index === activeIndex && "is-active",
                    option.value === value && "is-selected"
                  )}
                  data-testid={testId ? `${testId}-option` : undefined}
                  data-value={option.value}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(option.value)}
                >
                  {option.icon ? <span className="st-dropdown-option-icon">{option.icon}</span> : null}
                  <span className="st-dropdown-option-label">{option.label}</span>
                  {option.value === value ? (
                    <Check size={13} aria-hidden="true" className="st-dropdown-check" />
                  ) : null}
                </button>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
