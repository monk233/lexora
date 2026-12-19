import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UIEvent } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Copy,
  History,
  LoaderCircle,
  Pin,
  Square,
  Volume2,
  X,
} from "lucide-react";

import { Button as RareButton } from "@rare-ui/core";

import { QuickHistoryDrawer } from "@/components/quick/QuickHistoryDrawer";
import { QuickSelect } from "@/components/quick/QuickSelect";
import { QuickToasts } from "@/components/quick/QuickToasts";
import { Button } from "@/components/ui/button";
import { useQuickDrag } from "@/hooks/useQuickDrag";
import {
  guessQuickLocale,
  useQuickTranslate,
} from "@/hooks/useQuickTranslate";
import { I18nProvider, useI18n, type Locale } from "@/lib/i18n";
import { LANGUAGES } from "@/lib/i18n/languages";
import { renderMarkdown } from "@/lib/markdown";
import {
  buildSourceLanguages,
  countChars,
  languageName,
  MAX_CHARS,
  MAX_WINDOW_HEIGHT,
  MIN_WINDOW_HEIGHT,
  normalizeSourceLang,
  normalizeTargetLang,
  QUICK_WIDTH,
  WINDOW_SCREEN_MARGIN,
  type QuickApi,
} from "@/lib/quick/model";
import { quickAPI } from "@/lib/quick/api";
import { cn } from "@/lib/utils";

const MIN_BODY_HEIGHT = 320;
const RESIZE_THROTTLE_MS = 120;

const ICON_BUTTON =
  "inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35";

