/* Result panel: reading paper, source excerpt, streaming Markdown, follow-up
 * conversation, footer actions and resize grip.
 *
 * Every piece of behaviour mirrors web/picker.js: the controller owns the
 * streaming / follow-up state, this component only renders it and reports DOM
 * measurements (auto-height, scrolling, follow-up overlay) back to it.
 */
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Button as RareButton } from "@rare-ui/core";
import {
  ArrowRight,
  Copy,
  LoaderCircle,
  MessageSquarePlus,
  MoreHorizontal,
  Pin,
  RotateCcw,
  Square,
  Volume2,
  X,
} from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { LANGUAGES } from "@/lib/i18n/languages";
import { buildSourceLanguages, normalizeSourceLang } from "@/lib/quick/model";
import type { FollowupBlock, PickerController } from "@/lib/picker/controller";
import { FALLBACK_TARGET_LANG } from "@/lib/picker/model";
import type { PickerSpeech } from "@/hooks/usePickerSpeech";
import { cn } from "@/lib/utils";
import { TasteSelect } from "@/components/ui/TasteSelect";
import { StreamingMarkdown } from "@/components/ui/StreamingMarkdown";

import { FollowupOverlay } from "./FollowupOverlay";
import { SkillIcon } from "./SkillIcon";
import { SkillSwitch } from "./SkillSwitch";
import { PickerPanelMenu } from "./PickerMenu";

export interface PickerPanelProps {
  controller: PickerController;
  speech: PickerSpeech;
}

function resultState(
  controller: PickerController,
  streaming: boolean
): "loading" | "streaming" | "ready" | "stopped" | "error" | "empty" {
  const main = controller.state.main;
  if (main.kind === "error") return "error";
  if (main.tail.some((note) => note.kind === "stopped")) return "stopped";
  if (main.tail.some((note) => note.kind === "error")) return "error";
  if (main.loadingText) return "loading";
  if (streaming) return "streaming";
  if (main.raw) return "ready";
  return "empty";
}

function FollowupBlockView({
  block,
  controller,
  t,
  disabled,
}: {
  block: FollowupBlock;
  controller: PickerController;
  t: (key: string, params?: Record<string, unknown>) => string;
  disabled: boolean;
}) {
  return (
    <div
      className="pk-turn followup-block"
      data-testid="picker-followup-block"
      data-block-id={block.id}
    >
      <p className="pk-turn-question followup-question">
        {t("picker.followup.question", { question: block.question })}
      </p>
      {block.loading ? (
        <div className="pk-loading pk-turn-loading" data-testid="picker-followup-loading">
          <LoaderCircle size={14} className="pk-spinner" aria-hidden="true" />
          <span>{t("picker.loading.followup")}</span>
        </div>
      ) : null}
      {block.raw ? (
        <StreamingMarkdown
          className="pk-result-text pk-markdown pk-turn-answer followup-answer"
          data-testid="picker-followup-answer"
          text={block.raw}
          streaming={block.loading}
        />
      ) : null}
      {block.stopped ? (
        <p className="pk-stop-note" data-testid="picker-followup-stop-note">
          {t("picker.note.stopped")}
        </p>
      ) : null}
      {block.errorNote ? (
        <p className="pk-error-note" data-testid="picker-followup-repetition-note" role="alert">
          {block.errorNote}
        </p>
      ) : null}
      {block.failed ? (
        <div className="pk-turn-error followup-error" data-testid="picker-followup-error" role="alert">
          <p className="pk-turn-error-text followup-error-text">{block.failed.message}</p>
          {block.failed.hint ? (
            <p className="pk-turn-error-hint followup-error-hint">{block.failed.hint}</p>
          ) : null}
        </div>
      ) : null}
      {block.retryKind ? (
        <button
          type="button"
          className="pk-turn-retry followup-retry"
          data-testid="picker-followup-retry"
          disabled={disabled}
          onClick={() => controller.retryFollowup(block.id)}
        >
          {t("picker.action.retry")}
        </button>
      ) : null}
    </div>
  );
}

