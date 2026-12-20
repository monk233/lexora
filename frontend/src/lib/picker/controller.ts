/* Picker session controller (R2 P3).
 *
 * The legacy picker (web/picker.js) kept its session in module state and
 * rendered by mutating DOM nodes. This controller keeps the same state machine
 * and algorithm (including streaming, stop, repetition guard and the dynamic
 * follow-up suggestion controller) but owns plain state objects; React renders
 * snapshots from it. Keeping the sequencing verbatim preserves the subtle
 * cancellation/round/session invariants covered by the legacy test suite.
 */
import { translate, normalizeLocale, type Locale, type TranslateFunction } from "@/lib/i18n";
import { buildSourceLanguages, normalizeSourceLang } from "@/lib/quick/model";
import { animationsEnabled } from "@/lib/motion/preferences";

import {
  AUTO_PANEL_MAX_HEIGHT,
  AUTO_PANEL_RESIZE_INTERVAL_MS,
  AUTO_PANEL_SCREEN_MARGIN,
  AUTO_PANEL_WIDTH,
  COMPACT_MAX_TOOLBAR_WIDTH,
  DEFAULT_PANEL_HEIGHT,
  DEFAULT_PANEL_WIDTH,
  DEFAULT_SKILL_IDS,
  FALLBACK_CAPTURE_SKILLS,
  FALLBACK_TARGET_LANG,
  IMAGE_ACTION_LABELS,
  MAX_TOOLBAR_WIDTH,
  PANEL_MIN_HEIGHT,
  PANEL_MIN_WIDTH,
  SUGGESTION_DISPATCH_DELAY_MS,
  SUGGESTION_WAIT_MS,
  clearPanelSize,
  defaultCustomIcon,
  emptyResultMessage,
  friendlyError,
  guardRepetition,
  guessPickerLocale,
  hasOwn,
  hintForError,
  imageErrorHint,
  imageTargetLanguageCode,
  imageTitleKey,
  isBuiltinSkill,
  loadPanelSize,
  plainFromMarkdown,
  normalizeImageEvent,
  normalizePanelMode,
  normalizeSearchEngine,
  normalizeTargetLang,
  parseCustomSkills,
  parseCaptureSkills,
  parseSkills,
  requestFailureTitle,
  resolveTargetLang,
  savePanelSize,
  SEARCH_ENGINE_MAP,
  skillDescription,
  skillOpensPanel,
  builtinSkillMeta,
  validPanelSize,
  type ImageAction,
  type PickerApi,
  type PickerCustomSkill,
  type PickerDataPayload,
  type PickerFollowupHistoryEntry,
  type PickerImage,
  type PickerImagePayload,
  type PickerPanelMode,
  type PickerResult,
  type PickerSkillMeta,
  type PickerStreamEvent,
  type PickerStreamKind,
  type PickerSurface,
} from "./model";

/* ---- State shapes ------------------------------------------------------- */

export interface MainStreamBody {
  kind: "stream";
  /** Original text source block (text panels only). */
  source: { text: string } | null;
  /** Screenshot note row (image panels only). */
  note: { text: string; warn: boolean } | null;
  /** Loading row label while no chunk has arrived yet. */
  loadingText: string | null;
  plain: boolean;
  raw: string;
  tail: { kind: "stopped" | "error"; text: string }[];
}

export interface MainErrorBody {
  kind: "error";
  title: string;
  message: string;
  hint: string;
  canRetry: boolean;
}

export type MainBody = MainStreamBody | MainErrorBody;

export interface FollowupBlock {
  id: string;
  question: string;
  raw: string;
  loading: boolean;
  stopped: boolean;
  failed: { message: string; hint: string } | null;
  errorNote: string;
  retryKind: "failed" | "repetition" | null;
  repetitionTurn: PickerFollowupHistoryEntry | null;
}

interface StreamRequest {
  id: string;
  kind: PickerStreamKind;
  action?: "summarize" | "explain";
  imageAction?: ImageAction;
  skillId?: string;
  label?: string;
  question?: string;
  blockId?: string;
  raw: string;
  finishReason: null | "complete" | "stopped" | "repetition";
  partial: boolean;
  active: boolean;
  failed: boolean;
  sawContent: boolean;
  suggestionsStarted?: boolean;
  renderPending?: boolean;
  plain?: boolean;
  targetLang?: string;
}

interface SuggestionRequest {
  id: string;
}

interface SuggestionPrefetch {
  id: string;
  request: StreamRequest;
  ready: boolean;
  list: string[];
  done: boolean;
  deadline: number;
  timer: number | null;
  startTimer: number | null;
  session: number;
  version: number;
  round: number;
}

export interface PickerState {
  surface: PickerSurface;
  locale: Locale;

  text: string;
  programName: string;
  /** Last concrete target chosen/used by a text panel in this data session. */
  targetLang: string;
  /** Manual source language for translation; `auto` detects from the input. */
  sourceLang: string;
  /** Whether the target selector is in auto-detect mode. */
  targetAuto: boolean;
  skills: string[];
  /** Enabled screenshot-toolbar ids (used by the image skill quick switcher). */
  captureSkills: string[];
  overflowSkills: string[];
  overflowBias: number;
  customSkills: Record<string, PickerCustomSkill>;
  compact: boolean;
  defaultTargetLang: string;
  searchEngine: string;
  suggestionsAvailable: boolean;

  menuOpen: boolean;
  panelMenuOpen: boolean;

  panelOpen: boolean;
  /** Id of the result-producing skill currently shown in the panel. */
  panelSkill: string;
  /** Whether the header emblem's radial skill switcher is expanded. */
  skillSwitchOpen: boolean;
  panelPinned: boolean;
  panelPinnedPreference: boolean;
  panelMode: PickerPanelMode;
  panelAutoResize: boolean;
  panelManualSize: { width: number; height: number } | null;
  panelResizing: boolean;
  panelDragging: boolean;
  panelTitleKey: string;
  panelTitleFallback: string;
  panelLang: string;
  panelLangVisible: boolean;
  pendingImageTarget: boolean;
  autoTargetHidden: boolean;
  panelRetry: (() => void) | null;
  panelSpeakText: string;
  panelCopyText: string;
  translating: boolean;
  autoPanelFollow: boolean;
  main: MainBody;
  lastAutoPanelSize: [number, number] | null;

  followups: FollowupBlock[];
  followupVisible: boolean;
  followupBusy: boolean;
  followupInput: string;
  followupHistory: PickerFollowupHistoryEntry[];
  followupSkill: string;
  followupAnswer: string;
  initialAnswer: string;
  followupSession: number;

  suggestions: string[];
  suggestionVersion: number;
  suggestionRound: number;

  image: PickerImage | null;

  toast: { message: string; seq: number } | null;

  toolbarResizeNonce: number;
  scrollRequest: { seq: number; target: "top" | "bottom" } | null;
}

export interface PickerSpeechBridge {
  speak(text: string): void;
  stop(): void;
}

/** One icon-only option shown by the panel's radial skill quick switcher. */
export interface SkillSwitchOption {
  id: string;
  label: string;
  icon: string;
  kind: "text" | "image";
}

export interface PanelDomMeasurement {
  panelHeight: number;
  bodyHeight: number;
  bodyScrollHeight: number;
  stagePadY: number;
}

export interface PickerViewportBridge {
  measure(): PanelDomMeasurement | null;
  isNearBottom(): boolean;
  scrollToTop(): void;
  scrollToBottom(): void;
}

export interface PickerEnv {
  now(): number;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number | null): void;
  raf(callback: () => void): number;
  caf(id: number): void;
  makeRequestId(): string;
  makeCaptureRequestId(): string;
}

export interface PickerControllerOptions {
  surface?: PickerSurface;
  initialLocale?: string;
  env?: Partial<PickerEnv>;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
}

function defaultEnv(): PickerEnv {
  return {
    now: () => Date.now(),
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (id) => {
      if (id !== null) window.clearTimeout(id);
    },
    raf: (callback) => window.requestAnimationFrame(() => callback()),
    caf: (id) => window.cancelAnimationFrame(id),
    makeRequestId: () =>
      "translate-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
    makeCaptureRequestId: () =>
      "capture-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
  };
}

function emptyStreamBody(): MainStreamBody {
  return { kind: "stream", source: null, note: null, loadingText: null, plain: false, raw: "", tail: [] };
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return !!value && (typeof value === "object" || typeof value === "function") && typeof (value as PromiseLike<unknown>).then === "function";
}

/* ---- Controller --------------------------------------------------------- */

export class PickerController {
  readonly state: PickerState;
  readonly env: PickerEnv;

  private readonly api: PickerApi;
  private readonly storage: PickerControllerOptions["storage"];
  private listeners = new Set<() => void>();
  private version = 0;
  private disposed = false;
  private started = false;
  private stopBridge: (() => void) | null = null;

  private activeRequest: StreamRequest | null = null;
  private suggestionRequest: SuggestionRequest | null = null;
  private suggestionCancellation: Promise<void> | null = null;
  private suggestionPrefetch: SuggestionPrefetch | null = null;
  private speech: PickerSpeechBridge | null = null;
  private panelDom: PickerViewportBridge | null = null;

  private autoPanelResizeTimer: number | null = null;
  private autoPanelAnimTimer: number | null = null;
  private autoPanelAnimCurrent = 0;
  private autoPanelAnimTarget = 0;
  private autoPanelScrollFrame = 0;
  private toolbarResizeFrame = 0;
  private toastTimer: number | null = null;
  private toastSeq = 0;
  private followupBlockSeq = 0;
  private scrollSeq = 0;
  private suggestionSeq = 0;

  private panelDrag = {
    active: false,
    session: 0,
    lastX: 0,
    lastY: 0,
    pendingX: 0,
    pendingY: 0,
    frame: 0,
  };

  private panelResize = {
    active: false,
    applied: false,
    startX: 0,
    startY: 0,
    startWidth: 0,
    startHeight: 0,
    targetWidth: 0,
    targetHeight: 0,
    size: null as { width: number; height: number } | null,
    frame: 0,
  };

  private delayed = new Set<number>();
  private t: TranslateFunction = (key, params) => translate(this.state.locale, key, params);

  constructor(api: PickerApi, options: PickerControllerOptions = {}) {
    this.api = api;
    this.storage = options.storage;
    this.env = { ...defaultEnv(), ...(options.env || {}) };
    const initialLocale =
      options.initialLocale !== undefined
        ? normalizeLocale(options.initialLocale)
        : guessPickerLocale();
    this.state = {
      surface: options.surface || api.surface || "panel",
      locale: initialLocale,
      text: "",
      programName: "",
      targetLang: "",
      sourceLang: "auto",
      targetAuto: true,
      skills: DEFAULT_SKILL_IDS.slice(),
      captureSkills: FALLBACK_CAPTURE_SKILLS.slice(),
      overflowSkills: [],
      overflowBias: 0,
      customSkills: {},
      compact: false,
      defaultTargetLang: "auto",
      searchEngine: normalizeSearchEngine(undefined),
      suggestionsAvailable: false,
      menuOpen: false,
      panelMenuOpen: false,
      panelOpen: false,
      panelSkill: "",
      skillSwitchOpen: false,
      panelPinned: false,
      panelPinnedPreference: false,
      panelMode: "auto",
      panelAutoResize: true,
      panelManualSize: loadPanelSize(this.storage),
      panelResizing: false,
      panelDragging: false,
      panelTitleKey: "",
      panelTitleFallback: "",
      panelLang: "",
      panelLangVisible: false,
      pendingImageTarget: false,
      autoTargetHidden: false,
      panelRetry: null,
      panelSpeakText: "",
      panelCopyText: "",
      translating: false,
      autoPanelFollow: true,
      main: emptyStreamBody(),
      lastAutoPanelSize: null,
      followups: [],
      followupVisible: false,
      followupBusy: false,
      followupInput: "",
      followupHistory: [],
      followupSkill: "",
      followupAnswer: "",
      initialAnswer: "",
      followupSession: 0,
      suggestions: [],
      suggestionVersion: 0,
      suggestionRound: -1,
      image: null,
      toast: null,
      toolbarResizeNonce: 0,
      scrollRequest: null,
    };
  }

