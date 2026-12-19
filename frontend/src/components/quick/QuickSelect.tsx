import { ChevronDown } from "lucide-react";

import type { LanguageOption } from "@/lib/quick/model";

interface Props {
  label: string;
  value: string;
  options: readonly LanguageOption[];
  disabled?: boolean;
  testId: string;
  className?: string;
  onChange: (value: string) => void;
}

/**
 * Native select styled for the workbench. Keeping the OS control preserves
 * keyboard search/selection and makes 67 source languages practical in a
 * compact floating window.
 */
export function QuickSelect({
  label,
  value,
  options,
  disabled,
  testId,
  className,
  onChange,
}: Props) {
  return (
    <span className={`qt-select-wrap ${className || ""}`}>
      <select
        className="qt-select"
        aria-label={label}
        title={label}
        value={value}
        disabled={disabled}
        data-testid={testId}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={12}
        strokeWidth={2}
        aria-hidden="true"
        className="pointer-events-none absolute right-2 text-ink-muted"
      />
    </span>
  );
}
