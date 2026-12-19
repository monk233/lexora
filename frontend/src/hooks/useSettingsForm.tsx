/* Settings draft store: optimistic state, serial save queue and autosave
 * semantics (port of web/settings.js:384-527, 5122-5234).
 *
 * The provider is the single source of truth for the settings window:
 *   - `get_state` on mount with the legacy "state not managed" retry;
 *   - `state-changed` / `toast` / `download-progress` subscriptions for the
 *     `settings` label (cleanup on unmount);
 *   - `save(patch)` = optimistic deepMerge + serial enqueue, never concurrent;
 *   - text fields via `useSettingsTextField` (500ms debounce; blur / Enter /
 *     Ctrl+Enter / window blur / visibilitychange flush; IME pauses flushing);
 *   - failed saves roll the optimistic value back through a real get_state and
 *     show the localized error toast;
 *   - download progress events are merged over `state.downloads` window-wide so
 *     switching panels never loses progress or terminal refreshes.
 *
 * Uncommitted drafts live outside `state`, so a `state-changed` payload never
 * wipes typed-but-not-yet-saved text. A failed flush drops the draft so the
 * field shows the rolled-back server value again.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { translate, type Locale } from "@/lib/i18n";
import { settingsApi, type SettingsApi } from "@/lib/settings/api";
import { deepMerge, type PlainObject } from "@/lib/settings/constants";
import {
  downloadKey,
  isActiveDownload,
  mergeDownloads,
  pruneOverrides,
} from "@/lib/settings/downloads";
import {
  effectiveSettingsLocale,
  guessSettingsLocale,
} from "@/lib/settings/locale";
import { createSaveQueue, type FlushResult, type SaveQueue } from "@/lib/settings/save-queue";
import type {
  DownloadProgress,
  GetStateResult,
  InlineMessage,
  SaveStatus,
  Settings,
  SettingsPatch,
  StatePayload,
  ToastTone,
} from "@/lib/settings/types";

const DEFAULT_DEBOUNCE_MS = 500;
const DEFAULT_RETRY_DELAYS: number[] = [100, 250, 500];
const MANAGED_STATE_ERROR = /state not managed/i;
const TOAST_MS = 3600;
const NO_DOWNLOADS: DownloadProgress[] = [];

export interface SettingsToast {
  id: number;
  tone: ToastTone;
  message: string;
}

export interface TextFieldConfig {
  /** Stable draft id. */
  id: string;
  /** Server-side current value. */
  value: string;
  /** The owning component trims/normalizes before building the patch. */
  build: (value: string) => SettingsPatch;
  /** true = textarea (Ctrl/Cmd+Enter flushes); false = Enter flushes. */
  multiline?: boolean;
  /** Defaults to the provider's `debounceMs` (500ms). */
  debounceMs?: number;
}

export interface TextFieldBinding {
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onBlur: () => void;
  onFocus: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onCompositionStart: () => void;
  onCompositionEnd: () => void;
}

export interface SettingsFormApi {
  state: StatePayload | null;
  settings: Settings | null;
  status: SaveStatus;
  loadError: string | null;
  api: SettingsApi;
  /** Effective UI locale (explicit setting applies immediately). */
  locale: Locale;
  /** Initial guessed/overridden locale used before state arrives. */
  initialLocale: Locale;
  /** Merged `state.downloads` + live `download-progress` events. */
  downloads: DownloadProgress[];
  /** Engine/model inline failure notice (localized at render time). */
  localError: InlineMessage | null;
  setLocalError(error: InlineMessage | null): void;
  toasts: SettingsToast[];
  notify(tone: ToastTone, message: string): void;
  dismissToast(id: number): void;
  save(patch: SettingsPatch): void;
  flushDraft(id: string): void;
  cancelDraft(id: string): void;
  /** Flush every pending text draft, then the save queue. */
  flushSaveQueue(): Promise<FlushResult>;
  /** Flush only the save queue (already-enqueued patches, no unrelated drafts). */
  flushQueue(): Promise<FlushResult>;
  applyState(next: StatePayload): void;
  refresh(): Promise<GetStateResult>;
}

