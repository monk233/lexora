/* Shared visual primitives for the settings workspace.
 *
 * A small local kit layered on the Lexora tokens: vertical field rows, a
 * segmented control that keeps the legacy tab / pressed aria contract, a native
 * select (keyboard search for the 39-language dropdown), a deterministic
 * progress meter, status pills and the toast stack. Rare UI supplies the badge
 * primitive; buttons come from shadcn/ui and Rare UI per call site.
 */
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Badge as RareBadge } from "@rare-ui/core";

import { useI18n, type TranslateFunction } from "@/lib/i18n";
import type { InlineMessage, ToastTone } from "@/lib/settings/types";
import { cn } from "@/lib/utils";

import { useSettingsForm, type SettingsToast } from "@/hooks/useSettingsForm";

/* ---- Inline messages ------------------------------------------------------ */

/** Resolve one inline notice at render time (language switches re-localize). */
export function noticeText(t: TranslateFunction, message: InlineMessage): string {
  let main = "";
  if (message.text) main = message.text;
  else if (message.key) main = t(message.key, message.params);
  if (message.hint) return main ? `${main}\n${message.hint}` : message.hint;
  return main;
}

/* ---- Badges / pills ------------------------------------------------------- */

export type Tone = "muted" | "ok" | "warn" | "error" | "accent";

const RARE_COLOR: Record<Tone, "gray" | "success" | "warning" | "error" | "brand"> = {
  muted: "gray",
  ok: "success",
  warn: "warning",
  error: "error",
  accent: "brand",
};

export interface InfoBadgeProps {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  id?: string;
  title?: string;
  "data-testid"?: string;
}

/** Status badge rendered with the Rare UI Badge primitive. */
export function InfoBadge({ tone = "muted", children, className, ...rest }: InfoBadgeProps) {
  return (
    <RareBadge
      color={RARE_COLOR[tone]}
      data-tone={tone}
      className={cn("st-badge", className)}
      {...rest}
    >
      {children}
    </RareBadge>
  );
}

/** Decorative tonal dot paired with a text label (never the only signal). */
export function StatusDot({ tone = "muted" }: { tone?: Tone }) {
  return <span aria-hidden="true" className="st-dot" data-tone={tone} />;
}

/* ---- Field ----------------------------------------------------------------- */

export interface FieldProps {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  /** Control shown at the right of the label row (switches, extra actions). */
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  controlClassName?: string;
  "data-testid"?: string;
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  action,
  children,
  className,
  controlClassName,
  ...rest
}: FieldProps) {
  const labelNode =
    htmlFor !== undefined ? (
      <label htmlFor={htmlFor} className="st-label">
        {label}
      </label>
    ) : (
      <span className="st-label">{label}</span>
    );
  return (
    <div className={cn("st-field", className)} {...rest}>
      <div className="st-field-head">
        <div className="st-field-text">
          {labelNode}
          {hint ? <p className="st-hint">{hint}</p> : null}
        </div>
        {action ? <div className="st-field-action">{action}</div> : null}
      </div>
      {children ? <div className={cn("st-field-control", controlClassName)}>{children}</div> : null}
      {error ? (
        <p role="alert" className="st-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/* ---- Segmented control ---------------------------------------------------- */

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  id?: string;
  title?: string;
  ariaLabel?: string;
  ariaControls?: string;
  badge?: ReactNode;
  data?: Record<string, string>;
  testId?: string;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  options: Array<SegmentOption<T>>;
  onChange: (value: T) => void;
  ariaLabel: string;
  /** "tab": role=tablist + role=tab + aria-selected. "pressed": aria-pressed. */
  mode?: "tab" | "pressed";
  className?: string;
  id?: string;
  disabled?: boolean;
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  mode = "pressed",
  className,
  id,
  disabled = false,
}: SegmentedControlProps<T>) {
  const isTab = mode === "tab";
  return (
    <div
      id={id}
      role={isTab ? "tablist" : "group"}
      aria-label={ariaLabel}
      className={cn("st-segmented", className)}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            id={option.id}
            role={isTab ? "tab" : undefined}
            aria-selected={isTab ? active : undefined}
            aria-pressed={isTab ? undefined : active}
            aria-label={option.ariaLabel}
            aria-controls={option.ariaControls}
            
            data-testid={option.testId}
            data-state={active ? "active" : "inactive"}
            className="st-segment"
            disabled={disabled}
            {...(option.data ?? {})}
            onClick={() => onChange(option.value)}
          >
            <span>{option.label}</span>
            {option.badge}
          </button>
        );
      })}
    </div>
  );
}

