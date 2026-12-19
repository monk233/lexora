/* Long-screenshot control bar (label `longshot-bar`, entry longshot-bar.html).
 *
 * The shell places this separate clickable window directly below the selection
 * (BAR_LOGICAL_WIDTH × BAR_LOGICAL_HEIGHT = 660 × 56 CSS px). It owns every
 * control: direction segmented switch, autoscroll toggle, tabular frame/size
 * readout (which doubles as the error toast slot), cancel and finish. The
 * preview window stays image-only (contract §11.14.4).
 */
import { useEffect, useState } from "react";
import {
  ArrowDownUp,
  ArrowLeftRight,
  Check,
  Play,
  Square,
  TriangleAlert,
  X,
} from "lucide-react";
import { Button as RareButton } from "@rare-ui/core";

import { useLongshotBar } from "@/hooks/useLongshotBar";
import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { longshotBarAPI } from "@/lib/longshot/api";
import { longshotInitialLocale, type LongshotApi } from "@/lib/longshot/model";
import { cn } from "@/lib/utils";

export interface LongshotBarWindowProps {
  api?: LongshotApi;
  initialLocale?: Locale;
}

export function LongshotBarWindow({
  api = longshotBarAPI,
  initialLocale,
}: LongshotBarWindowProps) {
  const [locale] = useState<Locale>(() =>
    normalizeLocale(initialLocale ?? longshotInitialLocale())
  );
  return (
    <I18nProvider locale={locale}>
      <LongshotBarBody api={api} />
    </I18nProvider>
  );
}

function LongshotBarBody({ api }: { api: LongshotApi }) {
  const { t } = useI18n();
  const { state, actions } = useLongshotBar({ api, t });

  useEffect(() => {
    document.title = t("longshot.windowTitle");
  }, [t]);

  const disabled = state.locked || !state.ready;
  const verticalActive = state.direction === "vertical";
  const horizontalActive = state.direction === "horizontal";

  return (
    <div className="ls-stage" data-testid="longshot-bar-root">
      <div
        className="ls-bar"
        id="ls-bar"
        role="toolbar"
        aria-label={t("longshot.bar.aria")}
        aria-busy={state.busy}
        data-testid="longshot-bar"
        data-busy={state.busy ? "true" : "false"}
        data-ready={state.ready ? "true" : "false"}
        data-done={state.done ? "true" : "false"}
      >
        <div className="ls-dir" role="group" aria-label={t("longshot.direction")}>
          <div
            className="ls-segmented"
            id="ls-directions"
            role="group"
            aria-label={t("longshot.direction.aria")}
          >
            <button
              type="button"
              className={cn("ls-seg", verticalActive && "is-active")}
              data-direction="vertical"
              data-testid="longshot-direction-vertical"
              aria-pressed={verticalActive}
              title={t("longshot.verticalHint")}
              disabled={disabled}
              onClick={() => actions.setDirection("vertical")}
            >
              <ArrowDownUp className="ls-icon" size={13} aria-hidden="true" />
              <span>{t("longshot.vertical")}</span>
            </button>
            <button
              type="button"
              className={cn("ls-seg", horizontalActive && "is-active")}
              data-direction="horizontal"
              data-testid="longshot-direction-horizontal"
              aria-pressed={horizontalActive}
              title={t("longshot.horizontalHint")}
              disabled={disabled}
              onClick={() => actions.setDirection("horizontal")}
            >
              <ArrowLeftRight className="ls-icon" size={13} aria-hidden="true" />
              <span>{t("longshot.horizontal")}</span>
            </button>
          </div>
        </div>

        <span className="ls-sep" aria-hidden="true" />

        <button
          type="button"
          id="ls-autoscroll"
          data-testid="longshot-autoscroll"
          className={cn("ls-auto", state.autoscroll && "is-active")}
          aria-pressed={state.autoscroll}
          title={state.autoscrollTitle}
          disabled={disabled}
          onClick={actions.toggleAutoscroll}
        >
          {state.autoscroll ? (
            <Square className="ls-icon" size={11} fill="currentColor" aria-hidden="true" />
          ) : (
            <Play className="ls-icon" size={12} aria-hidden="true" />
          )}
          <span id="ls-autoscroll-label" className="ls-auto-label">
            {state.autoscrollLabel}
          </span>
        </button>

        <span className="ls-sep" aria-hidden="true" />

        {/* The status slot is also the error-toast surface: a failure replaces
            the frame/size readout for 2.6s with a tone="error" message. */}
        <div className="ls-status-slot">
          {state.statusTone === "error" ? (
            <TriangleAlert className="ls-status-icon" size={13} aria-hidden="true" />
          ) : null}
          <span
            className="ls-status"
            id="ls-status"
            data-testid="longshot-status"
            data-tone={state.statusTone || undefined}
            role={state.statusTone === "error" ? "alert" : undefined}
            title={state.statusText}
          >
            {state.statusText}
          </span>
        </div>

        <div className="ls-actions">
          <RareButton
            type="button"
            hierarchy="tertiary-gray"
            size="xs"
            id="ls-cancel"
            data-testid="longshot-cancel"
            className="ls-action ls-action-cancel"
            title={t("longshot.cancelHint")}
            disabled={disabled}
            onClick={actions.cancel}
            leadingIcon={<X size={14} aria-hidden="true" />}
          >
            {t("common.cancel")}
          </RareButton>
          <RareButton
            type="button"
            hierarchy="primary"
            size="xs"
            id="ls-finish"
            data-testid="longshot-finish"
            className="ls-action ls-action-finish"
            title={t("longshot.finishHint")}
            aria-label={t("longshot.finish")}
            disabled={disabled}
            onClick={actions.finish}
            leadingIcon={<Check size={14} aria-hidden="true" />}
          >
            {t("longshot.finish")}
          </RareButton>
        </div>
      </div>
    </div>
  );
}
