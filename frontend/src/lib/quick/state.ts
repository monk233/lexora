import {
  DEFAULT_QUICK_CONFIG,
  normalizeInput,
  type QuickConfig,
  type QuickHistoryEntry,
} from "./model";

export interface QuickError {
  message: string;
  hint: string;
}

export interface QuickState {
  config: QuickConfig;
  source: string;
  raw: string;
  translating: boolean;
  elapsedMs: number | null;
  error: QuickError | null;
  history: QuickHistoryEntry[];
  historyOpen: boolean;
  historyQuery: string;
  historyClearArmed: boolean;
}

export type QuickAction =
  | { type: "config"; config: QuickConfig }
  | { type: "source"; value: string }
  | { type: "start" }
  | { type: "chunk"; text: string }
  | { type: "done"; elapsedMs: number }
  | { type: "stop" }
  | { type: "fail"; error: QuickError }
  | { type: "adopt-result" }
  | { type: "backfill"; entry: QuickHistoryEntry }
  | { type: "clear" }
  | { type: "history"; entries: QuickHistoryEntry[] }
  | { type: "history-open" }
  | { type: "history-close" }
  | { type: "history-query"; value: string }
  | { type: "history-remove"; id: string }
  | { type: "history-armed"; value: boolean };

export function createQuickState(): QuickState {
  return {
    config: { ...DEFAULT_QUICK_CONFIG },
    source: "",
    raw: "",
    translating: false,
    elapsedMs: null,
    error: null,
    history: [],
    historyOpen: false,
    historyQuery: "",
    historyClearArmed: false,
  };
}

function roundElapsed(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
}

export function quickReducer(state: QuickState, action: QuickAction): QuickState {
  switch (action.type) {
    case "config":
      return { ...state, config: action.config };
    case "source":
      return { ...state, source: action.value };
    case "start":
      return {
        ...state,
        raw: "",
        translating: true,
        elapsedMs: null,
        error: null,
      };
    case "chunk":
      return state.translating ? { ...state, raw: state.raw + action.text } : state;
    case "done":
      if (!state.translating) return state;
      return {
        ...state,
        translating: false,
        elapsedMs: roundElapsed(action.elapsedMs) ?? state.elapsedMs ?? 0,
      };
    case "stop":
      if (!state.translating) return state;
      return { ...state, translating: false, elapsedMs: null };
    case "fail":
      if (!state.translating) return state;
      return {
        ...state,
        translating: false,
        elapsedMs: null,
        error: action.error,
      };
    case "adopt-result": {
      if (!state.raw) return state;
      return {
        ...state,
        source: state.raw,
        raw: "",
        elapsedMs: null,
        error: null,
      };
    }
    case "backfill":
      return {
        ...state,
        source: normalizeInput(action.entry.source),
        raw: String(action.entry.target == null ? "" : action.entry.target),
        translating: false,
        elapsedMs: roundElapsed(action.entry.elapsedMs),
        error: null,
        historyOpen: false,
        historyClearArmed: false,
      };
    case "clear":
      return {
        ...state,
        source: "",
        raw: "",
        translating: false,
        elapsedMs: null,
        error: null,
      };
    case "history":
      return { ...state, history: action.entries };
    case "history-open":
      return { ...state, historyOpen: true, historyQuery: "", historyClearArmed: false };
    case "history-close":
      return { ...state, historyOpen: false, historyClearArmed: false };
    case "history-query":
      return { ...state, historyQuery: action.value };
    case "history-remove":
      return { ...state, history: state.history.filter((item) => item.id !== action.id) };
    case "history-armed":
      return { ...state, historyClearArmed: action.value };
    default:
      return state;
  }
}