export function PickerPanel({ controller, speech }: PickerPanelProps) {
  const { t } = useI18n();
  const state = controller.state;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const followupRef = useRef<HTMLDivElement | null>(null);
  const [followupInset, setFollowupInset] = useState(0);

  const main = state.main;
  const streaming = controller.isStreaming();
  const mode = state.panelMode;
  const speakLabel = speech.speaking ? t("picker.action.stop") : t("picker.action.read");
  const copyDisabled = !controller.bodyHasText();
  const chatDisabled = copyDisabled && !state.text.trim();
  const showRetry = typeof state.panelRetry === "function";
  const stopDisabled = !streaming;
  const stateAttr = resultState(controller, streaming);
  const title = controller.titleText();
  const canSwitchSkill = controller.skillSwitchOptions().length > 1;
  const sourceOptions = buildSourceLanguages(t);
  const sourceValue = normalizeSourceLang(state.sourceLang, sourceOptions);
  const targetValue = state.pendingImageTarget
    ? ""
    : state.panelLang || state.targetLang || FALLBACK_TARGET_LANG;

  /* ---- Report DOM measurements / scrolling to the controller ----------- */
  useLayoutEffect(() => {
    controller.attachViewport({
      measure() {
        const panel = rootRef.current;
        const body = bodyRef.current;
        if (!panel || !body) return null;
        const stage = panel.closest(".pk-stage");
        const stageStyle = stage ? window.getComputedStyle(stage) : null;
        const stagePadY = stageStyle
          ? (parseFloat(stageStyle.paddingTop) || 0) + (parseFloat(stageStyle.paddingBottom) || 0)
          : 0;
        return {
          panelHeight: panel.getBoundingClientRect().height,
          bodyHeight: body.getBoundingClientRect().height,
          bodyScrollHeight: body.scrollHeight,
          stagePadY,
        };
      },
      isNearBottom() {
        const body = bodyRef.current;
        if (!body) return true;
        return body.scrollHeight - body.scrollTop - body.clientHeight < 40;
      },
      scrollToTop() {
        if (bodyRef.current) bodyRef.current.scrollTop = 0;
      },
      scrollToBottom() {
        const body = bodyRef.current;
        if (body) body.scrollTop = body.scrollHeight;
      },
    });
    return () => controller.attachViewport(null);
  }, [controller]);

  /* Explicit top/bottom scroll commands (new body, appended follow-up turns). */
  const scrollSeq = state.scrollRequest ? state.scrollRequest.seq : 0;
  useLayoutEffect(() => {
    const request = controller.state.scrollRequest;
    const body = bodyRef.current;
    if (!request || !body) return;
    body.scrollTop = request.target === "top" ? 0 : body.scrollHeight;
  }, [scrollSeq, controller]);

  /* Auto mode follows the streamed answer from the bottom while following is
   * enabled; wheel-up / keyboard scroll-up turns following off in the controller. */
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    if (state.panelOpen && state.panelMode === "auto" && state.autoPanelFollow) {
      body.scrollTop = body.scrollHeight;
    }
  });

  /* ---- Follow-up overlay height -> body bottom padding ----------------- */
  useLayoutEffect(() => {
    const overlay = followupRef.current;
    if (!state.followupVisible || !overlay) {
      setFollowupInset(0);
      return;
    }
    const measure = () => {
      const height = overlay.offsetHeight || 0;
      setFollowupInset(height ? Math.ceil(height + 14) : 0);
    };
    measure();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(overlay);
    }
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [
    state.followupVisible,
    state.suggestions,
    state.followupBusy,
    state.locale,
    state.followupInput,
  ]);

  useEffect(() => {
    if (state.panelOpen && state.panelMode === "auto") controller.resizePanelForContent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [followupInset, controller]);

  /* ---- Body interactions ------------------------------------------------ */
  const handleBodyClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as Element | null;
    const link = target && typeof target.closest === "function"
      ? (target.closest("a[data-external]") as HTMLAnchorElement | null)
      : null;
    if (!link) return;
    event.preventDefault();
    const href = String(link.getAttribute("href") || "");
    if (/^https?:\/\//i.test(href)) controller.openExternal(href);
  };

  const bodyStyle = followupInset ? { paddingBottom: `${followupInset}px` } : undefined;

  return (
    <div
      id="panel"
      ref={rootRef}
      hidden={!state.panelOpen}
      role="region"
      aria-label={title}
      data-testid="picker-panel"
      data-panel-mode={mode}
      data-dragging={state.panelDragging ? "true" : "false"}
      data-resizing={state.panelResizing ? "true" : "false"}
      className={cn(
        "pk-panel panel",
        mode === "scroll" ? "is-scroll-mode is-manual-size" : "is-auto-mode",
        state.panelDragging && "is-dragging-panel",
        state.panelResizing && "is-resizing-panel is-manual-size"
      )}
    >
      <header
        className={cn("pk-panel-head panel-head", state.panelLangVisible && "has-lang")}
        data-testid="picker-panel-head"
        onMouseDown={(event) => {
          if (state.skillSwitchOpen) {
            controller.closeSkillSwitch();
            return;
          }
          controller.beginPanelDrag(event.nativeEvent);
        }}
      >
        <div className="pk-panel-heading panel-head-title">
          {canSwitchSkill ? (
            <button
              type="button"
              className={cn(
                "pk-panel-emblem pk-skill-switch-trigger",
                state.skillSwitchOpen && "is-open"
              )}
              data-testid="picker-skill-switch"
              aria-haspopup="menu"
              aria-expanded={state.skillSwitchOpen}
              aria-label={`${t("picker.skillSwitch.label")} · ${title}`}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                controller.toggleSkillSwitch();
              }}
            >
              <SkillIcon icon={controller.panelEmblemIcon()} size={16} />
              <span className="pk-skill-switch-caret" aria-hidden="true" />
            </button>
          ) : (
            <span className="pk-panel-emblem" aria-hidden="true">
              <SkillIcon icon={controller.panelEmblemIcon()} size={16} />
            </span>
          )}
          <div className="pk-panel-heading-text">
            <span className="pk-panel-eyebrow" aria-hidden="true" />
            <h2 className="pk-panel-title panel-title" id="panel-title" data-testid="picker-panel-title">
              {title}
            </h2>
          </div>
        </div>

        <div
          className="pk-lang-control panel-lang-control"
          data-testid="picker-lang-control"
          hidden={!state.panelLangVisible}
        >
          <TasteSelect
            id="panel-source-lang"
            label={t("quick.lang.sourceAria")}
            value={sourceValue}
            testId="picker-source-lang"
            className="pk-select-wrap pk-source-wrap"
            triggerClassName="pk-select panel-source-lang"
            options={sourceOptions}
            onChange={(value) => controller.onSourceLanguageChange(value)}
          />
          <ArrowRight size={12} aria-hidden="true" className="pk-lang-arrow" />
          <TasteSelect
            id="panel-target-lang"
            label={t("picker.aria.targetLanguage")}
            value={targetValue}
            testId="picker-target-lang"
            className="pk-select-wrap"
            triggerClassName="pk-select panel-target-lang"
            options={[
              ...(state.pendingImageTarget
                ? [{ value: "", label: t("picker.lang.recognizing"), disabled: true, pending: true }]
                : []),
              ...LANGUAGES.map((language) => ({
                value: language.value,
                label:
                  t(`language.${language.value}`) === `language.${language.value}`
                    ? language.label
                    : t(`language.${language.value}`),
              })),
            ]}
            onChange={(value) => controller.onTargetLanguageChange(value)}
          />
        </div>

        <div className="pk-panel-actions panel-head-actions">
          <button
            type="button"
            className={cn("pk-icon-btn icon-btn", state.panelPinned && "is-active")}
            data-testid="picker-pin"
            aria-pressed={state.panelPinned}
            
            aria-label={state.panelPinned ? t("picker.action.unpin") : t("picker.action.pin")}
            onClick={() => controller.togglePanelPinned()}
          >
            <Pin size={15} aria-hidden="true" fill={state.panelPinned ? "currentColor" : "none"} />
          </button>
          <button
            type="button"
            className={cn("pk-icon-btn icon-btn", state.panelMenuOpen && "is-active")}
            data-testid="picker-panel-menu-toggle"
            aria-haspopup="menu"
            aria-expanded={state.panelMenuOpen}
            
            aria-label={t("picker.toolbar.more")}
            onClick={(event) => {
              event.stopPropagation();
              controller.togglePanelMenu();
            }}
          >
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="pk-icon-btn pk-icon-btn-quiet icon-btn"
            data-testid="picker-close"
            
            aria-label={t("picker.action.close")}
            onClick={() => controller.closePanel()}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      <SkillSwitch controller={controller} />
      <PickerPanelMenu controller={controller} t={t} />

      <div
        ref={bodyRef}
        className="pk-panel-body panel-body"
        data-testid="picker-body"
        data-state={stateAttr}
        tabIndex={-1}
        style={bodyStyle}
        onClick={handleBodyClick}
        onScroll={() => controller.handlePanelBodyScroll()}
        onWheel={(event) => controller.handlePanelBodyWheel(event.deltaY)}
        onKeyDown={(event) => controller.handlePanelBodyKeyDown(event.key)}
      >
        {main.kind === "error" ? (
          <div className="pk-error-panel panel-error" data-testid="picker-error" role="alert">
            <p className="pk-error-title error-title">{main.title}</p>
            <p className="pk-error-message error-message">{main.message}</p>
            {main.hint ? <p className="pk-error-hint error-hint">{main.hint}</p> : null}
            <div className="pk-error-actions error-actions">
              {main.canRetry ? (
                <RareButton
                  hierarchy="primary"
                  size="xs"
                  className="pk-rare-btn"
                  data-testid="picker-error-retry"
                  onClick={() => controller.retryPanel()}
                >
                  {t("picker.action.retry")}
                </RareButton>
              ) : null}
              <RareButton
                hierarchy="tertiary-gray"
                size="xs"
                className="pk-rare-btn"
                data-testid="picker-error-settings"
                onClick={() => controller.openSettings()}
              >
                {t("picker.action.openSettings")}
              </RareButton>
            </div>
          </div>
        ) : (
          <>
            {main.note ? (
              <p
                className={cn("pk-note panel-note", main.note.warn && "is-warn")}
                data-testid="picker-image-note"
              >
                {main.note.text}
              </p>
            ) : null}
            {main.source ? (
              <section className="pk-source" data-testid="picker-source">
                <span className="pk-source-label source-label">{t("picker.label.source")}</span>
                <p className="pk-source-text source-text">{main.source.text}</p>
              </section>
            ) : null}
            {main.loadingText ? (
              <div className="pk-loading" data-testid="picker-loading" role="status">
                <LoaderCircle size={14} className="pk-spinner" aria-hidden="true" />
                <span>{main.loadingText}</span>
              </div>
            ) : null}
            <div
              className={cn(
                "pk-result result-text",
                main.plain ? "pk-result-plain" : "pk-markdown"
              )}
              data-testid="picker-result"
              data-state={stateAttr}
              aria-live="polite"
              aria-busy={streaming}
            >
              {main.plain ? (
                main.raw
              ) : (
                <StreamingMarkdown
                  className="pk-markdown-inner"
                  text={main.raw}
                  streaming={streaming}
                />
              )}
            </div>
            {main.tail.map((note, index) =>
              note.kind === "stopped" ? (
                <p key={`stopped-${index}`} className="pk-stop-note stop-note" data-testid="picker-stop-note">
                  {note.text}
                </p>
              ) : (
                <p key={`error-${index}`} className="pk-error-note error-note" data-testid="picker-error-note" role="alert">
                  {note.text}
                </p>
              )
            )}
          </>
        )}

        {state.followups.map((block) => (
          <FollowupBlockView
            key={block.id}
            block={block}
            controller={controller}
            t={t}
            disabled={state.followupBusy || streaming}
          />
        ))}
      </div>

      <footer className="pk-panel-foot panel-foot" data-testid="picker-foot">
        <button
          type="button"
          className={cn("pk-foot-btn panel-foot-btn", speech.speaking && "is-active")}
          data-testid="picker-speak"
          
          aria-label={speakLabel}
          aria-pressed={speech.speaking}
          disabled={!state.panelSpeakText}
          onClick={() => controller.speakResult()}
        >
          <Volume2 size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="pk-foot-btn panel-foot-btn"
          data-testid="picker-copy"
          
          aria-label={t("picker.action.copy")}
          disabled={copyDisabled}
          onClick={() => controller.copyResult()}
        >
          <Copy size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="pk-foot-btn panel-foot-btn"
          data-testid="picker-chat"
          aria-label={t("picker.action.sendToChat")}
          disabled={chatDisabled}
          onClick={() => void controller.sendToChat()}
        >
          <MessageSquarePlus size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="pk-foot-btn panel-foot-btn"
          data-testid="picker-retry"
          
          aria-label={t("picker.action.retry")}
          hidden={!showRetry}
          onClick={() => controller.retryPanel()}
        >
          <RotateCcw size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={cn("pk-foot-btn pk-foot-stop panel-foot-btn panel-foot-stop", streaming && "is-streaming")}
          data-testid="picker-stop"
          
          aria-label={t("picker.action.stop")}
          disabled={stopDisabled}
          onClick={() => controller.stopActiveRequest()}
        >
          <Square size={11} fill="currentColor" aria-hidden="true" />
        </button>
        <span className="pk-foot-rule" aria-hidden="true" />
        <span
          className={cn("pk-foot-live", streaming && "is-live")}
          aria-hidden="true"
          data-testid="picker-live-indicator"
        />
      </footer>

      {state.followupVisible ? (
        <FollowupOverlay
          ref={followupRef}
          controller={controller}
          t={t}
          suggestions={state.suggestions}
          busy={state.followupBusy}
          value={state.followupInput}
        />
      ) : null}

      <div
        className="pk-resize-grip panel-resize-grip"
        data-testid="picker-resize-grip"
        hidden={mode !== "scroll"}
        role="separator"
        aria-label={t("picker.aria.resize")}
        
        onMouseDown={(event) => controller.beginPanelResize(event.nativeEvent)}
        onDoubleClick={(event) => controller.resetPanelSize(event)}
      />
    </div>
  );
}