interface DraftEntry {
  value: string;
  timer: ReturnType<typeof setTimeout> | null;
  build: (value: string) => SettingsPatch;
  /** Last value handed to `save`, so a duplicate blur/Enter cannot re-send it. */
  lastSent: string | null;
}

interface SettingsFormContextValue extends SettingsFormApi {
  debounceMs: number;
  draftTick: number;
  readDraft(id: string): string | undefined;
  writeDraft(
    id: string,
    value: string,
    build: (value: string) => SettingsPatch,
    debounceMs: number
  ): void;
  flushAllDrafts(): void;
  focusField(id: string): void;
  blurField(id: string): void;
  startComposition(id: string): void;
  endComposition(
    id: string,
    build: (value: string) => SettingsPatch,
    debounceMs: number
  ): void;
}

const INITIAL_STATUS: SaveStatus = { kind: "idle", message: "" };

const SettingsFormContext = createContext<SettingsFormContextValue | null>(null);

export function SettingsFormProvider(props: {
  children: ReactNode;
  api?: SettingsApi;
  debounceMs?: number;
  retryDelays?: number[];
  initialLocale?: Locale;
}): JSX.Element {
  const {
    children,
    debounceMs = DEFAULT_DEBOUNCE_MS,
    retryDelays = DEFAULT_RETRY_DELAYS,
  } = props;

  const apiRef = useRef<SettingsApi>(props.api ?? settingsApi);
  const retryDelaysRef = useRef<number[]>(retryDelays);
  const initialLocaleRef = useRef<Locale>(
    props.initialLocale ?? guessSettingsLocale()
  );

  const [state, setState] = useState<StatePayload | null>(null);
  const [status, setStatus] = useState<SaveStatus>(INITIAL_STATUS);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draftTick, setDraftTick] = useState(0);
  const [toasts, setToasts] = useState<SettingsToast[]>([]);
  const [localError, setLocalErrorState] = useState<InlineMessage | null>(null);
  const [progressOverrides, setProgressOverrides] = useState<
    Record<string, DownloadProgress>
  >({});

  const stateRef = useRef<StatePayload | null>(null);
  const draftsRef = useRef<Map<string, DraftEntry>>(new Map());
  const composingRef = useRef<Set<string>>(new Set());
  const focusedRef = useRef<Set<string>>(new Set());
  const queueRef = useRef<SaveQueue | null>(null);
  const refreshRef = useRef<() => Promise<GetStateResult>>();
  const toastSeqRef = useRef(1);
  const toastTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const locale = effectiveSettingsLocale(state, initialLocaleRef.current);
  const localeRef = useRef<Locale>(locale);
  localeRef.current = locale;

  const commitState = useCallback((next: StatePayload | null) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const notifyDrafts = useCallback(() => {
    setDraftTick((tick) => tick + 1);
  }, []);

  /* ---- Toasts ---------------------------------------------------------- */

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback((tone: ToastTone, message: string) => {
    const id = toastSeqRef.current;
    toastSeqRef.current += 1;
    const timer = setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((previous) => previous.filter((toast) => toast.id !== id));
    }, TOAST_MS);
    toastTimersRef.current.set(id, timer);
    setToasts((previous) => {
      const next = [...previous, { id, tone, message }];
      while (next.length > 4) {
        const removed = next.shift();
        if (removed) {
          const removedTimer = toastTimersRef.current.get(removed.id);
          if (removedTimer) {
            clearTimeout(removedTimer);
            toastTimersRef.current.delete(removed.id);
          }
        }
      }
      return next;
    });
  }, []);

  /* ---- State loading --------------------------------------------------- */

  const refresh = useCallback(async (): Promise<GetStateResult> => {
    let result: GetStateResult;
    try {
      result = await apiRef.current.getState();
    } catch (error) {
      result = { ok: false, error: String(error) };
    }
    if (result.ok && result.state) commitState(result.state);
    return result;
  }, [commitState]);

  const handleFailure = useCallback(
    async (error: string): Promise<void> => {
      const activeLocale = localeRef.current;
      notify(
        "error",
        translate(activeLocale, "settings.error.saveFailed", {
          error: error || translate(activeLocale, "settings.error.unknown"),
        })
      );
      /* Roll the optimistic value back to the backend state. The queue awaits
       * this promise, so the stale snapshot can never land after a newer patch. */
      await refresh();
    },
    [notify, refresh]
  );

  if (queueRef.current === null) {
    queueRef.current = createSaveQueue({
      send: (patch) => apiRef.current.updateSettings(patch),
      onStatus: setStatus,
      onSaved: commitState,
      onFailure: handleFailure,
      failureMessage: "",
    });
  }

  const save = useCallback(
    (patch: SettingsPatch) => {
      const current = stateRef.current;
      if (current) {
        commitState({
          ...current,
          settings: deepMerge(
            current.settings as unknown as PlainObject,
            patch as PlainObject
          ) as unknown as Settings,
        });
      }
      queueRef.current?.enqueue(patch);
    },
    [commitState]
  );

  /* ---- Text drafts ------------------------------------------------------ */

  const flushDraft = useCallback(
    (id: string) => {
      const entry = draftsRef.current.get(id);
      if (!entry || composingRef.current.has(id)) return;
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      const value = entry.value;
      const sent = entry.lastSent !== value;
      if (sent) {
        entry.lastSent = value;
        const patch = entry.build(value);
        if (patch && Object.keys(patch).length > 0) save(patch);
      }
      void queueRef.current?.flush().then((result) => {
        const current = draftsRef.current.get(id);
        if (!current || current.value !== value) return;
        if (!result.ok) {
          /* Failed flush: drop the draft so the field shows the rolled-back
           * server value; a later focus/keystroke starts a fresh draft. */
          if (sent) current.lastSent = null;
          draftsRef.current.delete(id);
          notifyDrafts();
          return;
        }
        /* A successful save that settles mid-IME or while focused must not swap
         * the visible value for the server's normalized copy. */
        if (composingRef.current.has(id) || focusedRef.current.has(id)) return;
        draftsRef.current.delete(id);
        notifyDrafts();
      });
    },
    [notifyDrafts, save]
  );

  const flushAllDrafts = useCallback(() => {
    for (const id of Array.from(draftsRef.current.keys())) flushDraft(id);
  }, [flushDraft]);

  const cancelDraft = useCallback(
    (id: string) => {
      composingRef.current.delete(id);
      focusedRef.current.delete(id);
      const entry = draftsRef.current.get(id);
      if (!entry) return;
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      draftsRef.current.delete(id);
      notifyDrafts();
    },
    [notifyDrafts]
  );

  const focusField = useCallback((id: string) => {
    focusedRef.current.add(id);
  }, []);

  const blurField = useCallback((id: string) => {
    focusedRef.current.delete(id);
  }, []);

  const writeDraft = useCallback(
    (
      id: string,
      value: string,
      build: (value: string) => SettingsPatch,
      fieldDebounceMs: number
    ) => {
      let entry = draftsRef.current.get(id);
      if (!entry) {
        entry = { value, timer: null, build, lastSent: null };
        draftsRef.current.set(id, entry);
      } else {
        entry.value = value;
        entry.build = build;
      }
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      if (!composingRef.current.has(id)) {
        const target = entry;
        target.timer = setTimeout(() => {
          target.timer = null;
          flushDraft(id);
        }, fieldDebounceMs);
      }
      notifyDrafts();
    },
    [flushDraft, notifyDrafts]
  );

  const startComposition = useCallback((id: string) => {
    composingRef.current.add(id);
  }, []);

  const endComposition = useCallback(
    (id: string, build: (value: string) => SettingsPatch, fieldDebounceMs: number) => {
      composingRef.current.delete(id);
      const entry = draftsRef.current.get(id);
      if (entry) writeDraft(id, entry.value, build, fieldDebounceMs);
    },
    [writeDraft]
  );

  const flushQueue = useCallback(async (): Promise<FlushResult> => {
    return queueRef.current ? queueRef.current.flush() : { ok: true };
  }, []);

  const flushSaveQueue = useCallback(async (): Promise<FlushResult> => {
    flushAllDrafts();
    return queueRef.current ? queueRef.current.flush() : { ok: true };
  }, [flushAllDrafts]);

  /* ---- Boot + subscriptions -------------------------------------------- */

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const api = apiRef.current;
      const delays = retryDelaysRef.current;
      let result: GetStateResult;
      try {
        result = await api.getState();
      } catch (error) {
        result = { ok: false, error: String(error) };
      }
      for (let attempt = 0; attempt < delays.length; attempt += 1) {
        if (cancelled) return;
        if (result.ok || !MANAGED_STATE_ERROR.test(result.error ?? "")) break;
        const delay = delays[attempt] ?? 0;
        await new Promise<void>((resolve) => {
          setTimeout(resolve, delay);
        });
        if (cancelled) return;
        try {
          result = await api.getState();
        } catch (error) {
          result = { ok: false, error: String(error) };
        }
      }
      if (cancelled) return;
      if (result.ok && result.state) {
        setLoadError(null);
        commitState(result.state);
      } else {
        const error = result.error ?? "unknown error";
        setLoadError(error);
        const activeLocale = initialLocaleRef.current;
        notify(
          "error",
          translate(activeLocale, "settings.error.readSettings", {
            error: error || translate(activeLocale, "settings.error.unknown"),
          })
        );
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [commitState, notify]);

  useEffect(() => {
    const api = apiRef.current;
    const offState = api.onState((next) => {
      if (next && typeof next === "object" && next.settings) commitState(next);
    });
    const offToast = api.onToast((payload) => {
      if (!payload || !payload.message) return;
      const tone: ToastTone =
        payload.type === "success" || payload.type === "error" ? payload.type : "info";
      notify(tone, payload.message);
    });
    return () => {
      try {
        offState();
      } catch {
        /* already disposed */
      }
      try {
        offToast();
      } catch {
        /* already disposed */
      }
    };
  }, [commitState, notify]);

  refreshRef.current = refresh;

  useEffect(() => {
    const api = apiRef.current;
    const off = api.onDownloadProgress((progress) => {
      if (!progress || typeof progress !== "object") return;
      const key = downloadKey(progress);
      const active = isActiveDownload(progress);
      setProgressOverrides((previous) => {
        if (!active) {
          if (!(key in previous)) return previous;
          const next = { ...previous };
          delete next[key];
          return next;
        }
        return { ...previous, [key]: progress };
      });
      if (active) return;
      if (progress.status === "failed") {
        const activeLocale = localeRef.current;
        if (progress.kind === "engine") {
          setLocalErrorState(
            progress.error
              ? { text: progress.error }
              : { key: "settings.error.engineDownload" }
          );
        } else {
          notify(
            "error",
            translate(activeLocale, "settings.toast.downloadFailed", {
              error:
                progress.error || translate(activeLocale, "settings.error.unknown"),
            })
          );
        }
      }
      void refreshRef.current?.();
    });
    return off;
  }, [notify]);

  const baseDownloads = state?.downloads ?? NO_DOWNLOADS;
  useEffect(() => {
    setProgressOverrides((previous) => {
      const next = pruneOverrides(previous, baseDownloads);
      return Object.keys(next).length === Object.keys(previous).length ? previous : next;
    });
  }, [baseDownloads]);

  const downloads = useMemo(
    () => mergeDownloads(baseDownloads, progressOverrides),
    [baseDownloads, progressOverrides]
  );

  /* Flush-all triggers (window blur / tab hidden). */
  useEffect(() => {
    const onWindowBlur = () => flushAllDrafts();
    const onVisibilityChange = () => {
      if (document.hidden) flushAllDrafts();
    };
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [flushAllDrafts]);

  /* Drop pending timers on unmount so a closing window cannot fire a late save. */
  useEffect(() => {
    const drafts = draftsRef.current;
    const timers = toastTimersRef.current;
    return () => {
      for (const entry of drafts.values()) {
        if (entry.timer !== null) clearTimeout(entry.timer);
      }
      drafts.clear();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      queueRef.current?.dispose();
    };
  }, []);

  const readDraft = useCallback((id: string): string | undefined => {
    return draftsRef.current.get(id)?.value;
  }, []);

  const setLocalError = useCallback((error: InlineMessage | null) => {
    setLocalErrorState(error);
  }, []);

  const settings = state?.settings ?? null;

  const value = useMemo<SettingsFormContextValue>(
    () => ({
      state,
      settings,
      status,
      loadError,
      api: apiRef.current,
      locale,
      initialLocale: initialLocaleRef.current,
      downloads,
      localError,
      setLocalError,
      toasts,
      notify,
      dismissToast,
      save,
      cancelDraft,
      flushDraft,
      flushSaveQueue,
      flushQueue,
      applyState: commitState,
      refresh,
      debounceMs,
      draftTick,
      readDraft,
      writeDraft,
      flushAllDrafts,
      focusField,
      blurField,
      startComposition,
      endComposition,
    }),
    [
      state,
      settings,
      status,
      loadError,
      locale,
      downloads,
      localError,
      setLocalError,
      toasts,
      notify,
      dismissToast,
      save,
      cancelDraft,
      flushDraft,
      flushSaveQueue,
      flushQueue,
      commitState,
      refresh,
      debounceMs,
      draftTick,
      readDraft,
      writeDraft,
      flushAllDrafts,
      focusField,
      blurField,
      startComposition,
      endComposition,
    ]
  );

  return (
    <SettingsFormContext.Provider value={value}>{children}</SettingsFormContext.Provider>
  );
}

