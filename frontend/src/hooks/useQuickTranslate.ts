import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import { normalizeLocale, type Locale } from "@/lib/i18n";
import {
  buildSourceLanguages,
  DEFAULT_QUICK_CONFIG,
  formatElapsedText,
  makeRequestId,
  MAX_HISTORY,
  normalizeInput,
  normalizeSourceLang,
  normalizeTargetLang,
  type QuickApi,
  type QuickConfig,
  type QuickHistoryEntry,
  type QuickLocalePayload,
  type QuickStreamEvent,
} from "@/lib/quick/model";
import { createQuickState, quickReducer, type QuickError } from "@/lib/quick/state";

import { useQuickSpeech, type ToastFn, type ToastTone } from "./useQuickSpeech";

type Translate = (key: string, params?: Record<string, string | number>) => string;

export interface QuickToast {
  id: number;
  message: string;
  tone: ToastTone;
}

interface Options {
  api: QuickApi;
  t: Translate;
  locale: Locale;
  onLocale: (locale: Locale) => void;
  sourceRef: React.RefObject<HTMLTextAreaElement>;
  searchRef: React.RefObject<HTMLInputElement>;
}

export function parseQuickLocale(value: unknown): Locale | null {
  const raw = String(value == null ? "" : value).trim().toLowerCase();
  if (raw.startsWith("zh")) return "zh";
  if (raw.startsWith("en")) return "en";
  return null;
}

export function guessQuickLocale(): Locale {
  const htmlLang =
    typeof document !== "undefined" ? document.documentElement.lang : "";
  const navigatorLang =
    typeof navigator !== "undefined" ? navigator.language : "";
  return normalizeLocale(htmlLang || navigatorLang);
}

