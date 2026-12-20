/* Reusable hover/focus information tooltip. The trigger is a real button so
 * keyboard and screen-reader users get the same explanation as mouse users.
 * The bubble is rendered in a document.body portal with fixed viewport
 * coordinates, so scrolling panels, cards with overflow clipping and stacking
 * contexts can never hide or crop it. No native `title` is used (which would
 * duplicate the styled tooltip). */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";

import { cn } from "@/lib/utils";

export type InfoTipPlacement = "top" | "bottom" | "left" | "right";

export interface InfoTipProps {
  /** Explanation revealed on hover/focus/click. */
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

const VIEWPORT_MARGIN = 8;
const GAP = 9;

interface TipCoords {
  top: number;
  left: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function computeCoords(
  trigger: HTMLElement,
  bubble: HTMLElement,
  placement: InfoTipPlacement
): TipCoords {
  const rect = trigger.getBoundingClientRect();
  const width = bubble.offsetWidth;
  const height = bubble.offsetHeight;
  let top = 0;
  let left = 0;
  switch (placement) {
    case "bottom":
      top = rect.bottom + GAP;
      left = rect.left + rect.width / 2 - width / 2;
      break;
    case "left":
      top = rect.top + rect.height / 2 - height / 2;
      left = rect.left - width - GAP;
      break;
    case "right":
      top = rect.top + rect.height / 2 - height / 2;
      left = rect.right + GAP;
      break;
    case "top":
    default:
      top = rect.top - height - GAP;
      left = rect.left + rect.width / 2 - width / 2;
      break;
  }
  return {
    top: clamp(top, VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN),
    left: clamp(left, VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN),
  };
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
  const [coords, setCoords] = useState<TipCoords | null>(null);
  const autoId = useId();
  const tipId = id ?? `${autoId}-tooltip`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);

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

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    const update = () => {
      const trigger = triggerRef.current;
      const bubble = bubbleRef.current;
      if (!trigger || !bubble) return;
      setCoords(computeCoords(trigger, bubble, placement));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, placement, content]);

  const bubbleStyle: CSSProperties = coords
    ? { top: coords.top, left: coords.left, visibility: "visible" }
    : { top: 0, left: 0, visibility: "hidden" };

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
      {typeof document !== "undefined"
        ? createPortal(
            <span
              ref={bubbleRef}
              id={tipId}
              role="tooltip"
              className="lx-infotip-bubble"
              data-testid={testId ? `${testId}-bubble` : undefined}
              data-placement={placement}
              hidden={!open}
              style={bubbleStyle}
            >
              {content}
            </span>,
            document.body
          )
        : null}
    </span>
  );
}
