import { TasteSelect } from "@/components/ui/TasteSelect";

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

/** Theme-aware language combobox with a styled, consistent scrollbar. */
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
    <TasteSelect
      label={label}
      value={value}
      options={options}
      disabled={disabled}
      testId={testId}
      className={`qt-select-wrap ${className || ""}`}
      triggerClassName="qt-select"
      onChange={onChange}
    />
  );
}