export function useQuickTranslate({ api, t, locale, onLocale, sourceRef, searchRef }: Options) {
  const [state, dispatch] = useReducer(quickReducer, undefined, createQuickState);
  const [toasts, setToasts] = useState<QuickToast[]>([]);
  const stateRef = useRef(state);
  stateRef.current = state;
  const configRef = useRef<QuickConfig>({ ...DEFAULT_QUICK_CONFIG });
  const translatingRef = useRef(false);
  const requestIdRef = useRef("");
  const startedAtRef = useRef(0);
  const armedRef = useRef(false);
  const armTimerRef = useRef<number | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const onLocaleRef = useRef(onLocale);
  onLocaleRef.current = onLocale;

  const toastSeqRef = useRef(0);
  const toastTimersRef = useRef<Map<number, number>>(new Map());
  const dismissToast = useCallback((id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);
  const toast = useCallback<ToastFn>(
    (message, tone = "info") => {
      const id = ++toastSeqRef.current;
      const item: QuickToast = { id, message: String(message == null ? "" : message), tone };
      setToasts((current) => [...current.slice(-3), item]);
      const timer = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((current) => current.filter((entry) => entry.id !== id));
      }, 4000);
      toastTimersRef.current.set(id, timer);
    },
    []
  );

  const toastRef = useRef(toast);
  toastRef.current = toast;
  const speech = useQuickSpeech(toast, () => tRef.current);

  const updateConfig = useCallback((next: QuickConfig) => {
    configRef.current = next;
    dispatch({ type: "config", config: next });
  }, []);

  const clearArmTimer = useCallback(() => {
    if (armTimerRef.current !== null) {
      window.clearTimeout(armTimerRef.current);
      armTimerRef.current = null;
    }
  }, []);

  const resetClearArmed = useCallback(() => {
    clearArmTimer();
    armedRef.current = false;
    dispatch({ type: "history-armed", value: false });
  }, [clearArmTimer]);

  const refreshHistory = useCallback(async () => {
    try {
      const result = await api.historyList();
      if (!result || result.ok === false) return;
      const entries = Array.isArray(result.entries)
        ? (result.entries as QuickHistoryEntry[]).slice(0, MAX_HISTORY)
        : [];
      dispatch({ type: "history", entries });
    } catch {
      /* A failed history refresh must not interrupt translation. */
    }
  }, [api]);

  const refreshConfig = useCallback(async (): Promise<boolean> => {
    let result;
    try {
      result = await api.ready();
    } catch (error) {
      toastRef.current(String(error || tRef.current("quick.toast.readConfigFailed")), "error");
      return false;
    }
    if (!result || result.ok === false) {
      toastRef.current(
        (result && result.error) || tRef.current("quick.toast.readConfigFailed"),
        "error"
      );
      return false;
    }
    const quick = result.quick && typeof result.quick === "object" ? result.quick : {};
    const currentT = tRef.current;
    const normalized: QuickConfig = {
      enabled: quick.enabled !== false,
      hotkey: String(quick.hotkey || "Alt+Space"),
      sourceLang: normalizeSourceLang(quick.sourceLang, buildSourceLanguages(currentT)),
      targetLang: normalizeTargetLang(quick.targetLang),
      prompt: String(quick.prompt || ""),
      wordLookupPrompt: String(quick.wordLookupPrompt || ""),
      pinned: !!quick.pinned,
    };
    updateConfig(normalized);
    const nextLocale = parseQuickLocale(result.locale);
    if (nextLocale && nextLocale !== localeRef.current) {
      localeRef.current = nextLocale;
      onLocaleRef.current(nextLocale);
    }
    return true;
  }, [api, updateConfig]);

  const failTranslate = useCallback((requestId: string, message: string, hint: string) => {
    if (!translatingRef.current || requestIdRef.current !== requestId) return;
    translatingRef.current = false;
    requestIdRef.current = "";
    const currentT = tRef.current;
    const error: QuickError = {
      message: String(message == null ? "" : message) || currentT("quick.error.title"),
      hint: String(hint == null ? "" : hint),
    };
    dispatch({ type: "fail", error });
    toastRef.current(error.message, "error");
    sourceRef.current?.focus();
  }, [sourceRef]);

  const finishTranslate = useCallback((requestId: string, elapsedMs?: number) => {
    if (!translatingRef.current || requestIdRef.current !== requestId) return;
    translatingRef.current = false;
    requestIdRef.current = "";
    const elapsed =
      typeof elapsedMs === "number" && Number.isFinite(elapsedMs) && elapsedMs >= 0
        ? Math.round(elapsedMs)
        : Math.max(0, Date.now() - startedAtRef.current);
    dispatch({ type: "done", elapsedMs: elapsed });
    sourceRef.current?.focus();
    void refreshHistory();
  }, [refreshHistory, sourceRef]);

  const stopTranslate = useCallback((notify: boolean) => {
    if (!translatingRef.current) return;
    const requestId = requestIdRef.current;
    translatingRef.current = false;
    requestIdRef.current = "";
    dispatch({ type: "stop" });
    if (requestId) {
      void api.abortTranslate(requestId).then(
        (result) => {
          if (result && result.ok === false) {
            console.warn("[quicktranslate] abort failed:", result.error || "");
          }
        },
        (error) => console.warn("[quicktranslate] abort failed:", error)
      );
    }
    if (notify) toastRef.current(tRef.current("quick.toast.stopped"), "info");
  }, [api]);

  const startTranslate = useCallback(() => {
    if (translatingRef.current) return;
    const text = normalizeInput(stateRef.current.source);
    if (!text) {
      toastRef.current(tRef.current("quick.toast.emptyInput"), "error");
      sourceRef.current?.focus();
      return;
    }
    speech.stop();
    const requestId = makeRequestId();
    const config = configRef.current;
    translatingRef.current = true;
    requestIdRef.current = requestId;
    startedAtRef.current = Date.now();
    dispatch({ type: "start" });
    void api
      .translate(requestId, text, config.targetLang, config.sourceLang)
      .then(
        (result) => {
          if (!translatingRef.current || requestIdRef.current !== requestId) return;
          if (!result || result.ok === false) {
            failTranslate(
              requestId,
              (result && result.error) || tRef.current("quick.toast.noResponse"),
              (result && result.hint) || ""
            );
          }
        },
        (error) => {
          failTranslate(
            requestId,
            String(error || tRef.current("quick.toast.noResponse")),
            ""
          );
        }
      );
  }, [api, failTranslate, sourceRef, speech]);

  const handleTranslateEventRef = useRef<(event: QuickStreamEvent) => void>(() => undefined);
  handleTranslateEventRef.current = (event) => {
    if (!event || typeof event !== "object") return;
    const requestId = String(event.requestId || "");
    if (!translatingRef.current || !requestId || requestId !== requestIdRef.current) return;
    if (event.type === "chunk") {
      const text = event.text == null ? "" : String(event.text);
      if (text) dispatch({ type: "chunk", text });
      return;
    }
    if (event.type === "done") {
      finishTranslate(requestId, event.elapsedMs);
      return;
    }
    if (event.type === "error") {
      failTranslate(
        requestId,
        event.message || tRef.current("quick.error.title"),
        event.hint || ""
      );
    }
  };

  const closeHistory = useCallback(
    (focusInput = true) => {
      resetClearArmed();
      dispatch({ type: "history-close" });
      if (focusInput) {
        window.requestAnimationFrame(() => sourceRef.current?.focus());
      }
    },
    [resetClearArmed, sourceRef]
  );

  const openHistory = useCallback(() => {
    resetClearArmed();
    dispatch({ type: "history-open" });
    void refreshHistory();
    window.requestAnimationFrame(() => searchRef.current?.focus());
  }, [refreshHistory, resetClearArmed, searchRef]);

  const toggleHistory = useCallback(() => {
    if (stateRef.current.historyOpen) closeHistory();
    else openHistory();
  }, [closeHistory, openHistory]);

  const handleShowRef = useRef<() => void>(() => undefined);
  handleShowRef.current = () => {
    if (stateRef.current.historyOpen) closeHistory(false);
    if (translatingRef.current) stopTranslate(false);
    void refreshConfig().then(() => {
      window.requestAnimationFrame(() => sourceRef.current?.focus());
    });
  };

  const handleLocaleRef = useRef<(payload: QuickLocalePayload | string) => void>(() => undefined);
  handleLocaleRef.current = (payload) => {
    const raw =
      payload && typeof payload === "object"
        ? (payload as QuickLocalePayload).locale
        : payload;
    const next = parseQuickLocale(raw);
    if (next && next !== localeRef.current) {
      localeRef.current = next;
      onLocaleRef.current(next);
    }
  };

  useEffect(() => {
    const offEvent = api.onTranslateEvent((event) => handleTranslateEventRef.current(event));
    const offShow = api.onShow(() => handleShowRef.current());
    const offLocale = api.onLocale((payload) => handleLocaleRef.current(payload));
    void refreshConfig();
    return () => {
      offEvent?.();
      offShow?.();
      offLocale?.();
    };
  }, [api, refreshConfig]);

  useEffect(() => {
    return () => {
      for (const timer of toastTimersRef.current.values()) window.clearTimeout(timer);
      toastTimersRef.current.clear();
      if (armTimerRef.current !== null) window.clearTimeout(armTimerRef.current);
    };
  }, []);

  const changeTargetLang = useCallback(
    async (code: string): Promise<boolean> => {
      const next = normalizeTargetLang(code);
      const previous = configRef.current.targetLang;
      if (next === previous) return true;
      updateConfig({ ...configRef.current, targetLang: next });
      try {
        const result = await api.setTargetLang(next);
        if (configRef.current.targetLang !== next) return true;
        if (result && result.ok === false) {
          updateConfig({ ...configRef.current, targetLang: previous });
          toastRef.current(
            result.error || tRef.current("quick.toast.setTargetFailed"),
            "error"
          );
          return false;
        }
        if (result && result.targetLang) {
          updateConfig({
            ...configRef.current,
            targetLang: normalizeTargetLang(result.targetLang),
          });
        }
        return true;
      } catch (error) {
        if (configRef.current.targetLang === next) {
          updateConfig({ ...configRef.current, targetLang: previous });
        }
        toastRef.current(String(error || tRef.current("quick.toast.setTargetFailed")), "error");
        return false;
      }
    },
    [api, updateConfig]
  );

  const changeSourceLang = useCallback(
    async (code: string): Promise<boolean> => {
      const next = normalizeSourceLang(code, buildSourceLanguages(tRef.current));
      const previous = configRef.current.sourceLang;
      if (next === previous) return true;
      updateConfig({ ...configRef.current, sourceLang: next });
      try {
        const result = await api.setSourceLang(next);
        if (configRef.current.sourceLang !== next) return true;
        if (result && result.ok === false) {
          updateConfig({ ...configRef.current, sourceLang: previous });
          toastRef.current(
            result.error || tRef.current("quick.toast.setSourceFailed"),
            "error"
          );
          return false;
        }
        if (result && result.sourceLang) {
          updateConfig({
            ...configRef.current,
            sourceLang: normalizeSourceLang(
              result.sourceLang,
              buildSourceLanguages(tRef.current)
            ),
          });
        }
        return true;
      } catch (error) {
        if (configRef.current.sourceLang === next) {
          updateConfig({ ...configRef.current, sourceLang: previous });
        }
        toastRef.current(String(error || tRef.current("quick.toast.setSourceFailed")), "error");
        return false;
      }
    },
    [api, updateConfig]
  );

  const togglePin = useCallback(() => {
    const previous = configRef.current.pinned;
    const next = !previous;
    updateConfig({ ...configRef.current, pinned: next });
    void api.pin(next).then(
      (result) => {
        if (configRef.current.pinned !== next) return;
        if (result && result.ok === false) {
          updateConfig({ ...configRef.current, pinned: previous });
          toastRef.current(
            result.error || tRef.current("quick.toast.pinFailed"),
            "error"
          );
          return;
        }
        let finalPinned = next;
        if (result && typeof result.pinned === "boolean") {
          finalPinned = result.pinned;
          updateConfig({ ...configRef.current, pinned: finalPinned });
        }
        toastRef.current(
          finalPinned
            ? tRef.current("quick.toast.pinned")
            : tRef.current("quick.toast.unpinned"),
          "info"
        );
      },
      (error) => {
        if (configRef.current.pinned === next) {
          updateConfig({ ...configRef.current, pinned: previous });
        }
        toastRef.current(String(error || tRef.current("quick.toast.pinFailed")), "error");
      }
    );
  }, [api, updateConfig]);

  const copyResult = useCallback(() => {
    const raw = stateRef.current.raw;
    if (!raw) {
      toastRef.current(tRef.current("quick.toast.copyEmpty"), "error");
      return;
    }
    void api.copy(raw).then(
      (result) => {
        if (result && result.ok === false) {
          toastRef.current(
            result.error || tRef.current("quick.toast.copyFailed"),
            "error"
          );
          return;
        }
        toastRef.current(tRef.current("quick.toast.copied"), "success");
      },
      (error) => {
        toastRef.current(String(error || tRef.current("quick.toast.copyFailed")), "error");
      }
    );
  }, [api]);

  const swapLanguages = useCallback(() => {
    if (translatingRef.current) return;
    if (configRef.current.sourceLang === "auto") {
      toastRef.current(tRef.current("quick.action.swapDisabled"), "error");
      return;
    }
    speech.stop();
    const previousSource = configRef.current.sourceLang;
    const previousTarget = configRef.current.targetLang;
    if (stateRef.current.raw) dispatch({ type: "adopt-result" });
    void changeSourceLang(previousTarget);
    void changeTargetLang(previousSource);
    toastRef.current(
      tRef.current("quick.toast.swapped", {
        from: tRef.current(`language.${previousSource}`),
        to: tRef.current(`language.${previousTarget}`),
      }),
      "info"
    );
    window.requestAnimationFrame(() => sourceRef.current?.focus());
  }, [changeSourceLang, changeTargetLang, sourceRef, speech]);

  const clearPanel = useCallback(() => {
    speech.stop();
    if (translatingRef.current) stopTranslate(false);
    dispatch({ type: "clear" });
    window.requestAnimationFrame(() => sourceRef.current?.focus());
  }, [sourceRef, speech, stopTranslate]);

  const hideWindow = useCallback(() => {
    speech.stop();
    if (translatingRef.current) stopTranslate(false);
    void api.hide().then(
      (result) => {
        if (result && result.ok === false) {
          toastRef.current(
            result.error || tRef.current("quick.toast.hideFailed"),
            "error"
          );
        }
      },
      (error) => {
        toastRef.current(String(error || tRef.current("quick.toast.hideFailed")), "error");
      }
    );
  }, [api, speech, stopTranslate]);

  const deleteHistoryEntry = useCallback(
    (entry: QuickHistoryEntry) => {
      if (!entry || !entry.id) return;
      void api.historyDelete(String(entry.id)).then(
        (result) => {
          if (result && result.ok === false) {
            toastRef.current(
              result.error || tRef.current("quick.toast.deleteFailed"),
              "error"
            );
            return;
          }
          dispatch({ type: "history-remove", id: entry.id });
          toastRef.current(tRef.current("quick.toast.deleted"), "info");
        },
        (error) => {
          toastRef.current(
            String(error || tRef.current("quick.toast.deleteFailed")),
            "error"
          );
        }
      );
    },
    [api]
  );

  const handleHistoryClear = useCallback(() => {
    if (!stateRef.current.history.length) return;
    if (!armedRef.current) {
      armedRef.current = true;
      dispatch({ type: "history-armed", value: true });
      clearArmTimer();
      armTimerRef.current = window.setTimeout(() => {
        armTimerRef.current = null;
        armedRef.current = false;
        dispatch({ type: "history-armed", value: false });
      }, 4000);
      return;
    }
    resetClearArmed();
    void api.historyClear().then(
      (result) => {
        if (result && result.ok === false) {
          toastRef.current(
            result.error || tRef.current("quick.toast.clearFailed"),
            "error"
          );
          return;
        }
        dispatch({ type: "history", entries: [] });
        toastRef.current(tRef.current("quick.toast.cleared"), "success");
      },
      (error) => {
        toastRef.current(
          String(error || tRef.current("quick.toast.clearFailed")),
          "error"
        );
      }
    );
  }, [api, clearArmTimer, resetClearArmed]);

  const backfillHistory = useCallback(
    (entry: QuickHistoryEntry) => {
      if (!entry || typeof entry !== "object") return;
      speech.stop();
      if (translatingRef.current) stopTranslate(false);
      clearArmTimer();
      armedRef.current = false;
      dispatch({ type: "backfill", entry });
      const targetLang = entry.targetLang ? String(entry.targetLang) : "";
      const sourceLang = entry.sourceLang ? String(entry.sourceLang) : "";
      if (targetLang) void changeTargetLang(targetLang);
      if (sourceLang && sourceLang !== "auto") void changeSourceLang(sourceLang);
      window.requestAnimationFrame(() => sourceRef.current?.focus());
    },
    [changeSourceLang, changeTargetLang, clearArmTimer, sourceRef, speech, stopTranslate]
  );

  const handleKeyDownRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  handleKeyDownRef.current = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (stateRef.current.historyOpen) closeHistory();
      else hideWindow();
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      const active = event.target as Element | null;
      const insideOverlay = !!(
        stateRef.current.historyOpen &&
        active &&
        typeof active.closest === "function" &&
        active.closest("[data-quick-history]")
      );
      if (insideOverlay) return;
      event.preventDefault();
      if (translatingRef.current) return;
      startTranslate();
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleKeyDownRef.current(event);
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return {
    state,
    toasts,
    dismissToast,
    speech,
    configRef,
    sourceRef,
    actions: {
      refreshConfig,
      refreshHistory,
      startTranslate,
      stopTranslate,
      clearPanel,
      hideWindow,
      togglePin,
      copyResult,
      swapLanguages,
      changeTargetLang,
      changeSourceLang,
      toggleHistory,
      openHistory,
      closeHistory,
      deleteHistoryEntry,
      handleHistoryClear,
      backfillHistory,
      setSource: (value: string) => dispatch({ type: "source", value }),
      setHistoryQuery: (value: string) => dispatch({ type: "history-query", value }),
    },
    elapsedText: formatElapsedText(state.elapsedMs, t),
  };
}
