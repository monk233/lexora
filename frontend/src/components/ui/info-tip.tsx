/* Reusable hover/focus information tooltip. The trigger is a real button so
 * keyboard and screen-reader users get the same explanation as mouse users;
 * the bubble uses a portal-free absolutely positioned element and no native
 * `title` (which would duplicate the styled hint). */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Info } from "lucide-react";

import { cn } from "@/lib/utils";

export type InfoTipPlacement = "top" | "bottom" | "left" | "right";

export interface InfoTipProps {
  /** Explanation revealed on hover/focus/click or keyboard activation. */
  content: ReactNode;
  /** Accessible name for the trigger button, e.g. "查看性能模式说明". */
  label: string;
  placement?: InfoTipPlacement;
  className?: string;
  /** Optional data-testid for the trigger; the bubble uses `${testId}-bubble`. */
  testId?: string;
  /** Optional explicit id for the bubble; generated when omitted. */
  id?: string;
}

export function InfoTip({
  content,
  label,
  placement = "top",
  className,
  testId,
  id,
}: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const autoId = useId();
  const tipId = id ?? `${autoId}-tooltip`;
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <span
      className={cn("lx-infotip", className)}
      data-open={open ? "true" : "false"}
      data-placement={placement}
    >
      <button
        ref={triggerRef}
        type="button"
        className="lx-infotip-trigger"
        aria-label={label}
        aria-describedby={open ? tipId : undefined}
        aria-expanded={open}
        data-testid={testId}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
      >
        <Info size={13} strokeWidth={2} aria-hidden="true" />
      </button>
      <span
        id={tipId}
        role="tooltip"
        className="lx-infotip-bubble"
        data-testid={testId ? `${testId}-bubble` : undefined}
        data-placement={placement}
        hidden={!open}
      >
        {content}
      </span>
    </span>
  );
}