function useSettingsFormContext(): SettingsFormContextValue {
  const value = useContext(SettingsFormContext);
  if (!value) {
    throw new Error("useSettingsForm must be used inside SettingsFormProvider");
  }
  return value;
}

export function useSettingsForm(): SettingsFormApi {
  return useSettingsFormContext();
}

export function useSettingsTextField(config: TextFieldConfig): TextFieldBinding {
  const form = useSettingsFormContext();
  const fieldDebounceMs = config.debounceMs ?? form.debounceMs;
  const draft = form.readDraft(config.id);
  const build = config.build;

  return {
    value: draft ?? config.value,
    onChange: (event) => {
      form.writeDraft(config.id, event.target.value, build, fieldDebounceMs);
    },
    onBlur: () => {
      form.blurField(config.id);
      form.flushDraft(config.id);
    },
    onFocus: () => {
      form.focusField(config.id);
    },
    onKeyDown: (event) => {
      const isEnter = event.key === "Enter";
      const shouldFlush = config.multiline
        ? isEnter && (event.ctrlKey || event.metaKey)
        : isEnter;
      if (!shouldFlush) return;
      /* Do not flush while an IME composition is committing. */
      if (event.nativeEvent.isComposing) return;
      event.preventDefault();
      form.flushDraft(config.id);
      event.currentTarget.blur();
    },
    onCompositionStart: () => {
      form.startComposition(config.id);
    },
    onCompositionEnd: () => {
      form.endComposition(config.id, build, fieldDebounceMs);
    },
  };
}