  /* ---- Store plumbing --------------------------------------------------- */

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(): void {
    if (this.disposed) return;
    this.version += 1;
    for (const listener of Array.from(this.listeners)) {
      try {
        listener();
      } catch (error) {
        console.error("[picker] listener failed", error);
      }
    }
  }

  getVersion(): number {
    return this.version;
  }

  tKey(key: string, params?: Record<string, unknown>): string {
    return this.t(key, params);
  }

  /* ---- Hook-injected bridges ------------------------------------------- */

  attachSpeech(bridge: PickerSpeechBridge | null): void {
    this.speech = bridge;
  }

  attachViewport(bridge: PickerViewportBridge | null): void {
    this.panelDom = bridge;
  }

  speak(text: string): void {
    if (this.speech) this.speech.speak(text);
  }

  stopSpeech(): void {
    if (this.speech) this.speech.stop();
  }

  /* ---- Lifecycle -------------------------------------------------------- */

  start(): () => void {
    if (this.started) return this.stopBridge || (() => undefined);
    this.started = true;
    const offs: (() => void)[] = [];
    const arm = (register: () => () => void) => {
      try {
        const off = register();
        if (typeof off === "function") offs.push(off);
      } catch (error) {
        console.warn("[picker] subscribe failed", error);
      }
    };
    arm(() => this.api.onData((payload) => this.handleData(payload)));
    arm(() => this.api.onHidden(() => this.handleHidden()));
    arm(() => this.api.onRunSkill((payload) => this.handleRunSkill(payload)));
    arm(() => this.api.onImage((payload) => this.handleImageEvent(payload)));
    arm(() => this.api.onTranslateEvent((payload) => this.handleTranslateEvent(payload)));
    this.stopBridge = () => {
      for (const off of offs.splice(0)) {
        try {
          off();
        } catch {
          /* already gone */
        }
      }
    };
    this.emit();
    try {
      const ready = this.api.ready();
      if (isThenable(ready)) {
        Promise.resolve(ready).catch((error) => console.warn("[picker] ready failed", error));
      }
    } catch (error) {
      console.warn("[picker] ready failed", error);
    }
    return () => {
      this.stopBridge?.();
      this.stopBridge = null;
      this.started = false;
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.stopBridge?.();
    this.stopBridge = null;
    this.started = false;
    this.cancelFollowupSuggestions();
    if (this.suggestionPrefetch) {
      this.env.clearTimeout(this.suggestionPrefetch.timer);
      this.env.clearTimeout(this.suggestionPrefetch.startTimer);
      this.suggestionPrefetch = null;
    }
    for (const id of Array.from(this.delayed)) this.env.clearTimeout(id);
    this.delayed.clear();
    if (this.toastTimer !== null) {
      this.env.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.autoPanelResizeTimer !== null) {
      this.env.clearTimeout(this.autoPanelResizeTimer);
      this.autoPanelResizeTimer = null;
    }
    if (this.autoPanelAnimTimer !== null) {
      this.env.clearTimeout(this.autoPanelAnimTimer);
      this.autoPanelAnimTimer = null;
    }
    this.autoPanelAnimCurrent = 0;
    this.autoPanelAnimTarget = 0;
    if (this.autoPanelScrollFrame) {
      this.env.caf(this.autoPanelScrollFrame);
      this.autoPanelScrollFrame = 0;
    }
    if (this.toolbarResizeFrame) {
      this.env.caf(this.toolbarResizeFrame);
      this.toolbarResizeFrame = 0;
    }
    this.endPanelDrag();
    this.endPanelResize();
    this.panelDom = null;
    this.speech = null;
    this.listeners.clear();
    this.disposed = true;
  }

  private later(callback: () => void, ms: number): number {
    const id = this.env.setTimeout(() => {
      this.delayed.delete(id);
      if (!this.disposed) callback();
    }, ms);
    this.delayed.add(id);
    return id;
  }

  private callApi(command: () => unknown): void {
    try {
      const result = command();
      if (isThenable(result)) Promise.resolve(result).catch(() => undefined);
    } catch {
      /* fire-and-forget notifications must never break the UI */
    }
  }

  /* ---- Toast ------------------------------------------------------------ */

  showToast(message: string): void {
    const seq = ++this.toastSeq;
    this.state.toast = { message: String(message == null ? "" : message), seq };
    if (this.toastTimer !== null) this.env.clearTimeout(this.toastTimer);
    this.toastTimer = this.env.setTimeout(() => {
      this.toastTimer = null;
      if (this.disposed) return;
      if (this.state.toast && this.state.toast.seq === seq) {
        this.state.toast = null;
        this.emit();
      }
    }, 2000);
    this.emit();
  }

  /* ---- Locale & data ---------------------------------------------------- */

  /** Returns true only when the active UI language actually changed. */
  applyLocale(raw: unknown): boolean {
    if (String(raw == null ? "" : raw).trim() === "") return false;
    const previous = this.state.locale;
    const next = normalizeLocale(raw);
    this.state.locale = next;
    return previous !== next;
  }

  handleData(payload: PickerDataPayload | null | undefined): void {
    const data = payload && typeof payload === "object" ? payload : {};
    const config = data.config && typeof data.config === "object" ? data.config : {};
    this.applyLocale(config.locale || (data.app && data.app.locale));
    const state = this.state;
    state.suggestionsAvailable = config.suggestionsAvailable === true;
    state.text = String(data.text || "");
    state.programName = String(data.programName || "");
    // Default target language is no longer a user setting: every new
    // translation starts in auto-detect mode and can be overridden in the panel.
    state.defaultTargetLang = "auto";
    state.targetLang = "";
    state.sourceLang = "auto";
    state.targetAuto = true;
    state.searchEngine = normalizeSearchEngine(config.searchEngine);
    state.panelMode = normalizePanelMode(config.panelMode);
    state.panelPinnedPreference = config.panelPinned === true;
    state.customSkills = parseCustomSkills(config.customSkills);
    state.skills = parseSkills(config.skills);
    state.captureSkills = parseCaptureSkills(config.captureSkills);
    state.compact = config.compact === true;
    state.overflowBias = 0;
    state.overflowSkills = [];
    this.resetForHidden(false);
    this.emit();
  }

  handleHidden(): void {
    this.resetForHidden(false);
    this.emit();
  }

  handleRunSkill(payload: { skill?: unknown } | null | undefined): void {
    if (this.state.surface !== "toolbar" && payload && payload.skill) {
      this.runSkill(String(payload.skill));
    }
  }

  /* ---- Toolbar skills --------------------------------------------------- */

  skillMeta(skill: string): PickerSkillMeta {
    if (isBuiltinSkill(skill)) {
      return builtinSkillMeta(this.t, skill);
    }
    if (hasOwn(this.state.customSkills, skill)) {
      const custom = this.state.customSkills[skill];
      return {
        id: custom.id,
        label: custom.label,
        description: skillDescription(this.t, custom.id),
        icon: custom.icon,
        kind: custom.kind,
        builtin: false,
      };
    }
    return {
      id: skill,
      label: skill,
      description: "",
      icon: defaultCustomIcon(),
      kind: "text",
      builtin: false,
    };
  }

  maxToolbarWidth(): number {
    return this.state.compact ? COMPACT_MAX_TOOLBAR_WIDTH : MAX_TOOLBAR_WIDTH;
  }

  setOverflowSkills(skills: string[]): void {
    const current = this.state.overflowSkills;
    if (current.length === skills.length && current.every((id, index) => id === skills[index])) {
      return;
    }
    this.state.overflowSkills = skills;
    this.emit();
  }

  /** Legacy guardToolbarClipping: move one more skill to overflow if clipped. */
  guardToolbarClipping(measuredWidth: number, innerWidth: number): void {
    if (this.state.panelOpen || this.state.menuOpen) return;
    if (measuredWidth + 4 <= innerWidth + 1) return;
    if (this.state.overflowBias >= 120) return;
    this.state.overflowBias += 24;
    this.emit();
  }

  scheduleToolbarResize(): void {
    if (this.toolbarResizeFrame) return;
    this.toolbarResizeFrame = this.env.raf(() => {
      this.toolbarResizeFrame = 0;
      if (this.disposed) return;
      this.state.toolbarResizeNonce += 1;
      this.emit();
    });
  }

  resize(width: number, height: number): Promise<PickerResult> {
    try {
      const result = this.api.resize(Number(width), Number(height));
      return isThenable(result) ? Promise.resolve(result) : Promise.resolve({ ok: true });
    } catch (error) {
      return Promise.resolve({ ok: false, error: String(error) });
    }
  }

  toggleMenu(): void {
    if (this.state.menuOpen) {
      this.closeMenu();
      return;
    }
    this.state.panelMenuOpen = false;
    this.state.menuOpen = true;
    this.emit();
  }

  togglePanelMenu(): void {
    this.state.panelMenuOpen = !this.state.panelMenuOpen;
    this.state.menuOpen = false;
    this.state.skillSwitchOpen = false;
    this.emit();
  }

  closeMenu(): void {
    if (!this.state.menuOpen && !this.state.panelMenuOpen) return;
    this.state.menuOpen = false;
    this.state.panelMenuOpen = false;
    if (!this.state.panelOpen) this.scheduleToolbarResize();
    this.emit();
  }

  /** Additive R2 affordance: drag a toolbar skill onto another skill to reorder. */
  reorderSkill(draggedId: string, targetId: string, placeAfter: boolean): void {
    if (draggedId === targetId) return;
    const previous = this.state.skills.slice();
    const next = previous.slice();
    const from = next.indexOf(draggedId);
    if (from < 0 || next.indexOf(targetId) < 0) return;
    next.splice(from, 1);
    let insertAt = next.indexOf(targetId);
    if (insertAt < 0) return;
    if (placeAfter) insertAt += 1;
    next.splice(insertAt, 0, draggedId);
    if (next.join("\u0000") === previous.join("\u0000")) return;
    const revert = () => {
      this.state.skills = previous;
      this.emit();
    };
    this.state.skills = next;
    this.state.overflowBias = 0;
    this.emit();
    try {
      if (typeof this.api.updateSettings !== "function") {
        revert();
        return;
      }
      void Promise.resolve(this.api.updateSettings({ picker: { skills: next } })).then(
        (result) => {
          if (result && result.ok === false) revert();
        },
        revert
      );
    } catch {
      revert();
    }
  }

  /* ---- Run skills ------------------------------------------------------- */

  runSkill(skill: string): void {
    if (!skill) return;
    if (this.state.surface === "toolbar" && skillOpensPanel(skill, this.skillMeta(skill))) {
      if (typeof this.api.runToolbarSkill !== "function") {
        this.showToast(
          this.t("picker.toast.openPanelFailed", { error: this.t("common.unknownError") })
        );
        return;
      }
      Promise.resolve(this.api.runToolbarSkill(skill)).then(
        (result) => {
          if (result && result.ok === false) {
            this.showToast(
              this.t("picker.toast.openPanelFailed", {
                error: friendlyError(this.t, result.error || this.t("common.unknownError")),
              })
            );
          }
        },
        (error) => {
          this.showToast(
            this.t("picker.toast.openPanelFailed", { error: friendlyError(this.t, String(error)) })
          );
        }
      );
      return;
    }
    if (skill === "translate") {
      this.translateSkill();
    } else if (skill === "summarize" || skill === "explain") {
      this.assistSkill(skill);
    } else if (skill === "polish") {
      this.startPolish();
    } else if (skill === "read") {
      this.speak(this.state.text);
    } else if (skill === "copy") {
      this.copyToClipboard(this.state.text, this.t("picker.toast.copiedSelection"), true);
    } else if (skill === "search") {
      this.searchSkill();
    } else if (skill === "screenshot") {
      this.startImageCapture("", true);
    } else {
      const meta = this.skillMeta(skill);
      if (meta.kind === "image") {
        this.startImageCapture(skill, false);
        return;
      }
      this.startCustomSkill(skill);
    }
  }

  /* ---- Panel skill quick switcher -------------------------------------- */

  currentPanelSkill(): string {
    const state = this.state;
    if (state.image) {
      return state.image.action === "custom" ? state.image.skillId || "" : state.image.action;
    }
    return state.panelSkill;
  }

  /**
   * Options for the header emblem's quick switcher. Text panels list enabled
   * result-producing text skills; image panels list enabled screenshot AI
   * skills (OCR / translate / explain / custom image skills). The currently
   * shown skill is always included so its active icon is visible.
   */
  skillSwitchOptions(): SkillSwitchOption[] {
    const state = this.state;
    const result: SkillSwitchOption[] = [];
    const seen = new Set<string>();
    if (state.image) {
      const addImage = (rawId: string) => {
        const id = String(rawId || "").trim();
        if (!id || seen.has(id)) return;
        if (id === "ocr") {
          seen.add(id);
          result.push({ id, label: this.t("capture.ocr"), icon: "scan-text", kind: "image" });
          return;
        }
        if (id === "translate" || id === "explain") {
          seen.add(id);
          result.push({
            id,
            label: this.t(id === "translate" ? "capture.translate" : "capture.explain"),
            icon: builtinSkillMeta(this.t, id).icon,
            kind: "image",
          });
          return;
        }
        const custom = hasOwn(state.customSkills, id) ? state.customSkills[id] : null;
        if (custom && custom.kind === "image") {
          seen.add(id);
          result.push({ id: custom.id, label: custom.label, icon: custom.icon, kind: "image" });
        }
      };
      for (const id of state.captureSkills) addImage(id);
      addImage(this.currentPanelSkill());
      return result;
    }
    const addText = (rawId: string) => {
      const id = String(rawId || "").trim();
      if (!id || seen.has(id)) return;
      const meta = this.skillMeta(id);
      if (meta.kind !== "text" || !skillOpensPanel(id, meta)) return;
      seen.add(id);
      result.push({ id, label: meta.label, icon: meta.icon, kind: "text" });
    };
    for (const id of state.skills) addText(id);
    addText(this.currentPanelSkill());
    return result;
  }

  toggleSkillSwitch(): void {
    const state = this.state;
    if (!state.panelOpen) return;
    state.skillSwitchOpen = !state.skillSwitchOpen;
    state.menuOpen = false;
    state.panelMenuOpen = false;
    this.emit();
  }

  closeSkillSwitch(): void {
    if (!this.state.skillSwitchOpen) return;
    this.state.skillSwitchOpen = false;
    this.emit();
  }

  /** Activates one quick-switch option, re-running that skill on the same text
   * selection or last screenshot without asking for a new selection/capture. */
  switchSkill(skill: string): void {
    const state = this.state;
    const id = String(skill || "").trim();
    if (!state.panelOpen || !id) return;
    state.skillSwitchOpen = false;
    if (state.image) {
      this.switchImageSkill(id);
      return;
    }
    const meta = this.skillMeta(id);
    if (meta.kind !== "text" || !skillOpensPanel(id, meta)) {
      this.emit();
      return;
    }
    this.runSkill(id);
  }

  private switchImageSkill(skillId: string): void {
    const state = this.state;
    const previous = state.image;
    if (!previous || !state.panelOpen) return;
    let action: ImageAction;
    let customId = "";
    if (skillId === "ocr" || skillId === "translate" || skillId === "explain") {
      action = skillId;
    } else {
      const meta = this.skillMeta(skillId);
      if (meta.kind !== "image" || meta.builtin) {
        this.emit();
        return;
      }
      action = "custom";
      customId = meta.id;
    }
    const currentId = previous.action === "custom" ? previous.skillId : previous.action;
    if (currentId === skillId) {
      this.emit();
      return;
    }
    if (!this.api || typeof this.api.captureSwitchSkill !== "function") {
      this.showToast(this.t("picker.toast.switchImageUnsupported"));
      this.emit();
      return;
    }
    this.closeMenu();
    const targetLang =
      action === "translate"
        ? state.targetAuto
          ? "auto"
          : state.targetLang || state.panelLang || state.defaultTargetLang || "auto"
        : "auto";
    const requestId = this.env.makeCaptureRequestId();
    const label =
      action === "custom"
        ? this.skillMeta(customId).label
        : this.t(IMAGE_ACTION_LABELS[action] || "picker.image.result");
    const image: PickerImage = {
      requestId,
      action,
      skillId: customId,
      label,
      targetLang,
      clipboard: previous.clipboard,
      hint: previous.hint,
    };
    const request = this.beginImageRequest(image, requestId);
    const response = this.runAfterSuggestions(request, () =>
      this.api.captureSwitchSkill!(requestId, action, customId, targetLang)
    );
    void Promise.resolve(response).then(
      (result) => {
        if (!request.active) return;
        const typed = (result || {}) as PickerResult;
        if (!typed || typed.ok === false) {
          this.failTranslation(
            request,
            typed && typed.error ? typed.error : this.t("picker.error.switchSkillFailed"),
            (typed && typed.hint) || ""
          );
        }
      },
      (error) => {
        if (request.active) this.failTranslation(request, String(error));
      }
    );
    this.emit();
  }

  /* ---- Panel lifecycle -------------------------------------------------- */

  private setPanelTitle(key: string, fallback: string): void {
    this.state.panelTitleKey = String(key || "");
    this.state.panelTitleFallback = String(fallback || "");
  }

  private setPanelSpeakText(text: string): void {
    this.state.panelSpeakText = String(text || "");
  }

  private setPanelCopyText(text: string): void {
    this.state.panelCopyText = String(text || "");
  }

  private setPanelRetry(callback: (() => void) | null): void {
    this.state.panelRetry = typeof callback === "function" ? callback : null;
  }

  private notifyPanelState(open: boolean): void {
    if (this.api && typeof this.api.panelState === "function") {
      this.callApi(() => this.api.panelState(!!open));
    }
  }

  setInputActivated(active: boolean): void {
    if (this.api && typeof this.api.activate === "function") {
      this.callApi(() => this.api.activate(!!active));
    }
  }

  private applyPanelMode(): void {
    const scroll = this.state.panelMode === "scroll";
    this.state.panelAutoResize = !scroll;
    this.state.lastAutoPanelSize = null;
  }

  setPanelLanguage(targetLang: unknown): void {
    const code = String(targetLang || "").trim();
    if (!code) {
      this.state.panelLang = "";
      this.state.panelLangVisible = false;
      return;
    }
    const normalized = normalizeTargetLang(code);
    this.state.panelLang = normalized;
    this.state.panelLangVisible = true;
  }

  private clearPendingImageTarget(): void {
    this.state.pendingImageTarget = false;
  }

  private showPendingImageTarget(): void {
    this.state.pendingImageTarget = true;
    this.state.panelLang = "";
    this.state.panelLangVisible = true;
  }

  private applyImageTargetLanguage(raw: unknown): string {
    const code = imageTargetLanguageCode(raw);
    if (code) {
      this.clearPendingImageTarget();
      this.setPanelLanguage(code);
      return code;
    }
    this.showPendingImageTarget();
    return "";
  }

  openPanel(titleKey: string, titleFallback: string): void {
    const state = this.state;
    state.menuOpen = false;
    state.panelMenuOpen = false;
    state.skillSwitchOpen = false;
    this.abortActiveRequest();
    this.stopSpeech();
    this.resetFollowup(false);
    if (this.autoPanelResizeTimer !== null) {
      this.env.clearTimeout(this.autoPanelResizeTimer);
      this.autoPanelResizeTimer = null;
    }
    state.autoPanelFollow = true;
    state.image = null;
    state.skillSwitchOpen = false;
    state.panelSkill = "";
    this.setInputActivated(false);
    state.panelOpen = true;
    state.panelRetry = null;
    state.panelSpeakText = "";
    this.setPanelCopyText("");
    this.setPanelTitle(titleKey, titleFallback);
    this.setPanelLanguage("");
    state.pendingImageTarget = false;
    state.autoTargetHidden = false;
    this.setPanelPlainBody(emptyStreamBody());
    this.notifyPanelState(true);
    if (state.panelPinnedPreference) {
      this.setPanelPinned(true, true, false);
    }
    this.applyPanelMode();
    if (state.panelMode === "scroll") {
      const base = state.panelManualSize || { width: DEFAULT_PANEL_WIDTH, height: DEFAULT_PANEL_HEIGHT };
      const savedSize =
        validPanelSize(base.width, base.height) || {
          width: DEFAULT_PANEL_WIDTH,
          height: DEFAULT_PANEL_HEIGHT,
        };
      state.panelManualSize = savedSize;
      state.panelAutoResize = false;
      void this.resize(savedSize.width, savedSize.height);
    } else {
      state.panelAutoResize = true;
      state.lastAutoPanelSize = null;
      void this.resize(AUTO_PANEL_WIDTH, DEFAULT_PANEL_HEIGHT);
      this.resizePanelForContent();
    }
    this.emit();
  }

  /** Replaces the panel body like the legacy setBody(): new content starts at the top. */
  private setPanelPlainBody(main: MainBody): void {
    this.state.main = main;
    this.state.followups = [];
    this.state.autoPanelFollow = true;
    this.requestScroll("top");
  }

  closePanel(): void {
    const state = this.state;
    if (!state.panelOpen) return;
    if (state.panelPinned) {
      // Closing is not a preference change: cancel the pin without remembering.
      this.setPanelPinned(false, true, false);
    }
    this.setInputActivated(false);
    this.abortActiveRequest();
    this.stopSpeech();
    this.resetFollowup(false);
    state.image = null;
    state.panelOpen = false;
    state.panelMenuOpen = false;
    state.skillSwitchOpen = false;
    state.panelSkill = "";
    state.panelRetry = null;
    state.panelSpeakText = "";
    this.setPanelCopyText("");
    this.notifyPanelState(false);
    if (this.api && typeof this.api.close === "function") {
      this.callApi(() => this.api.close());
    } else {
      this.scheduleToolbarResize();
    }
    this.emit();
  }

  resetForHidden(emit = true): void {
    const state = this.state;
    this.abortActiveRequest();
    this.resetFollowup(false);
    this.stopSpeech();
    this.setInputActivated(false);
    state.image = null;
    if (state.surface !== "toolbar") {
      if (state.panelPinned) {
        this.setPanelPinned(false, true, false);
      } else {
        state.panelPinned = false;
      }
      this.notifyPanelState(false);
    }
    state.panelSpeakText = "";
    state.panelRetry = null;
    state.panelOpen = false;
    state.sourceLang = "auto";
    state.targetAuto = true;
    state.targetLang = "";
    state.menuOpen = false;
    state.panelMenuOpen = false;
    state.skillSwitchOpen = false;
    state.panelSkill = "";
    this.scheduleToolbarResize();
    if (emit) this.emit();
  }

  setPanelPinned(pinned: boolean, silent: boolean, remember?: boolean): void {
    const next = !!pinned;
    const state = this.state;
    if (state.panelPinned === next) return;
    state.panelPinned = next;
    this.emit();
    const finish = (result: PickerResult | undefined) => {
      if (result && result.ok && typeof result.pinned === "boolean") {
        if (result.pinned !== state.panelPinned) {
          state.panelPinned = result.pinned;
          this.emit();
        }
      } else if (result && result.ok === false) {
        state.panelPinned = !next;
        this.emit();
        if (!silent) this.showToast(this.t("picker.toast.pinFailed"));
        return;
      }
      if (remember === true) state.panelPinnedPreference = state.panelPinned;
      if (!silent) {
        this.showToast(next ? this.t("picker.toast.pinned") : this.t("picker.toast.unpinned"));
      }
      this.emit();
    };
    try {
      const result = this.api.pin(next, remember === true);
      if (isThenable(result)) Promise.resolve(result).then(finish, (error) => finish({ ok: false, error: String(error) }));
      else finish(result as PickerResult | undefined);
    } catch (error) {
      finish({ ok: false, error: String(error) });
    }
  }

  togglePanelPinned(): void {
    this.setPanelPinned(!this.state.panelPinned, false, true);
  }

  /* ---- Panel auto size / grip / drag ------------------------------------ */

  private autoPanelMaxHeight(): number {
    const screenHeight =
      typeof window !== "undefined" && window.screen && Number.isFinite(window.screen.availHeight)
        ? Number(window.screen.availHeight) || AUTO_PANEL_MAX_HEIGHT
        : AUTO_PANEL_MAX_HEIGHT;
    return Math.max(
      PANEL_MIN_HEIGHT,
      Math.min(AUTO_PANEL_MAX_HEIGHT, Math.floor(screenHeight - AUTO_PANEL_SCREEN_MARGIN))
    );
  }

  private scrollAutoPanelToEnd(): void {
    const state = this.state;
    if (state.panelOpen && state.panelMode === "auto" && state.autoPanelFollow) {
      this.panelDom?.scrollToBottom();
    }
  }

  private followAutoPanelContent(): void {
    const state = this.state;
    if (!state.panelOpen || state.panelMode !== "auto" || !state.autoPanelFollow || this.autoPanelScrollFrame) {
      return;
    }
    this.autoPanelScrollFrame = this.env.raf(() => {
      this.autoPanelScrollFrame = this.env.raf(() => {
        this.autoPanelScrollFrame = 0;
        if (this.disposed) return;
        if (state.panelOpen && state.panelMode === "auto" && state.autoPanelFollow) {
          this.panelDom?.scrollToBottom();
        }
      });
    });
  }

  private flushAutoPanelResize(): void {
    this.autoPanelResizeTimer = null;
    const state = this.state;
    if (!state.panelOpen || state.panelMode !== "auto") return;
    const measure = this.panelDom?.measure();
    if (!measure) return;
    const { panelHeight, bodyHeight, bodyScrollHeight, stagePadY } = measure;
    if (!Number.isFinite(panelHeight) || panelHeight <= 0) return;
    const naturalHeight = panelHeight - bodyHeight + bodyScrollHeight + stagePadY;
    if (!Number.isFinite(naturalHeight) || naturalHeight <= 0) return;
    const width = AUTO_PANEL_WIDTH;
    const maxHeight = this.autoPanelMaxHeight();
    const desiredHeight = Math.ceil(naturalHeight);
    let height = Math.max(PANEL_MIN_HEIGHT, Math.min(maxHeight, desiredHeight));
    const previous = state.lastAutoPanelSize;
    // Intermediate Markdown layouts can transiently become shorter; during the
    // stream, grow only.
    if (previous && previous[0] === width && height < previous[1]) {
      height = previous[1];
    }
    this.scrollAutoPanelToEnd();
    this.followAutoPanelContent();
    if (previous && previous[0] === width && previous[1] === height) return;
    state.lastAutoPanelSize = [width, height];
    // Animate native window height smoothly toward the new content target
    // instead of jumping in coarse 48px steps (which visibly flashed while AI
    // text streamed in). A new target simply updates the running spring.
    if (!animationsEnabled() || !previous || previous[0] !== width || this.autoPanelAnimCurrent <= 0) {
      if (this.autoPanelAnimTimer !== null) {
        this.env.clearTimeout(this.autoPanelAnimTimer);
        this.autoPanelAnimTimer = null;
      }
      this.autoPanelAnimCurrent = height;
      this.autoPanelAnimTarget = height;
      void this.resize(width, height).then(() => {
        if (!state.panelOpen || state.panelMode !== "auto" || !state.autoPanelFollow) return;
        this.followAutoPanelContent();
      });
      return;
    }
    this.autoPanelAnimTarget = height;
    if (this.autoPanelAnimTimer === null) this.tickAutoPanelHeight();
  }

  private tickAutoPanelHeight(): void {
    if (this.autoPanelAnimTimer !== null) return;
    const step = () => {
      this.autoPanelAnimTimer = null;
      const state = this.state;
      if (!state.panelOpen || state.panelMode !== "auto" || this.autoPanelAnimCurrent <= 0) return;
      const current = this.autoPanelAnimCurrent;
      const target = this.autoPanelAnimTarget;
      const delta = target - current;
      if (Math.abs(delta) <= 0.6) {
        this.autoPanelAnimCurrent = target;
        void this.resize(AUTO_PANEL_WIDTH, Math.round(target)).then(() => {
          if (!state.panelOpen || state.panelMode !== "auto" || !state.autoPanelFollow) return;
          this.followAutoPanelContent();
        });
        return;
      }
      const next = current + delta * 0.3;
      this.autoPanelAnimCurrent = next;
      void this.resize(AUTO_PANEL_WIDTH, Math.round(next));
      this.autoPanelAnimTimer = this.env.setTimeout(step, 20);
    };
    step();
  }

  resizePanelForContent(): void {
    const state = this.state;
    if (!state.panelOpen || state.panelMode !== "auto" || this.autoPanelResizeTimer !== null) return;
    this.autoPanelResizeTimer = this.env.setTimeout(
      () => this.flushAutoPanelResize(),
      AUTO_PANEL_RESIZE_INTERVAL_MS
    );
  }

  private requestScroll(target: "top" | "bottom"): void {
    this.state.scrollRequest = { seq: ++this.scrollSeq, target };
  }

  setAutoPanelFollow(value: boolean): void {
    this.state.autoPanelFollow = !!value;
  }

  /** Scroll-mode/auto-mode body scroll tracking for the auto-height follow. */
  handlePanelBodyScroll(): void {
    const state = this.state;
    if (!state.panelOpen || state.panelMode !== "auto") return;
    const near = this.panelDom?.isNearBottom();
    if (near === true) state.autoPanelFollow = true;
    else if (near === false) state.autoPanelFollow = false;
  }

  handlePanelBodyWheel(deltaY: number): void {
    const state = this.state;
    if (!state.panelOpen || state.panelMode !== "auto") return;
    if (deltaY < 0) {
      state.autoPanelFollow = false;
      return;
    }
    this.env.raf(() => {
      if (state.panelOpen && state.panelMode === "auto" && this.panelDom?.isNearBottom()) {
        state.autoPanelFollow = true;
      }
    });
  }

  handlePanelBodyKeyDown(key: string): void {
    const state = this.state;
    if (!state.panelOpen || state.panelMode !== "auto") return;
    if (key === "PageUp" || key === "Home" || key === "ArrowUp") {
      state.autoPanelFollow = false;
    } else if (key === "End") {
      state.autoPanelFollow = true;
      this.followAutoPanelContent();
    } else if (
      (key === "PageDown" || key === "ArrowDown") &&
      this.panelDom?.isNearBottom()
    ) {
      state.autoPanelFollow = true;
    }
  }

  bodyHasText(): boolean {
    return this.panelBodyText().trim().length > 0;
  }

  private isDragExcludedTarget(target: EventTarget | null): boolean {
    const node = target as Element | null;
    if (!node || typeof (node as Element).closest !== "function") {
      const parent = (node as Node | null)?.parentElement;
      if (!parent || typeof parent.closest !== "function") return true;
      return !!parent.closest("button, select, input, textarea, a, label, [contenteditable]");
    }
    return !!node.closest("button, select, input, textarea, a, label, [contenteditable]");
  }

  beginPanelDrag(event: MouseEvent): void {
    const state = this.state;
    if (!state.panelOpen || event.button !== 0) return;
    if (this.isDragExcludedTarget(event.target)) return;
    this.panelDrag.active = true;
    this.panelDrag.session += 1;
    this.panelDrag.lastX = Number(event.screenX) || 0;
    this.panelDrag.lastY = Number(event.screenY) || 0;
    this.panelDrag.pendingX = 0;
    this.panelDrag.pendingY = 0;
    state.panelDragging = true;
    event.preventDefault();
    document.addEventListener("mousemove", this.onPanelDragMove);
    document.addEventListener("mouseup", this.onPanelDragEnd);
    window.addEventListener("blur", this.onPanelDragEnd);
    this.emit();
  }

  private queuePanelDrag(dx: number, dy: number): void {
    this.panelDrag.pendingX += dx;
    this.panelDrag.pendingY += dy;
    if (!this.panelDrag.frame) {
      this.panelDrag.frame = this.env.raf(() => this.flushPanelDrag());
    }
  }

  private flushPanelDrag(): void {
    this.panelDrag.frame = 0;
    const dx = this.panelDrag.pendingX;
    const dy = this.panelDrag.pendingY;
    this.panelDrag.pendingX = 0;
    this.panelDrag.pendingY = 0;
    if (!dx && !dy) return;
    if (!this.api || typeof this.api.dragPanel !== "function") {
      this.endPanelDrag();
      return;
    }
    const session = this.panelDrag.session;
    try {
      const result = this.api.dragPanel(dx, dy);
      if (isThenable(result)) {
        Promise.resolve(result).then(
          (response) => {
            const rejected =
              !!response && (response as PickerResult).ok === false && this.panelDrag.active && this.panelDrag.session === session;
            if (rejected) this.endPanelDrag();
          },
          () => {
            if (this.panelDrag.active && this.panelDrag.session === session) this.endPanelDrag();
          }
        );
      }
    } catch {
      this.endPanelDrag();
    }
  }

  private onPanelDragMove = (event: MouseEvent): void => {
    if (!this.panelDrag.active) return;
    if (!this.state.panelOpen || event.buttons === 0) {
      this.endPanelDrag();
      return;
    }
    const x = Number(event.screenX) || 0;
    const y = Number(event.screenY) || 0;
    const dx = x - this.panelDrag.lastX;
    const dy = y - this.panelDrag.lastY;
    if (!dx && !dy) return;
    this.panelDrag.lastX = x;
    this.panelDrag.lastY = y;
    this.queuePanelDrag(dx, dy);
  };

  private onPanelDragEnd = (): void => {
    this.endPanelDrag();
  };

  endPanelDrag(): void {
    if (!this.panelDrag.active) return;
    this.panelDrag.active = false;
    if (this.panelDrag.frame) {
      this.env.caf(this.panelDrag.frame);
      this.panelDrag.frame = 0;
    }
    this.flushPanelDrag();
    if (this.panelDrag.frame) {
      this.env.caf(this.panelDrag.frame);
      this.panelDrag.frame = 0;
    }
    document.removeEventListener("mousemove", this.onPanelDragMove);
    document.removeEventListener("mouseup", this.onPanelDragEnd);
    window.removeEventListener("blur", this.onPanelDragEnd);
    this.state.panelDragging = false;
    this.emit();
  }

  /* ---- Panel resize grip (scroll mode) ---------------------------------- */

  private flushPanelResize(): void {
    this.panelResize.frame = 0;
    const state = this.state;
    if (!this.panelResize.active || state.panelMode !== "scroll") return;
    const targetWidth = Number(this.panelResize.targetWidth);
    const targetHeight = Number(this.panelResize.targetHeight);
    if (!Number.isFinite(targetWidth) || !Number.isFinite(targetHeight)) return;
    const size = {
      width: Math.max(PANEL_MIN_WIDTH, Math.round(targetWidth)),
      height: Math.max(PANEL_MIN_HEIGHT, Math.round(targetHeight)),
    };
    if (
      this.panelResize.size &&
      size.width === this.panelResize.size.width &&
      size.height === this.panelResize.size.height
    ) {
      return;
    }
    this.panelResize.size = size;
    this.panelResize.applied = true;
    state.panelAutoResize = false;
    state.panelManualSize = { width: size.width, height: size.height };
    void this.resize(size.width, size.height);
  }

  private queuePanelResize(width: number, height: number): void {
    this.panelResize.targetWidth = width;
    this.panelResize.targetHeight = height;
    if (!this.panelResize.frame) {
      this.panelResize.frame = this.env.raf(() => this.flushPanelResize());
    }
  }

  beginPanelResize(event: MouseEvent): void {
    const state = this.state;
    if (!state.panelOpen || state.panelMode !== "scroll" || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    this.panelResize.active = true;
    this.panelResize.applied = false;
    this.panelResize.startX = Number(event.screenX) || 0;
    this.panelResize.startY = Number(event.screenY) || 0;
    this.panelResize.startWidth = Math.max(window.innerWidth, PANEL_MIN_WIDTH);
    this.panelResize.startHeight = Math.max(window.innerHeight, PANEL_MIN_HEIGHT);
    this.panelResize.targetWidth = this.panelResize.startWidth;
    this.panelResize.targetHeight = this.panelResize.startHeight;
    this.panelResize.size = {
      width: this.panelResize.startWidth,
      height: this.panelResize.startHeight,
    };
    state.panelResizing = true;
    document.addEventListener("mousemove", this.onPanelResizeMove);
    document.addEventListener("mouseup", this.onPanelResizeEnd);
    window.addEventListener("blur", this.onPanelResizeEnd);
    this.emit();
  }

  private onPanelResizeMove = (event: MouseEvent): void => {
    if (!this.panelResize.active) return;
    if (!this.state.panelOpen || event.buttons === 0) {
      this.endPanelResize();
      return;
    }
    const x = Number(event.screenX) || 0;
    const y = Number(event.screenY) || 0;
    this.queuePanelResize(
      this.panelResize.startWidth + (x - this.panelResize.startX),
      this.panelResize.startHeight + (y - this.panelResize.startY)
    );
  };

  private onPanelResizeEnd = (): void => {
    this.endPanelResize();
  };

  endPanelResize(): void {
    if (!this.panelResize.active) return;
    this.flushPanelResize();
    this.panelResize.active = false;
    if (this.panelResize.frame) {
      this.env.caf(this.panelResize.frame);
      this.panelResize.frame = 0;
    }
    if (this.panelResize.applied && this.panelResize.size) {
      savePanelSize(this.panelResize.size, this.storage);
    }
    document.removeEventListener("mousemove", this.onPanelResizeMove);
    document.removeEventListener("mouseup", this.onPanelResizeEnd);
    window.removeEventListener("blur", this.onPanelResizeEnd);
    this.state.panelResizing = false;
    this.emit();
  }

  resetPanelSize(event?: { preventDefault(): void; stopPropagation(): void }): void {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const state = this.state;
    this.panelResize.active = false;
    this.panelResize.applied = false;
    if (this.panelResize.frame) {
      this.env.caf(this.panelResize.frame);
      this.panelResize.frame = 0;
    }
    document.removeEventListener("mousemove", this.onPanelResizeMove);
    document.removeEventListener("mouseup", this.onPanelResizeEnd);
    window.removeEventListener("blur", this.onPanelResizeEnd);
    state.panelResizing = false;
    state.panelManualSize = null;
    clearPanelSize(this.storage);
    if (state.panelMode === "scroll") {
      state.panelAutoResize = false;
      if (state.panelOpen) void this.resize(DEFAULT_PANEL_WIDTH, DEFAULT_PANEL_HEIGHT);
      this.emit();
      return;
    }
    state.panelAutoResize = true;
    if (state.panelOpen) {
      void this.resize(AUTO_PANEL_WIDTH, DEFAULT_PANEL_HEIGHT);
      this.resizePanelForContent();
    }
    this.emit();
  }

  /* ---- Target language selector ----------------------------------------- */

  onTargetLanguageChange(value: string): void {
    const state = this.state;
    if (!state.panelOpen) return;
    const requested = String(value || "").trim().toLowerCase();
    if (state.image) {
      if (state.image.action !== "translate") return;
      if (requested === "auto") {
        this.retryImageRequest("auto");
      } else {
        this.switchImageTargetLanguage(value);
      }
      return;
    }
    if (requested === "auto") {
      this.translateSkill("auto");
      return;
    }
    this.translateSkill(value);
  }

  onSourceLanguageChange(value: string): void {
    const state = this.state;
    const next = normalizeSourceLang(value, buildSourceLanguages(this.t));
    if (next === state.sourceLang) return;
    state.sourceLang = next;
    if (state.image) {
      if (state.image.action === "translate") {
        if (state.targetAuto) {
          this.retryImageRequest("auto");
        } else {
          this.retryImageRequest(state.targetLang || state.panelLang || "auto");
        }
        return;
      }
      this.emit();
      return;
    }
    if (state.panelOpen && state.panelLangVisible) {
      this.translateSkill(state.targetAuto ? "auto" : state.targetLang || undefined);
      return;
    }
    this.emit();
  }

  switchImageTargetLanguage(targetLang: string): void {
    const image = this.state.image;
    if (!image || image.action !== "translate" || !this.state.panelOpen) return;
    const code = imageTargetLanguageCode(targetLang);
    if (!code) {
      this.applyImageTargetLanguage(image.targetLang);
      this.emit();
      return;
    }
    this.state.targetAuto = false;
    if (code === imageTargetLanguageCode(image.targetLang)) {
      this.emit();
      return;
    }
    image.targetLang = code;
    this.retryImageRequest(code);
  }

  /* ---- Follow-up controller (ported verbatim) --------------------------- */

  private findBlock(blockId: string | undefined): FollowupBlock | undefined {
    if (!blockId) return undefined;
    return this.state.followups.find((block) => block.id === blockId);
  }

  private setFollowupSuggestionsInternal(list: string[]): void {
    this.state.suggestions = list.slice();
  }

  setFollowupSuggestions(list: string[], emit = true): void {
    this.setFollowupSuggestionsInternal(list);
    if (emit) this.emit();
  }

  cancelFollowupSuggestions(): Promise<void> | null {
    const current = this.suggestionRequest;
    if (!current) return this.suggestionCancellation;
    this.suggestionRequest = null;
    const previous = this.suggestionCancellation;
    let cancellation: PromiseLike<unknown> | null = null;
    try {
      cancellation =
        this.api && typeof this.api.cancelFollowups === "function"
          ? this.api.cancelFollowups(current.id)
          : null;
    } catch {
      cancellation = null;
    }
    const pending: Promise<void> = Promise.all([previous, cancellation])
      .catch(() => undefined)
      .then(() => undefined);
    this.suggestionCancellation = pending;
    pending.then(() => {
      if (this.suggestionCancellation === pending) this.suggestionCancellation = null;
    });
    return pending;
  }

  /** Runs a new primary request after pending suggestion cancellations settle. */
  runAfterSuggestions(request: StreamRequest | null, start: () => unknown): Promise<unknown> {
    const pending = this.cancelFollowupSuggestions();
    const dispatch = () => {
      if (request && (!request.active || this.activeRequest !== request)) return { ok: true };
      const result = start();
      if (request) void this.refreshFollowupSuggestions(request, false, true);
      return result;
    };
    if (pending) return pending.then(dispatch);
    try {
      return Promise.resolve(dispatch());
    } catch (error) {
      return Promise.reject(error);
    }
  }

  invalidateFollowupSuggestions(): void {
    const state = this.state;
    state.suggestionVersion += 1;
    state.suggestionRound = -1;
    if (this.suggestionPrefetch) {
      this.env.clearTimeout(this.suggestionPrefetch.timer);
      this.env.clearTimeout(this.suggestionPrefetch.startTimer);
    }
    this.suggestionPrefetch = null;
    this.cancelFollowupSuggestions();
    this.setFollowupSuggestions([], false);
  }

  private async refreshFollowupSuggestions(
    request: StreamRequest | null,
    completed = false,
    dispatched = false
  ): Promise<void> {
    const state = this.state;
    if (
      !request ||
      request.suggestionsStarted ||
      request.failed ||
      !state.suggestionsAvailable ||
      !state.panelOpen ||
      !this.api ||
      typeof this.api.generateFollowups !== "function"
    ) {
      return;
    }
    let source = state.text;
    if (state.image) {
      source =
        [state.image.ocrText, state.image.cachedText, state.image.sourceText, state.image.text].find(
          (text): text is string => typeof text === "string" && text.trim().length > 0
        ) || source;
    }
    const body = String(request.raw || "").trim();
    if (
      !String(source || "").trim() &&
      !(request.kind === "followup" && request.question) &&
      (!body || (!completed && body.replace(/\s/g, "").length < 120))
    ) {
      return;
    }
    request.suggestionsStarted = true;
    const session = state.followupSession;
    const version = ++state.suggestionVersion;
    const round = state.followupHistory.length;
    const history: PickerFollowupHistoryEntry[] = state.followupHistory.map((turn) => ({
      question: turn.question,
      answer: turn.answer,
    }));
    if (request.kind === "followup" && !completed) {
      history.push({ question: request.question || "", answer: request.raw || "" });
    }
    const initialAnswer = request.kind === "followup" ? state.initialAnswer : request.raw || "";
    const skill =
      request.kind === "followup"
        ? state.followupSkill
        : request.skillId || request.imageAction || request.action || request.kind;
    const current: SuggestionPrefetch = {
      id: "suggest-" + ++this.suggestionSeq,
      request,
      ready: false,
      list: [],
      done: false,
      deadline: 0,
      timer: null,
      startTimer: null,
      session,
      version,
      round: round + (request.kind === "followup" && !completed ? 1 : 0),
    };
    this.suggestionPrefetch = current;
    this.setFollowupSuggestions([], false);
    const pending = this.cancelFollowupSuggestions();
    if (pending) await pending;
    if (
      this.suggestionPrefetch !== current ||
      !state.panelOpen ||
      !state.suggestionsAvailable ||
      session !== state.followupSession ||
      version !== state.suggestionVersion
    ) {
      return;
    }
    const generate = async () => {
      if (
        this.suggestionPrefetch !== current ||
        !state.panelOpen ||
        !state.suggestionsAvailable ||
        session !== state.followupSession ||
        version !== state.suggestionVersion
      ) {
        return;
      }
      this.suggestionRequest = current;
      try {
        const response = await this.api.generateFollowups(
          current.id,
          skill,
          source,
          initialAnswer,
          history
        );
        if (
          this.suggestionPrefetch !== current ||
          session !== state.followupSession ||
          version !== state.suggestionVersion ||
          !state.panelOpen ||
          !state.suggestionsAvailable
        ) {
          return;
        }
        const rawList: unknown[] =
          response && response.ok && response.requestId === current.id && Array.isArray(response.suggestions)
            ? response.suggestions
            : [];
        current.list = rawList
          .filter((text): text is string => typeof text === "string" && text.trim().length > 0)
          .map((text) => text.trim())
          .filter((text, index, all) => all.indexOf(text) === index)
          .slice(0, 3);
        current.ready = true;
        this.showPrefetchedSuggestions(current);
      } catch {
        // Optional generation failures never affect the main answer.
        current.ready = true;
      } finally {
        if (this.suggestionRequest === current) this.suggestionRequest = null;
        if (current.ready) this.env.clearTimeout(current.timer);
      }
    };
    // Dispatch the main request first so it can acquire its inference slot.
    if (dispatched) {
      current.startTimer = this.env.setTimeout(() => void generate(), SUGGESTION_DISPATCH_DELAY_MS);
    } else {
      await generate();
    }
  }

  private showPrefetchedSuggestions(current: SuggestionPrefetch): void {
    const state = this.state;
    if (
      this.suggestionPrefetch !== current ||
      !current.done ||
      !current.ready ||
      !state.panelOpen ||
      !state.suggestionsAvailable ||
      state.followupBusy ||
      current.session !== state.followupSession ||
      current.version !== state.suggestionVersion ||
      current.round !== state.followupHistory.length
    ) {
      return;
    }
    if (this.env.now() > current.deadline) {
      this.invalidateFollowupSuggestions();
      this.emit();
      return;
    }
    this.env.clearTimeout(current.timer);
    this.setFollowupSuggestions(current.list);
  }

  private finishFollowupSuggestions(request: StreamRequest): void {
    void this.refreshFollowupSuggestions(request, true, false);
    const current = this.suggestionPrefetch;
    if (!current || current.request !== request || current.done) return;
    current.done = true;
    current.deadline = this.env.now() + SUGGESTION_WAIT_MS;
    if (current.ready) {
      this.showPrefetchedSuggestions(current);
    } else {
      current.timer = this.env.setTimeout(() => {
        if (this.suggestionPrefetch === current) {
          this.invalidateFollowupSuggestions();
          this.emit();
        }
      }, SUGGESTION_WAIT_MS);
    }
  }

  enableFollowup(request: StreamRequest | null): void {
    if (!request) return;
    const state = this.state;
    const answer = String(request.raw || "").trim();
    if (!answer) return;
    state.followupAnswer = request.raw;
    state.initialAnswer = request.raw;
    state.followupSkill =
      request.skillId || request.imageAction || request.action || request.kind;
    state.followupBusy = false;
    state.followupVisible = state.suggestionsAvailable;
    this.finishFollowupSuggestions(request);
  }

  setFollowupBusy(busy: boolean): void {
    this.state.followupBusy = !!busy;
  }

  setFollowupInput(value: string): void {
    const next = String(value == null ? "" : value);
    if (this.state.followupInput === next) return;
    this.state.followupInput = next;
    // The follow-up input is controlled by React state, so each edit must render.
    this.emit();
  }

  resetFollowup(emit = true): void {
    const state = this.state;
    state.followupSession += 1;
    this.invalidateFollowupSuggestions();
    state.followupHistory = [];
    state.followupAnswer = "";
    state.initialAnswer = "";
    state.followupSkill = "";
    state.followupBusy = false;
    state.followupInput = "";
    state.followupVisible = false;
    state.followups = [];
    this.setFollowupSuggestions([], false);
    if (emit) this.emit();
  }

  submitFollowup(questionOverride?: string): void {
    const state = this.state;
    if (!state.panelOpen || !state.followupVisible) return;
    if (state.followupBusy || (this.activeRequest && this.activeRequest.active)) return;
    const rawQuestion = questionOverride == null ? state.followupInput : questionOverride;
    const question = String(rawQuestion == null ? "" : rawQuestion)
      .replace(/\s+/g, " ")
      .trim();
    if (!question) return;
    const imageMode = !!state.image;
    if (imageMode) {
      if (!this.api || typeof this.api.captureFollowup !== "function") {
        this.showToast(this.t("picker.error.followupUnsupported"));
        return;
      }
    } else if (!this.api || typeof this.api.followup !== "function") {
      this.showToast(this.t("picker.error.followupUnsupported"));
      return;
    }
    this.invalidateFollowupSuggestions();
    const previousAnswer = state.initialAnswer;
    const history = state.followupHistory.map((turn) => ({
      question: turn.question,
      answer: turn.answer,
    }));
    const block: FollowupBlock = {
      id: "followup-block-" + ++this.followupBlockSeq,
      question,
      raw: "",
      loading: true,
      stopped: false,
      failed: null,
      errorNote: "",
      retryKind: null,
      repetitionTurn: null,
    };
    state.followups.push(block);
    state.followupInput = "";
    this.setFollowupBusy(true);
    const request: StreamRequest = {
      id: this.env.makeRequestId(),
      kind: "followup",
      question,
      blockId: block.id,
      raw: "",
      finishReason: null,
      partial: false,
      active: true,
      failed: false,
      sawContent: false,
    };
    this.activeRequest = request;
    state.translating = true;
    this.requestScroll("bottom");
    const source = state.text;
    const stream = this.runAfterSuggestions(request, () =>
      imageMode
        ? this.api.captureFollowup(request.id, question, previousAnswer, history)
        : this.api.followup(request.id, source, previousAnswer, question, history)
    );
    this.emit();
    void Promise.resolve(stream).then(
      (response) => {
        if (!request.active) return;
        const result = (response || {}) as PickerResult;
        if (!result.ok) {
          this.failFollowup(
            request,
            result.error || this.t("picker.error.followupFailed"),
            result.hint || ""
          );
        }
      },
      (error) => {
        this.failFollowup(request, String(error));
      }
    );
  }

  retryFollowup(blockId: string): void {
    const state = this.state;
    if (state.followupBusy || (this.activeRequest && this.activeRequest.active)) return;
    const block = this.findBlock(blockId);
    if (!block) return;
    if (block.retryKind === "repetition" && block.repetitionTurn) {
      // A retry replaces this partial turn rather than duplicating history.
      const index = state.followupHistory.findIndex((turn) => turn === block.repetitionTurn);
      if (index >= 0) state.followupHistory.splice(index, 1);
    } else if (block.retryKind !== "failed") {
      return;
    }
    state.followups = state.followups.filter((item) => item.id !== blockId);
    this.submitFollowup(block.question);
  }

  finishFollowup(request: StreamRequest): void {
    if (!request || !request.active) return;
    const state = this.state;
    request.finishReason = request.finishReason || "complete";
    request.partial = request.finishReason === "repetition";
    request.active = false;
    if (this.activeRequest === request) this.activeRequest = null;
    state.translating = false;
    this.removeLoadingRow(request);
    const block = this.findBlock(request.blockId);
    const answer = String(request.raw || "").trim();
    if (!answer) {
      this.failFollowup(request, this.t("picker.error.followupEmpty"));
      return;
    }
    if (block) {
      block.raw = request.raw;
      block.loading = false;
    }
    state.followupHistory.push({ question: request.question || "", answer: request.raw });
    this.setFollowupBusy(false);
    this.finishFollowupSuggestions(request);
    const plain = plainFromMarkdown(request.raw);
    this.setPanelSpeakText(plain);
    this.setPanelCopyText(plain);
    this.requestScroll("bottom");
    this.resizePanelForContent();
    this.emit();
  }

  failFollowup(request: StreamRequest, message?: string, hint?: string): void {
    if (!request || request.failed || request.finishReason === "repetition") return;
    const state = this.state;
    this.invalidateFollowupSuggestions();
    request.failed = true;
    request.active = false;
    if (this.activeRequest === request) this.activeRequest = null;
    state.translating = false;
    this.removeLoadingRow(request);
    const text = friendlyError(this.t, message || this.t("picker.error.followupFailed"));
    const block = this.findBlock(request.blockId);
    if (block) {
      if (String(request.raw || "").trim()) block.raw = request.raw;
      block.loading = false;
      block.failed = { message: text, hint: String(hint || "") };
      block.retryKind = "failed";
    }
    this.setFollowupBusy(false);
    this.requestScroll("bottom");
    this.resizePanelForContent();
    this.emit();
  }

  /* ---- Streaming helpers ------------------------------------------------ */

  private removeLoadingRow(request: StreamRequest): void {
    if (!request) return;
    if (request.kind === "followup") {
      const block = this.findBlock(request.blockId);
      if (block) block.loading = false;
      return;
    }
    const main = this.state.main;
    if (main.kind === "stream") main.loadingText = null;
  }

  private requestOutputText(request: StreamRequest | null): string {
    if (!request) return "";
    return request.plain ? String(request.raw || "") : plainFromMarkdown(request.raw);
  }

  private renderRequestResult(request: StreamRequest): void {
    if (!request) return;
    if (request.kind === "followup") {
      const block = this.findBlock(request.blockId);
      if (block) block.raw = request.raw;
      return;
    }
    const main = this.state.main;
    if (main.kind === "stream") main.raw = request.raw;
  }

  private renderTranslationDraft(request: StreamRequest): void {
    if (!request || !request.active || request.renderPending) return;
    request.renderPending = true;
    this.env.raf(() => {
      request.renderPending = false;
      if (!request.active || this.disposed) return;
      const state = this.state;
      const stickToBottom = state.panelMode === "auto" ? state.autoPanelFollow : false;
      this.renderRequestResult(request);
      if (stickToBottom) {
        this.scrollAutoPanelToEnd();
        this.followAutoPanelContent();
      }
      const output = this.requestOutputText(request);
      this.setPanelSpeakText(output);
      this.setPanelCopyText(output);
      this.resizePanelForContent();
      this.emit();
    });
  }

  abortActiveRequest(): void {
    const request = this.activeRequest;
    this.activeRequest = null;
    this.state.translating = false;
    if (request && request.active) {
      request.active = false;
      if (this.api && typeof this.api.abortTranslate === "function") {
        this.callApi(() => this.api.abortTranslate(request.id));
      }
    }
  }

  stopActiveRequest(): void {
    const request = this.activeRequest;
    const state = this.state;
    if (!request || !request.active) {
      this.emit();
      return;
    }
    request.active = false;
    request.finishReason = "stopped";
    request.partial = true;
    this.activeRequest = null;
    state.translating = false;
    this.invalidateFollowupSuggestions();
    if (this.api && typeof this.api.abortTranslate === "function") {
      this.callApi(() => this.api.abortTranslate(request.id));
    }
    this.removeLoadingRow(request);
    this.renderRequestResult(request);
    const output = this.requestOutputText(request);
    this.setPanelSpeakText(output);
    this.setPanelCopyText(output);
    if (request.kind === "followup") {
      const block = this.findBlock(request.blockId);
      if (block) {
        block.raw = request.raw;
        block.stopped = true;
      }
      this.setFollowupBusy(false);
    } else {
      const main = state.main;
      if (main.kind === "stream") main.tail.push({ kind: "stopped", text: this.t("picker.note.stopped") });
    }
    this.resizePanelForContent();
    this.emit();
  }

  private appendErrorNote(request: StreamRequest, message: string): void {
    if (request.kind === "followup") {
      const block = this.findBlock(request.blockId);
      if (block && !block.errorNote) {
        block.errorNote = message;
        this.resizePanelForContent();
      }
      return;
    }
    const main = this.state.main;
    if (main.kind !== "stream") return;
    if (main.tail.some((note) => note.kind === "error")) return;
    main.tail.push({ kind: "error", text: message });
    this.resizePanelForContent();
  }

  private stopRepeatedRequest(request: StreamRequest): void {
    const state = this.state;
    request.finishReason = "repetition";
    request.partial = true;
    this.invalidateFollowupSuggestions();
    // Mark terminal before aborting; even a synchronous late event is ignored.
    this.abortActiveRequest();
    this.removeLoadingRow(request);
    if (request.kind === "followup") {
      const block = this.findBlock(request.blockId);
      if (block) {
        block.raw = request.raw;
        block.loading = false;
        block.errorNote = this.t("picker.error.repetitionStopped");
        const turn = { question: request.question || "", answer: request.raw };
        state.followupHistory.push(turn);
        // Retry replaces this exact history entry instead of duplicating it.
        block.repetitionTurn = turn;
        block.retryKind = "repetition";
      } else {
        state.followupHistory.push({ question: request.question || "", answer: request.raw });
      }
      this.setFollowupBusy(false);
    } else {
      this.renderRequestResult(request);
      this.appendErrorNote(request, this.t("picker.error.repetitionStopped"));
      this.enableFollowup(request);
    }
    const output = this.requestOutputText(request);
    this.setPanelSpeakText(output);
    this.setPanelCopyText(output);
    this.resizePanelForContent();
    this.emit();
  }

  handleTranslateEvent(event: PickerStreamEvent | null | undefined): void {
    const request = this.activeRequest;
    const state = this.state;
    if (!request || !request.active || !event) return;
    if (String(event.requestId || "") !== request.id) return;
    if (event.type === "target") {
      // Screenshot translation: the shell resolved the real target language.
      if (request.kind !== "image" || request.imageAction !== "translate") return;
      const resolvedTarget = imageTargetLanguageCode(event.targetLang);
      if (!resolvedTarget) return;
      request.targetLang = resolvedTarget;
      if (state.image) state.image.targetLang = resolvedTarget;
      this.clearPendingImageTarget();
      this.setPanelLanguage(resolvedTarget);
      this.emit();
      return;
    }
    if (event.type === "chunk") {
      request.sawContent = true;
      this.removeLoadingRow(request);
      request.raw += String(event.text || "");
      const guarded = guardRepetition(request.raw, request, state.text);
      if (guarded.repeated) {
        request.raw = guarded.text;
        this.stopRepeatedRequest(request);
        return;
      }
      this.renderTranslationDraft(request);
      void this.refreshFollowupSuggestions(request);
      return;
    }
    if (event.type === "done") {
      if (request.kind === "followup") this.finishFollowup(request);
      else this.finishTranslation(request);
      return;
    }
    if (event.type === "error") {
      const message = String(event.message || "");
      const hint = String(event.hint || "");
      if (request.kind === "followup") {
        this.failFollowup(request, message || this.t("picker.error.followupFailed"), hint);
      } else {
        this.failTranslation(request, message || requestFailureTitle(this.t, request), hint);
      }
    }
  }

  finishTranslation(request: StreamRequest): void {
    if (!request || !request.active) return;
    const state = this.state;
    request.finishReason = request.finishReason || "complete";
    request.partial = request.finishReason === "repetition";
    request.active = false;
    if (this.activeRequest === request) this.activeRequest = null;
    state.translating = false;
    this.removeLoadingRow(request);
    if (!String(request.raw || "").trim()) {
      this.failTranslation(request, emptyResultMessage(this.t, request));
      return;
    }
    this.renderRequestResult(request);
    const output = this.requestOutputText(request);
    this.setPanelSpeakText(output);
    this.setPanelCopyText(output);
    this.enableFollowup(request);
    this.resizePanelForContent();
    this.emit();
  }

  failTranslation(request: StreamRequest, message?: string, hint?: string): void {
    if (!request || request.failed || request.finishReason === "repetition") return;
    const state = this.state;
    this.invalidateFollowupSuggestions();
    request.failed = true;
    request.active = false;
    if (this.activeRequest === request) this.activeRequest = null;
    state.translating = false;
    this.removeLoadingRow(request);
    const text = friendlyError(this.t, message || requestFailureTitle(this.t, request));
    if (String(request.raw || "").trim()) {
      this.appendErrorNote(request, text);
      this.renderRequestResult(request);
      const output = this.requestOutputText(request);
      this.setPanelSpeakText(output);
      this.setPanelCopyText(output);
      this.resizePanelForContent();
      this.emit();
      return;
    }
    const kind =
      request.kind === "custom"
        ? "custom"
        : request.kind === "polish"
          ? "polish"
          : request.kind === "assist"
            ? "assist"
            : "translate";
    const hintText =
      hint ||
      (request.kind === "image"
        ? imageErrorHint(this.t, request, text)
        : hintForError(this.t, text, kind));
    this.renderErrorPanel(
      requestFailureTitle(this.t, request),
      text,
      hintText,
      () => this.retryRequest(request)
    );
    this.emit();
  }

  private renderErrorPanel(
    title: string,
    message: string,
    hint: string,
    retry: (() => void) | null
  ): void {
    this.setPanelRetry(retry);
    this.setPanelSpeakText("");
    this.setPanelCopyText("");
    this.setPanelPlainBody({
      kind: "error",
      title,
      message,
      hint: hint || "",
      canRetry: typeof retry === "function",
    });
    this.resizePanelForContent();
  }

  private retryRequest(request: StreamRequest): void {
    if (!request) return;
    if (request.kind === "image") {
      this.retryImageRequest();
      return;
    }
    if (request.kind === "custom" && request.skillId) {
      this.startCustomSkill(request.skillId);
      return;
    }
    if (request.kind === "polish") {
      this.startPolish();
      return;
    }
    if (request.kind === "assist") {
      this.assistSkill(request.action || "summarize");
      return;
    }
    this.translateSkill(
      this.state.targetAuto ? "auto" : this.state.targetLang || this.state.panelLang || undefined
    );
  }

  /* ---- Translate / polish / assist / custom ----------------------------- */

  private streamStart(
    request: StreamRequest,
    invoke: () => Promise<PickerResult>,
    failureMessage: string,
    failureHint?: string
  ): void {
    const state = this.state;
    this.activeRequest = request;
    state.translating = true;
    this.resizePanelForContent();
    const stream = this.runAfterSuggestions(request, invoke);
    this.emit();
    void Promise.resolve(stream).then(
      (response) => {
        if (!request.active) return;
        const result = (response || {}) as PickerResult;
        if (!result || result.ok === false) {
          this.failTranslation(
            request,
            result && result.error ? result.error : failureMessage,
            (result && result.hint) || failureHint || ""
          );
        }
      },
      (error) => {
        this.failTranslation(request, String(error));
      }
    );
  }

  translateSkill(targetOverride?: string): void {
    const state = this.state;
    this.openPanel("skill.translate", "");
    state.panelSkill = "translate";
    const autoMode = targetOverride == null || targetOverride.trim().toLowerCase() === "auto";
    state.targetAuto = autoMode;
    const resolved = autoMode
      ? resolveTargetLang(state.text, "auto", state.locale, state.sourceLang)
      : targetOverride;
    const targetLang = normalizeTargetLang(resolved || FALLBACK_TARGET_LANG);
    state.targetLang = targetLang;
    this.setPanelLanguage(targetLang);
    this.setPanelRetry(() =>
      this.translateSkill(this.state.targetAuto ? "auto" : this.state.targetLang || undefined)
    );

    const target = state.text;
    this.setPanelPlainBody({
      kind: "stream",
      source: { text: target },
      note: null,
      loadingText: this.t("picker.loading.translate"),
      plain: false,
      raw: "",
      tail: [],
    });
    const request: StreamRequest = {
      id: this.env.makeRequestId(),
      kind: "translate",
      raw: "",
      finishReason: null,
      partial: false,
      active: true,
      failed: false,
      sawContent: false,
    };
    this.streamStart(
      request,
      () => this.api.translate(request.id, this.state.text, targetLang),
      this.t("picker.error.translateNoResponse")
    );
  }

  assistSkill(action: "summarize" | "explain"): void {
    const state = this.state;
    const label =
      action === "summarize" ? this.t("picker.label.summarize") : this.t("picker.label.explain");
    const loadingText =
      action === "summarize"
        ? this.t("picker.loading.summarize")
        : this.t("picker.loading.explain");
    this.openPanel("skill." + action, "");
    state.panelSkill = action;
    this.setPanelLanguage("");
    this.setPanelRetry(() => this.assistSkill(action));
    this.setPanelPlainBody({
      kind: "stream",
      source: { text: state.text },
      note: null,
      loadingText,
      plain: false,
      raw: "",
      tail: [],
    });
    const request: StreamRequest = {
      id: this.env.makeRequestId(),
      kind: "assist",
      action,
      label,
      raw: "",
      finishReason: null,
      partial: false,
      active: true,
      failed: false,
      sawContent: false,
    };
    if (!this.api || typeof this.api.assist !== "function") {
      this.activeRequest = request;
      state.translating = true;
      this.failTranslation(
        request,
        this.t("picker.error.assistUnsupported", { label }),
        this.t("picker.hint.updateApp")
      );
      return;
    }
    this.streamStart(
      request,
      () => this.api.assist(request.id, action, this.state.text),
      this.t("picker.error.assistNoResponse", { label })
    );
  }

  startPolish(): void {
    const state = this.state;
    this.openPanel("skill.polish", "");
    state.panelSkill = "polish";
    this.setPanelRetry(() => this.startPolish());
    this.setPanelPlainBody({
      kind: "stream",
      source: { text: state.text },
      note: null,
      loadingText: this.t("picker.loading.polish"),
      plain: false,
      raw: "",
      tail: [],
    });
    const request: StreamRequest = {
      id: this.env.makeRequestId(),
      kind: "polish",
      raw: "",
      finishReason: null,
      partial: false,
      active: true,
      failed: false,
      sawContent: false,
    };
    if (!this.api || typeof this.api.polish !== "function") {
      this.activeRequest = request;
      state.translating = true;
      this.failTranslation(
        request,
        this.t("picker.error.polishUnsupported"),
        this.t("picker.hint.updateApp")
      );
      return;
    }
    this.streamStart(
      request,
      () => this.api.polish(request.id, this.state.text),
      this.t("picker.error.polishNoResponse")
    );
  }

  startCustomSkill(skillId: string): void {
    const state = this.state;
    const id = String(skillId || "");
    const meta = hasOwn(state.customSkills, id) ? state.customSkills[id] : null;
    const label = meta && meta.label ? meta.label : id;
    this.openPanel("", label);
    state.panelSkill = id;
    this.setPanelRetry(() => this.startCustomSkill(id));
    this.setPanelPlainBody({
      kind: "stream",
      source: { text: state.text },
      note: null,
      loadingText: this.t("picker.loading.processing"),
      plain: false,
      raw: "",
      tail: [],
    });
    const request: StreamRequest = {
      id: this.env.makeRequestId(),
      kind: "custom",
      skillId: id,
      label,
      raw: "",
      finishReason: null,
      partial: false,
      active: true,
      failed: false,
      sawContent: false,
    };
    if (!this.api || typeof this.api.customSkill !== "function") {
      this.activeRequest = request;
      state.translating = true;
      this.failTranslation(
        request,
        this.t("picker.error.customUnsupported"),
        this.t("picker.hint.updateApp")
      );
      return;
    }
    this.streamStart(
      request,
      () => this.api.customSkill(request.id, id, this.state.text, this.state.programName),
      this.t("picker.error.customNoResponse")
    );
  }

  /* ---- Screenshot result panels (picker-image) -------------------------- */

  retryImageRequest(targetOverride?: string): void {
    const state = this.state;
    const image = state.image;
    if (!image || !state.panelOpen) return;
    let targetLang = "";
    if (image.action === "translate") {
      const explicit = targetOverride != null;
      const rawOverride = String(targetOverride || "").trim().toLowerCase();
      const autoMode = explicit ? rawOverride === "auto" || rawOverride === "" : state.targetAuto;
      state.targetAuto = autoMode;
      if (autoMode) {
        // A manually chosen source drives the auto target immediately; `auto`
        // delegates to the backend detector for screenshot OCR text.
        const manualSource = String(state.sourceLang || "auto").trim().toLowerCase();
        if (manualSource && manualSource !== "auto") {
          targetLang = manualSource === state.locale ? "en" : state.locale;
        } else {
          targetLang = "auto";
        }
      } else {
        targetLang = imageTargetLanguageCode(
          explicit ? targetOverride : image.targetLang || state.targetLang
        );
        if (!targetLang) targetLang = normalizeTargetLang(state.targetLang);
      }
      state.targetLang = targetLang;
      image.targetLang = targetLang;
    }
    const requestId = this.env.makeCaptureRequestId();
    const request = this.beginImageRequest(image, requestId);
    if (!this.api || typeof this.api.captureRetry !== "function") {
      this.failTranslation(
        request,
        this.t("picker.error.retryImageUnsupported"),
        this.t("picker.hint.updateApp")
      );
      return;
    }
    const response = this.runAfterSuggestions(request, () =>
      this.api.captureRetry(requestId, targetLang)
    );
    void Promise.resolve(response).then(
      (result) => {
        if (!request.active) return;
        const typed = (result || {}) as PickerResult;
        if (!typed || typed.ok === false) {
          this.failTranslation(
            request,
            typed && typed.error ? typed.error : this.t("picker.error.retryFailed"),
            (typed && typed.hint) || ""
          );
        }
      },
      (error) => {
        if (request.active) this.failTranslation(request, String(error));
      }
    );
  }

  /** Builds the shared result panel for one screenshot request. */
  beginImageRequest(image: PickerImage, requestId: string): StreamRequest {
    const state = this.state;
    const action = image.action;
    const label =
      image.label || this.t(IMAGE_ACTION_LABELS[action] || "picker.image.result");
    const titleKey = action === "custom" && image.label ? "" : imageTitleKey(action);
    this.openPanel(titleKey, label);
    // openPanel resets the image context, then the new one is recorded here.
    state.image = image;
    state.panelSkill = action === "custom" ? image.skillId || "" : action;
    state.text = "";
    if (action === "translate") {
      state.autoTargetHidden = true;
      const requested = String(image.targetLang || state.defaultTargetLang || "auto")
        .trim()
        .toLowerCase();
      if (!requested || requested === "auto") {
        state.targetAuto = true;
        state.targetLang = "";
        image.targetLang = "auto";
        this.showPendingImageTarget();
      } else {
        state.targetAuto = false;
        image.targetLang = this.applyImageTargetLanguage(requested);
      }
    } else {
      this.clearPendingImageTarget();
      this.setPanelLanguage("");
    }
    this.setPanelRetry(() => this.retryImageRequest());
    const note =
      image.hint || image.clipboard
        ? { text: image.hint || this.t("picker.image.clipboard"), warn: image.clipboard === false }
        : null;
    const loadingText =
      action === "ocr" ? this.t("picker.loading.ocr") : this.t("picker.loading.processing");
    this.setPanelPlainBody({
      kind: "stream",
      source: null,
      note,
      loadingText,
      plain: action === "ocr",
      raw: "",
      tail: [],
    });
    const request: StreamRequest = {
      id: requestId,
      kind: "image",
      imageAction: action,
      skillId: image.skillId || "",
      label,
      plain: action === "ocr",
      targetLang: image.targetLang,
      raw: "",
      finishReason: null,
      partial: false,
      active: true,
      failed: false,
      sawContent: false,
    };
    this.activeRequest = request;
    state.translating = true;
    void this.refreshFollowupSuggestions(request, false, true);
    this.resizePanelForContent();
    this.emit();
    return request;
  }

  /** picker-image: the screenshot overlay finished and the result streams in. */
  handleImageEvent(payload: PickerImagePayload | null | undefined): void {
    const image = normalizeImageEvent(this.t, payload);
    if (!image) return;
    this.closeMenu();
    this.abortActiveRequest();
    this.stopSpeech();
    // Screenshot panels never render the previous selection.
    this.state.text = "";
    this.state.targetLang = "";
    this.state.sourceLang = "auto";
    this.state.targetAuto = true;
    this.beginImageRequest(image, image.requestId);
  }

  /* ---- Search / copy / speech / settings -------------------------------- */

  searchSkill(): void {
    const state = this.state;
    const text = String(state.text || "").trim();
    if (!text) {
      this.showToast(this.t("picker.toast.noSearchText"));
      return;
    }
    const engines = SEARCH_ENGINE_MAP;
    const engine = hasOwn(engines, state.searchEngine) ? engines[state.searchEngine] : null;
    const prefix = engine && engine.url ? String(engine.url) : "";
    if (!/^https?:\/\//i.test(prefix)) {
      this.showToast(this.t("picker.toast.searchNoEngine"));
      return;
    }
    if (!this.api || typeof this.api.openExternal !== "function") {
      this.showToast(this.t("picker.toast.searchUnsupported"));
      return;
    }
    const url = prefix + encodeURIComponent(text);
    Promise.resolve(this.api.openExternal(url)).then(
      (response) => {
        if (response && response.ok === false) {
          this.showToast(
            this.t("picker.toast.searchFailed", {
              error: friendlyError(this.t, response.error || this.t("common.unknownError")),
            })
          );
          return;
        }
        this.callApi(() => this.api.close());
      },
      (error) => {
        this.showToast(
          this.t("picker.toast.searchFailed", { error: friendlyError(this.t, String(error)) })
        );
      }
    );
  }

  copyToClipboard(text: string, successMessage: string, closeAfter: boolean): void {
    Promise.resolve(this.api.copy(text)).then(
      (result) => {
        if (result && result.ok === false) {
          this.showToast(
            this.t("picker.toast.copyFailed", {
              error: result.error || this.t("picker.error.clipboardPermission"),
            })
          );
          return;
        }
        this.showToast(successMessage);
        if (closeAfter) {
          this.later(() => this.callApi(() => this.api.close()), 250);
        }
      },
      (error) => {
        this.showToast(
          this.t("picker.toast.copyFailed", { error: friendlyError(this.t, String(error)) })
        );
      }
    );
  }

  copyResult(): void {
    const state = this.state;
    const text = state.panelCopyText || state.panelSpeakText || this.panelBodyText() || "";
    this.copyToClipboard(text, this.t("picker.toast.copiedResult"), false);
  }

  /** Sends the captured source and current AI answer to the quick-chat window
   * as a quoted context. The Rust command hides the picker and shows chat. */
  sendToChat(): Promise<boolean> {
    const state = this.state;
    const parts: string[] = [];
    const source =
      state.main.kind === "stream" ? state.main.source?.text ?? state.text : state.text;
    if (source.trim()) parts.push(`用户选中的原文：\n${source.trim()}`);
    if (state.main.kind === "stream" && state.main.raw.trim()) {
      parts.push(`AI 的当前回答：\n${state.main.raw.trim()}`);
    }
    for (const block of state.followups) {
      const question = block.question.trim();
      const answer = block.raw.trim();
      if (question || answer) parts.push(`追问：${question}\n回答：${answer}`);
    }
    const text = parts.join("\n\n").slice(0, 6000).trim();
    if (!text || !this.api || typeof this.api.sendToChat !== "function") {
      return Promise.resolve(false);
    }
    try {
      return Promise.resolve(this.api.sendToChat(text))
        .then((result) => result?.ok !== false)
        .catch(() => false);
    } catch {
      return Promise.resolve(false);
    }
  }

  private panelBodyText(): string {
    const state = this.state;
    const main = state.main;
    if (main.kind === "error") {
      return [main.title, main.message, main.hint].filter(Boolean).join(" ");
    }
    const parts: string[] = [];
    if (main.source) parts.push(this.t("picker.label.source"), main.source.text);
    if (main.note) parts.push(main.note.text);
    if (main.loadingText) parts.push(main.loadingText);
    if (main.raw) parts.push(main.raw);
    for (const note of main.tail) parts.push(note.text);
    for (const block of state.followups) {
      parts.push(this.t("picker.followup.question", { question: block.question }));
      if (block.loading) parts.push(this.t("picker.loading.followup"));
      if (block.raw) parts.push(block.raw);
      if (block.stopped) parts.push(this.t("picker.note.stopped"));
      if (block.errorNote) parts.push(block.errorNote);
      if (block.failed) parts.push(block.failed.message, block.failed.hint);
    }
    if (!parts.length && state.suggestions.length) parts.push(state.suggestions.join(" "));
    return parts.join(" ");
  }

  retryPanel(): void {
    if (typeof this.state.panelRetry === "function") this.state.panelRetry();
  }

  speakResult(): void {
    this.speak(this.state.panelSpeakText);
  }

  openExternal(href: string): void {
    if (!/^https?:\/\//i.test(href)) return;
    if (!this.api || typeof this.api.openExternal !== "function") return;
    void Promise.resolve(this.api.openExternal(href)).catch(() => undefined);
  }

  openSettings(): void {
    if (!this.api || typeof this.api.openSettings !== "function") return;
    this.callApi(() => this.api.openSettings());
  }

  disableInApp(): void {
    const state = this.state;
    if (!state.programName) {
      this.showToast(this.t("picker.toast.noProgram"));
      return;
    }
    Promise.resolve(this.api.disableInApp(state.programName)).then(
      (result) => {
        if (!result || !result.ok) {
          this.showToast(
            this.t("picker.toast.disableFailed", {
              error: (result && result.error) || this.t("common.unknownError"),
            })
          );
          return;
        }
        this.showToast(this.t("picker.toast.disabledInApp", { name: state.programName }));
        this.later(() => this.callApi(() => this.api.close()), 850);
      },
      (error) => {
        this.showToast(this.t("picker.toast.disableFailed", { error: String(error) }));
      }
    );
  }

  disableTool(): void {
    Promise.resolve(this.api.disableTool()).then(
      (result) => {
        if (!result || !result.ok) {
          this.showToast(
            this.t("picker.toast.disableFailed", {
              error: (result && result.error) || this.t("common.unknownError"),
            })
          );
          return;
        }
        this.showToast(this.t("picker.toast.disabled"));
        this.later(() => this.callApi(() => this.api.close()), 900);
      },
      (error) => {
        this.showToast(this.t("picker.toast.disableFailed", { error: String(error) }));
      }
    );
  }

  /* ---- Image capture skills --------------------------------------------- */

  startImageCapture(presetSkillId: string, hidePicker?: boolean): void {
    if (!this.api || typeof this.api.startCapture !== "function") {
      this.showToast(this.t("picker.toast.captureUnsupported"));
      return;
    }
    const stopPickerWorkForCapture = () => {
      this.closeMenu();
      this.abortActiveRequest();
      this.stopSpeech();
      this.scheduleToolbarResize();
      if (hidePicker && this.api && typeof this.api.close === "function") {
        this.callApi(() => this.api.close());
      }
      this.emit();
    };
    let result: unknown;
    try {
      this.invalidateFollowupSuggestions();
      result = this.runAfterSuggestions(null, () =>
        this.api.startCapture(String(presetSkillId || ""))
      );
    } catch (error) {
      this.showToast(
        this.t("picker.toast.captureFailed", { error: friendlyError(this.t, String(error)) })
      );
      return;
    }
    if (!isThenable(result)) {
      stopPickerWorkForCapture();
      return;
    }
    Promise.resolve(result).then(
      (response) => {
        const typed = response as PickerResult | undefined;
        if (typed && typed.ok === false) {
          this.showToast(
            this.t("picker.toast.captureFailed", {
              error: friendlyError(this.t, typed.error || this.t("common.unknownError")),
            })
          );
          return;
        }
        stopPickerWorkForCapture();
      },
      (error) => {
        this.showToast(
          this.t("picker.toast.captureFailed", { error: friendlyError(this.t, String(error)) })
        );
      }
    );
  }

  /* ---- Keyboard / misc UI helpers --------------------------------------- */

  handleEscape(): void {
    const state = this.state;
    if (state.skillSwitchOpen) {
      this.closeSkillSwitch();
    } else if (state.menuOpen || state.panelMenuOpen) {
      this.closeMenu();
    } else if (state.panelOpen) {
      this.closePanel();
    } else {
      this.callApi(() => this.api.close());
    }
  }

  isStreaming(): boolean {
    return !!(this.activeRequest && this.activeRequest.active);
  }

  titleText(): string {
    const state = this.state;
    return state.panelTitleKey ? this.t(state.panelTitleKey) : state.panelTitleFallback;
  }

  panelEmblemIcon(): string {
    const state = this.state;
    const titleKey = state.panelTitleKey;
    const current = this.currentPanelSkill();
    if (current && hasOwn(state.customSkills, current)) {
      return state.customSkills[current].icon;
    }
    if (titleKey === "skill.translate") return builtinSkillMeta(this.t, "translate").icon;
    if (titleKey === "skill.summarize") return builtinSkillMeta(this.t, "summarize").icon;
    if (titleKey === "skill.explain") return builtinSkillMeta(this.t, "explain").icon;
    if (titleKey === "skill.polish") return builtinSkillMeta(this.t, "polish").icon;
    if (state.image) {
      if (state.image.action === "custom") return "sparkles";
      if (state.image.action === "ocr") return "scan-text";
      if (state.image.action === "translate") return builtinSkillMeta(this.t, "translate").icon;
      if (state.image.action === "explain") return builtinSkillMeta(this.t, "explain").icon;
    }
    if (titleKey.indexOf("capture.") === 0) {
      const action = titleKey.slice("capture.".length);
      if (action === "translate") return builtinSkillMeta(this.t, "translate").icon;
      if (action === "explain") return builtinSkillMeta(this.t, "explain").icon;
    }
    if (titleKey.indexOf("skill.") === 0) {
      return builtinSkillMeta(this.t, titleKey.slice("skill.".length)).icon;
    }
    return defaultCustomIcon();
  }
}