/* ---- Native select -------------------------------------------------------- */

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectControlProps {
  id?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  "data-testid"?: string;
}

export function SelectControl({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
  className,
  ...rest
}: SelectControlProps) {
  return (
    <span className={cn("st-select-wrap", className)}>
      <select
        id={id}
        className="st-select"
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.value)}
        {...rest}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown size={14} aria-hidden="true" className="st-select-chevron" />
    </span>
  );
}

/* ---- Progress ------------------------------------------------------------- */

export function clampPercent(value: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.min(100, numeric));
}

export interface ProgressMeterProps {
  value: number;
  ariaLabel: string;
  className?: string;
  "data-testid"?: string;
  fillTestId?: string;
  fillId?: string;
}

export function ProgressMeter({
  value,
  ariaLabel,
  className,
  fillTestId,
  fillId,
  ...rest
}: ProgressMeterProps) {
  const percent = clampPercent(value);
  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      className={cn("st-progress-track", className)}
      {...rest}
    >
      <div
        id={fillId}
        className="st-progress-fill"
        data-testid={fillTestId}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

/* ---- Panel card ----------------------------------------------------------- */

export interface PanelCardProps {
  children: ReactNode;
  title?: ReactNode;
  description?: string;
  action?: ReactNode;
  className?: string;
  "data-testid"?: string;
}

export function PanelCard({ children, title, description, action, className, ...rest }: PanelCardProps) {
  return (
    <section className={cn("st-card", className)} {...rest}>
      {title || action ? (
        <div className="st-card-head">
          <div className="st-card-head-text">
            {title ? <h3 className="st-card-title">{title}</h3> : null}
            {description ? <p className="st-card-desc">{description}</p> : null}
          </div>
          {action ? <div className="st-card-action">{action}</div> : null}
        </div>
      ) : null}
      <div className="st-card-body">{children}</div>
    </section>
  );
}

/* ---- Save status pill ------------------------------------------------------ */

export function SaveStatusPill() {
  const { status } = useSettingsForm();
  const { t } = useI18n();
  const label = status.message || t(`settings.saveStatus.${status.kind}`);
  return (
    <span
      id="save-status"
      role="status"
      aria-live="polite"
      data-state={status.kind}
      data-testid="save-status"
      className="st-save-pill"
    >
      <span aria-hidden="true" className="st-save-dot" />
      <span>{label}</span>
    </span>
  );
}

/* ---- Toasts ---------------------------------------------------------------- */

const TOAST_TONE_CLASS: Record<ToastTone, string> = {
  success: "st-toast-success",
  error: "st-toast-error",
  info: "st-toast-info",
};

export function ToastStack() {
  const { toasts, dismissToast } = useSettingsForm();
  const { t } = useI18n();
  return (
    <div className="st-toast-stack" aria-live="polite" data-testid="toast-stack">
      {toasts.map((toast: SettingsToast) => (
        <div
          key={toast.id}
          className={cn("st-toast", TOAST_TONE_CLASS[toast.tone])}
          data-tone={toast.tone}
          data-testid="toast"
          role={toast.tone === "error" ? "alert" : "status"}
        >
          <span className="st-toast-message">{toast.message}</span>
          <button
            type="button"
            className="st-toast-close"
            aria-label={t("common.close")}
            
            onClick={() => dismissToast(toast.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
