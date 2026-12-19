import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

export interface TasteSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  pending?: boolean;
}

export interface TasteSelectProps {
  id?: string;
  label: string;
  value: string;
  options: readonly TasteSelectOption[];
  disabled?: boolean;
  testId: string;
  className?: string;
  triggerClassName?: string;
  onChange: (value: string) => void;
}

/**
 * A theme-aware combobox with a styled, scrollbar-consistent menu.
 *
 * A visually hidden native <select> stays in the DOM as the form/automation
 * mirror (it keeps the legacy test ids, option counts and change events), while
 * pointer and keyboard users interact with the custom listbox below.
 */
export function TasteSelect({
  id,
  label,
  value,
  options,
  disabled,
  testId,
  className,
  triggerClassName,
  onChange,
}: TasteSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  );
  const selected = options[selectedIndex] ?? options[0];

  const positionMenu = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.max(rect.width, 180);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const estimatedHeight = Math.min(288, options.length * 34 + 14);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const top =
      spaceBelow >= Math.min(estimatedHeight, 180)
        ? rect.bottom + 4
        : Math.max(8, rect.top - estimatedHeight - 4);
    setMenuStyle({ position: "fixed", left, top, width, zIndex: 2500 });
  };

  useLayoutEffect(() => {
    if (!open) return;
    positionMenu();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onViewportChange = () => positionMenu();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onViewportChange);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const node = menuRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const select = (next: string) => {
    setOpen(false);
    onChange(next);
    triggerRef.current?.focus();
  };

  const move = (delta: number) => {
    if (!options.length) return;
    let next = activeIndex;
    for (let steps = 0; steps < options.length; steps += 1) {
      next = (next + delta + options.length) % options.length;
      if (!options[next].disabled) break;
    }
    setActiveIndex(next);
  };

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setActiveIndex(selectedIndex);
        setOpen(true);
      } else {
        move(event.key === "ArrowDown" ? 1 : -1);
      }
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) {
        const option = options[activeIndex];
        if (option && !option.disabled) select(option.value);
      } else {
        setActiveIndex(selectedIndex);
        setOpen(true);
      }
    } else if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(options.length - 1);
    }
  };

  return (
    <span className={cn("taste-select", className)}>
      <select
        id={id}
        className="taste-select-native"
        data-testid={testId}
        aria-label={label}
        tabIndex={-1}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((option) => (
          <option
            key={`${option.value}-${option.label}`}
            value={option.value}
            disabled={option.disabled}
            data-pending-target={option.pending ? "1" : undefined}
          >
            {option.label}
          </option>
        ))}
      </select>
      <button
        ref={triggerRef}
        type="button"
        className={cn("taste-select-trigger", triggerClassName)}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        data-testid={`${testId}-trigger`}
        disabled={disabled}
        onClick={() => {
          setActiveIndex(selectedIndex);
          setOpen((current) => !current);
        }}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="taste-select-label">{selected?.label ?? ""}</span>
        <ChevronDown className="taste-select-chevron" size={13} aria-hidden="true" />
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              className="taste-select-menu"
              role="listbox"
              aria-label={label}
              style={menuStyle}
            >
              {options.map((option, index) => (
                <button
                  key={`${option.value}-${option.label}`}
                  type="button"
                  role="option"
                  aria-selected={index === selectedIndex}
                  disabled={option.disabled}
                  data-index={index}
                  className={cn(
                    "taste-select-option",
                    index === activeIndex && "is-active",
                    index === selectedIndex && "is-selected"
                  )}
                  onMouseEnter={() => {
                    if (!option.disabled) setActiveIndex(index);
                  }}
                  onClick={() => {
                    if (!option.disabled) select(option.value);
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>,
            document.body
          )
        : null}
    </span>
  );
}
