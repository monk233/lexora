/* Floating follow-up composer + dynamic suggestion chips.
 *
 * Mirrors the legacy overlay (web/picker.css .panel-followup): it floats above
 * the result body, never consumes layout height. The parent reserves bottom
 * padding so the last streamed lines stay readable behind it.
 */
import { forwardRef, useEffect, useRef } from "react";
import { ArrowUp } from "lucide-react";

import type { PickerController } from "@/lib/picker/controller";
import { cn } from "@/lib/utils";

export interface FollowupOverlayProps {
  controller: PickerController;
  t: (key: string, params?: Record<string, unknown>) => string;
  suggestions: string[];
  busy: boolean;
  value: string;
}

export const FollowupOverlay = forwardRef<HTMLDivElement, FollowupOverlayProps>(
  function FollowupOverlay({ controller, t, suggestions, busy, value }, ref) {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const wasBusyRef = useRef(busy);

    /* Legacy setFollowupBusy(false) moved focus back to the input. */
    useEffect(() => {
      if (wasBusyRef.current && !busy && controller.state.panelOpen) {
        inputRef.current?.focus();
      }
      wasBusyRef.current = busy;
    }, [busy, controller]);

    return (
      <div
        ref={ref}
        className={cn("pk-followup", busy && "is-busy")}
        data-testid="picker-followup"
        data-busy={busy ? "true" : "false"}
      >
        {suggestions.length ? (
          <div className="pk-suggestions" data-testid="picker-suggestions" role="group">
            {suggestions.map((text) => (
              <button
                key={text}
                type="button"
                className="pk-suggestion"
                data-testid="picker-suggestion"
                disabled={busy}
                onClick={() => controller.submitFollowup(text)}
              >
                {text}
              </button>
            ))}
          </div>
        ) : null}
        <div className="pk-followup-row">
          <input
            ref={inputRef}
            type="text"
            className="pk-followup-input"
            data-testid="picker-followup-input"
            value={value}
            placeholder={t("picker.placeholder.followup")}
            aria-label={t("picker.aria.followup")}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            onChange={(event) => controller.setFollowupInput(event.target.value)}
            onMouseDown={() => controller.setInputActivated(true)}
            onFocus={() => controller.setInputActivated(true)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                controller.submitFollowup();
              }
            }}
          />
          <button
            type="button"
            className="pk-followup-send"
            data-testid="picker-followup-send"
            disabled={busy}
            onClick={() => controller.submitFollowup()}
          >
            <span>{t("picker.action.send")}</span>
            <ArrowUp size={13} aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }
);