function verticalPadding(style: CSSStyleDeclaration): number {
  return (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
}

export function QuickTranslateWindow({
  api = quickAPI,
  initialLocale,
}: {
  api?: QuickApi;
  initialLocale?: Locale;
}) {
  const [locale, setLocale] = useState<Locale>(
    () => initialLocale ?? guessQuickLocale()
  );
  return (
    <I18nProvider locale={locale}>
      <QuickTranslateBody api={api} onLocale={setLocale} />
    </I18nProvider>
  );
}

function QuickTranslateBody({
  api,
  onLocale,
}: {
  api: QuickApi;
  onLocale: (locale: Locale) => void;
}) {
  const { locale, t } = useI18n();
  const sourceRef = useRef<HTMLTextAreaElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const winRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const topbarRef = useRef<HTMLElement | null>(null);
  const resultPaneRef = useRef<HTMLElement | null>(null);
  const resultHeadRef = useRef<HTMLDivElement | null>(null);
  const resultScrollRef = useRef<HTMLDivElement | null>(null);
  const resultInnerRef = useRef<HTMLDivElement | null>(null);
  const resultFootRef = useRef<HTMLDivElement | null>(null);

  const session = useQuickTranslate({
    api,
    t,
    locale,
    onLocale,
    sourceRef,
    searchRef,
  });
  const { state, actions, speech } = session;
  const drag = useQuickDrag(api);
  const { config, raw, translating, error, historyOpen} = state;

  useEffect(() => {
    document.title = t("quick.windowTitle");
  }, [t]);

  const sourceOptions = useMemo(() => buildSourceLanguages(t), [t]);
  const targetOptions = useMemo(
    () =>
      LANGUAGES.map((language) => ({
        value: language.value,
        label: languageName(t, language.value, language.label),
      })),
    [t]
  );
  const sourceValue = normalizeSourceLang(config.sourceLang, sourceOptions);
  const targetValue = normalizeTargetLang(config.targetLang);
  const sourceCount = countChars(state.source);
  const resultCount = countChars(raw);
  const resultState = raw ? "ready" : translating ? "loading" : "empty";
  const speaking = speech.speaking;
  const speakLabel = speaking ? t("quick.result.speakStop") : t("quick.result.speak");

  /* ---- Adaptive window height (contract §6) ---- */
  const heightTimerRef = useRef<number | null>(null);
  const lastHeightRef = useRef(0);
  const scheduleHeight = useCallback(() => {
    if (heightTimerRef.current !== null) return;
    heightTimerRef.current = window.setTimeout(() => {
      heightTimerRef.current = null;
      const win = winRef.current;
      const shell = shellRef.current;
      const topbar = topbarRef.current;
      const pane = resultPaneRef.current;
      const header = resultHeadRef.current;
      const scroll = resultScrollRef.current;
      const inner = resultInnerRef.current;
      const footer = resultFootRef.current;
      if (!win || !shell || !topbar || !pane || !header || !scroll || !inner || !footer) {
        return;
      }
      const winStyle = window.getComputedStyle(win);
      const shellStyle = window.getComputedStyle(shell);
      const paneStyle = window.getComputedStyle(pane);
      const borderY =
        (parseFloat(shellStyle.borderTopWidth) || 0) +
        (parseFloat(shellStyle.borderBottomWidth) || 0);
      const chrome = verticalPadding(winStyle) + borderY + topbar.offsetHeight;
      const scrollGap = parseFloat(window.getComputedStyle(scroll).marginTop) || 0;
      const footerGap = parseFloat(window.getComputedStyle(footer).marginTop) || 0;
      const resultNeeded =
        verticalPadding(paneStyle) +
        header.offsetHeight +
        scrollGap +
        inner.offsetHeight +
        footerGap +
        footer.offsetHeight;
      const bodyNeeded = Math.max(MIN_BODY_HEIGHT, Math.ceil(resultNeeded));
      const available =
        typeof window.screen !== "undefined" &&
        Number.isFinite(window.screen.availHeight) &&
        window.screen.availHeight > 0
          ? window.screen.availHeight
          : MAX_WINDOW_HEIGHT + WINDOW_SCREEN_MARGIN;
      const maxHeight = Math.max(
        MIN_WINDOW_HEIGHT,
        Math.min(MAX_WINDOW_HEIGHT, available - WINDOW_SCREEN_MARGIN)
      );
      const desired = Math.min(
        maxHeight,
        Math.max(MIN_WINDOW_HEIGHT, Math.round(chrome + bodyNeeded))
      );
      if (desired === lastHeightRef.current) return;
      lastHeightRef.current = desired;
      void api.resize(QUICK_WIDTH, desired).then(
        (result) => {
          if (result && result.ok === false) {
            console.warn("[quicktranslate] resize failed:", result.error || "");
          } else if (result && typeof result.height === "number" && result.height > 0) {
            lastHeightRef.current = Math.round(result.height);
          }
        },
        (resizeError) => console.warn("[quicktranslate] resize failed:", resizeError)
      );
    }, RESIZE_THROTTLE_MS);
  }, [api]);

  useEffect(() => {
    scheduleHeight();
  }, [scheduleHeight, raw, translating, error, locale, state.source]);

  useEffect(() => {
    const onWindowResize = () => scheduleHeight();
    window.addEventListener("resize", onWindowResize);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(onWindowResize);
      for (const ref of [topbarRef, resultHeadRef, resultInnerRef, resultFootRef]) {
        if (ref.current) observer.observe(ref.current);
      }
    }
    return () => {
      window.removeEventListener("resize", onWindowResize);
      observer?.disconnect();
      if (heightTimerRef.current !== null) {
        window.clearTimeout(heightTimerRef.current);
        heightTimerRef.current = null;
      }
    };
  }, [scheduleHeight]);

  /* ---- Auto-follow only while the reader is at the bottom ---- */
  const stickToBottomRef = useRef(true);
  useEffect(() => {
    const node = resultScrollRef.current;
    if (!node) return;
    if (translating) {
      stickToBottomRef.current = true;
      node.scrollTop = node.scrollHeight;
    } else if (stickToBottomRef.current) {
      node.scrollTop = node.scrollHeight;
    }
  }, [raw, translating, error]);

  const onResultScroll = (event: UIEvent<HTMLDivElement>) => {
    const node = event.currentTarget;
    stickToBottomRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
  };

  const swapDisabled = translating || sourceValue === "auto";
  const swapLabel = sourceValue === "auto" ? t("quick.action.swapDisabled") : t("quick.action.swap");
  const pinLabel = config.pinned ? t("quick.action.unpin") : t("quick.action.pin");
  const translateLabel = translating
    ? t("quick.action.stopAria")
    : t("quick.action.translateAria");

  return (
    <div
      ref={winRef}
      className="qt-win relative h-full w-full overflow-hidden p-2 font-ui text-ink"
      data-testid="quick-window"
    >
      <div
        ref={shellRef}
        className="qt-shell mx-auto flex h-full w-full max-w-[900px] flex-col overflow-hidden rounded-[26px] border border-border-strong bg-card shadow-float"
      >
        <header
          ref={topbarRef}
          data-testid="quick-topbar"
          className={cn(
            "flex h-14 shrink-0 select-none items-center justify-between gap-2 border-b border-border px-3.5",
            drag.dragging ? "cursor-grabbing" : "cursor-grab"
          )}
          onMouseDown={drag.onMouseDown}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <div
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[11px] bg-foreground font-display text-sm font-semibold text-card"
            >
              译
            </div>
            <span className="qt-lang-label hidden shrink-0 pl-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted min-[760px]:inline">
              {t("quick.lang.label")}
            </span>
            <QuickSelect
              label={t("quick.lang.sourceAria")}
              value={sourceValue}
              options={sourceOptions}
              disabled={translating}
              testId="quick-source-lang"
              onChange={(value) => void actions.changeSourceLang(value)}
            />
            <ArrowRight size={14} aria-hidden="true" className="shrink-0 text-ink-muted" />
            <QuickSelect
              label={t("quick.lang.targetAria")}
              value={targetValue}
              options={targetOptions}
              disabled={translating}
              testId="quick-target-lang"
              onChange={(value) => void actions.changeTargetLang(value)}
            />
            <button
              type="button"
              data-testid="quick-swap"
              title={swapLabel}
              aria-label={swapLabel}
              disabled={swapDisabled}
              className={cn(
                ICON_BUTTON,
                "h-7 w-7 shrink-0 rounded-lg hover:bg-accent hover:text-primary"
              )}
              onClick={() => actions.swapLanguages()}
            >
              <ArrowLeftRight size={14} aria-hidden="true" />
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-testid="quick-pin"
              className={cn(
                "h-8 w-8 rounded-full text-ink-muted hover:bg-muted hover:text-foreground",
                config.pinned && "bg-accent text-primary hover:bg-accent hover:text-primary"
              )}
              title={pinLabel}
              aria-label={pinLabel}
              aria-pressed={config.pinned}
              onClick={() => actions.togglePin()}
            >
              <Pin size={15} aria-hidden="true" fill={config.pinned ? "currentColor" : "none"} />
            </Button>
            <RareButton
              hierarchy="tertiary-gray"
              size="sm"
              data-testid="quick-history-toggle"
              leadingIcon={<History size={14} aria-hidden="true" />}
              aria-haspopup="dialog"
              aria-expanded={historyOpen}
              onClick={() => actions.toggleHistory()}
            >
              {t("quick.action.history")}
            </RareButton>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-testid="quick-close"
              className="h-8 w-8 rounded-full text-ink-muted hover:bg-muted hover:text-foreground"
              title={t("quick.action.close")}
              aria-label={t("quick.action.closeAria")}
              onClick={() => actions.hideWindow()}
            >
              <X size={16} aria-hidden="true" />
            </Button>
          </div>
        </header>

        <div className="grid min-h-[320px] flex-1 grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] overflow-hidden">
          <section
            className="flex min-h-0 min-w-0 flex-col px-4 pb-4 pt-4 sm:px-5"
            aria-labelledby="quick-source-title"
          >
            <div className="flex h-8 shrink-0 items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <span
                  aria-hidden="true"
                  className="font-mono text-[10px] font-semibold tracking-[0.14em] text-ink-muted"
                >
                  01
                </span>
                <h2
                  id="quick-source-title"
                  className="font-display text-[15px] font-semibold tracking-tight text-foreground"
                >
                  {t("quick.source.title")}
                </h2>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  data-testid="quick-source-count"
                  className={cn(
                    "font-mono text-[11px] tabular-nums text-ink-muted",
                    sourceCount > MAX_CHARS && "text-danger"
                  )}
                >
                  {t("quick.source.count", { count: sourceCount, limit: MAX_CHARS })}
                </span>
                <button
                  type="button"
                  data-testid="quick-source-clear"
                  disabled={translating}
                  className="h-6 rounded-md px-1.5 text-[11px] font-medium text-ink-muted transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35"
                  onClick={() => actions.clearPanel()}
                >
                  {t("quick.source.clear")}
                </button>
              </div>
            </div>

            <div className="mt-3 flex min-h-0 flex-1 flex-col rounded-2xl border border-border bg-card px-3 py-2.5 transition-colors focus-within:border-border-strong focus-within:ring-2 focus-within:ring-accent">
              <textarea
                ref={sourceRef}
                data-testid="quick-source"
                className="qt-textarea min-h-0 w-full flex-1 resize-none overflow-y-auto border-0 bg-transparent p-0 text-[15px] leading-7 text-foreground outline-none placeholder:text-ink-muted"
                value={state.source}
                maxLength={MAX_CHARS}
                spellCheck={false}
                readOnly={translating}
                placeholder={t("quick.source.placeholder")}
                aria-label={t("quick.source.aria")}
                onChange={(event) => actions.setSource(event.target.value)}
              />
            </div>

            <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-2">
              <span className="hidden text-[10px] leading-4 text-ink-muted sm:block">
                {t("quick.source.limitHint", {
                  count: LANGUAGES.length,
                  limit: MAX_CHARS,
                })}
              </span>
              <div className="ml-auto flex items-center gap-2">
                <kbd className="qt-kbd font-mono text-[10px] font-medium text-ink-muted">
                  Ctrl+Enter
                </kbd>
                <Button
                  type="button"
                  data-testid="quick-translate"
                  variant={translating ? "outline" : "default"}
                  size="lg"
                  className="h-9 rounded-xl px-4 text-xs font-semibold"
                  aria-label={translateLabel}
                  title={translateLabel}
                  onClick={() => {
                    if (translating) actions.stopTranslate(true);
                    else actions.startTranslate();
                  }}
                >
                  {translating ? (
                    <>
                      <Square size={11} fill="currentColor" aria-hidden="true" />
                      {t("quick.action.stop")}
                    </>
                  ) : (
                    <>
                      {t("quick.action.translate")}
                      <ArrowUpRight size={14} aria-hidden="true" />
                    </>
                  )}
                </Button>
              </div>
            </div>
          </section>

          <section
            ref={resultPaneRef}
            className="flex min-h-0 min-w-0 flex-col border-l border-border bg-background px-4 pb-4 pt-4 sm:px-5"
            aria-labelledby="quick-result-title"
          >
            <div
              ref={resultHeadRef}
              className="flex h-8 shrink-0 items-center justify-between gap-2"
            >
              <div className="flex items-baseline gap-2">
                <span
                  aria-hidden="true"
                  className="font-mono text-[10px] font-semibold tracking-[0.14em] text-primary"
                >
                  02
                </span>
                <h2
                  id="quick-result-title"
                  className="font-display text-[15px] font-semibold tracking-tight text-foreground"
                >
                  {t("quick.result.title")}
                </h2>
              </div>
              <div className="flex items-center gap-1">
                <span
                  data-testid="quick-result-count"
                  className="font-mono text-[11px] tabular-nums text-ink-muted"
                >
                  {t("quick.result.count", { count: resultCount })}
                </span>
                <button
                  type="button"
                  data-testid="quick-speak"
                  disabled={!raw && !speaking}
                  aria-pressed={speaking}
                  aria-label={speakLabel}
                  title={speakLabel}
                  className={cn(
                    ICON_BUTTON,
                    "h-7 w-7",
                    speaking && "bg-accent text-primary hover:bg-accent hover:text-primary"
                  )}
                  onClick={() => speech.toggleSpeakResult(raw)}
                >
                  <Volume2 size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  data-testid="quick-copy"
                  disabled={!raw}
                  aria-label={t("quick.result.copy")}
                  title={t("quick.result.copy")}
                  className={cn(ICON_BUTTON, "h-7 w-7")}
                  onClick={() => actions.copyResult()}
                >
                  <Copy size={14} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div
              ref={resultScrollRef}
              className="qt-result-scroll mt-3 min-h-0 flex-1 overflow-y-auto"
              onScroll={onResultScroll}
            >
              <div
                ref={resultInnerRef}
                data-testid="quick-result"
                data-state={resultState}
                aria-live="polite"
                aria-busy={translating}
                className="qt-result-inner min-h-[168px] rounded-2xl border border-border bg-card px-4 py-4"
              >
                {resultState === "loading" ? (
                  <div className="flex min-h-[136px] items-center justify-center gap-2 text-xs text-ink-muted">
                    <LoaderCircle size={15} aria-hidden="true" className="animate-spin" />
                    <span>{t("quick.loading")}</span>
                  </div>
                ) : resultState === "ready" ? (
                  <div
                    className="qt-markdown"
                    // renderMarkdown escapes HTML before applying its Markdown subset.
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(raw) }}
                  />
                ) : (
                  <div className="flex min-h-[136px] flex-col items-start justify-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="mb-1 flex h-9 w-9 items-center justify-center rounded-xl border border-border bg-background font-display text-[13px] font-semibold text-ink-muted"
                    >
                      Aa
                    </span>
                    <p className="font-display text-[15px] font-semibold tracking-tight text-foreground">
                      {t("quick.empty.title")}
                    </p>
                    <p className="text-[11px] leading-5 text-ink-muted">
                      {t("quick.empty.hint")}
                    </p>
                  </div>
                )}

                {error ? (
                  <div
                    role="alert"
                    data-testid="quick-error"
                    className="qt-error mt-3 flex flex-wrap items-start justify-between gap-3 rounded-xl px-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-xs font-medium leading-5 text-foreground">
                        {error.message || t("quick.error.title")}
                      </p>
                      {error.hint ? (
                        <p className="mt-0.5 break-words text-[11px] leading-5 text-ink-muted">
                          {error.hint}
                        </p>
                      ) : null}
                    </div>
                    <RareButton
                      hierarchy="secondary-gray"
                      size="xs"
                      data-testid="quick-retry"
                      onClick={() => actions.startTranslate()}
                    >
                      {t("quick.error.retry")}
                    </RareButton>
                  </div>
                ) : null}
              </div>
            </div>

            <div
              ref={resultFootRef}
              className="mt-3 flex h-6 shrink-0 items-center justify-between gap-2 text-[11px] text-ink-muted"
            >
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn(
                    "qt-live-dot inline-block h-1.5 w-1.5 rounded-full bg-ink-muted",
                    translating && "qt-live-dot-active bg-primary"
                  )}
                />
                <span data-testid="quick-elapsed" className="font-mono tabular-nums">
                  {session.elapsedText}
                </span>
              </span>
              {speaking ? (
                <span className="flex items-center gap-1 text-primary">
                  <Volume2 size={12} aria-hidden="true" />
                  {t("quick.result.speakStop")}
                </span>
              ) : null}
            </div>
          </section>
        </div>
      </div>

      {historyOpen ? (
        <QuickHistoryDrawer
          locale={locale}
          t={t}
          entries={state.history}
          query={state.historyQuery}
          armed={state.historyClearArmed}
          sourceLanguages={sourceOptions}
          searchRef={searchRef}
          onClose={() => actions.closeHistory()}
          onQuery={actions.setHistoryQuery}
          onBackfill={actions.backfillHistory}
          onDelete={actions.deleteHistoryEntry}
          onClear={actions.handleHistoryClear}
        />
      ) : null}

      <QuickToasts toasts={session.toasts} />
    </div>
  );
}
