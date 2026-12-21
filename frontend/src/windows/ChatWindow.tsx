import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Copy,
  GitBranch,
  Globe2,
  History,
  ImagePlus,
  LoaderCircle,
  MessageSquarePlus,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Settings2,
  Square,
  Trash2,
  UserRound,
  X,
} from "lucide-react";

import { AiStatus } from "@/components/ui/ai-status";
import { StreamingResponse } from "@/components/ui/streaming-response";
import { ProviderIcon } from "@/components/chat/ProviderIcon";
import { InstructionIcon } from "@/components/chat/InstructionIcon";
import { ChatMap, type ChatMapItem } from "@/components/chat/ChatMap";
import { SpeechIcon } from "@/components/speech/SpeechIcon";
import { useQuickDrag } from "@/hooks/useQuickDrag";
import {
  chatAPI,
  type ChatApi,
  type ChatImage,
  type ChatInstruction,
  type ChatInstructionUse,
  type ChatProviderInfo,
  type ChatProviderOption,
  type ChatToolsInfo,
  type ChatSessionResult,
  type ChatSessionSummary,
  type ChatWireMessage,
} from "@/lib/chat/api";
import { MAX_CHAT_IMAGES, prepareChatImages } from "@/lib/chat/images";
import { I18nProvider, useI18n, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type ChatLiveStatus = "thinking" | "researching" | "analyzing" | "writing";

const LIVE_STATUSES: readonly string[] = [
  "thinking",
  "researching",
  "analyzing",
  "writing",
];

export interface ChatUiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  images?: ChatImage[];
  instruction?: ChatInstructionUse;
  streaming?: boolean;
  stopped?: boolean;
  elapsedMs?: number;
  /** Live phase reported by the backend while the answer is streaming. */
  status?: ChatLiveStatus;
  /** Search query or page URL currently being worked on. */
  statusDetail?: string;
  error?: { message: string; hint?: string };
}

interface ActiveRequest {
  requestId: string;
  assistantId: string;
}

function guessChatLocale(): Locale {
  const raw =
    (typeof navigator !== "undefined" && (navigator.language || "zh")) || "zh";
  return raw.toLowerCase().startsWith("zh") ? "zh" : "en";
}

function normalizeLocale(raw: unknown): Locale {
  return String(raw ?? "").toLowerCase().startsWith("en") ? "en" : "zh";
}

function makeId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`;
}

function wireOf(messages: ChatUiMessage[]): ChatWireMessage[] {
  return messages
    .filter(
      (message) =>
        message.content.trim().length > 0 ||
        (message.images?.length ?? 0) > 0 ||
        message.error !== undefined
    )
    .map((message) => ({
      role: message.role,
      content: message.content,
      ...(message.images && message.images.length > 0
      ? { images: message.images.map((image) => ({ mime: image.mime, data: image.data })) }
      : {}),
      ...(message.instruction
        ? {
            instruction: {
              id: message.instruction.id,
              name: message.instruction.name,
              prompt: message.instruction.prompt,
            },
          }
        : {}),
      ...(message.error
        ? {
            error: {
              message: message.error.message || "",
              ...(message.error.hint ? { hint: message.error.hint } : {}),
            },
          }
        : {}),
    }));
}

function fromWire(messages: ChatWireMessage[] | undefined): ChatUiMessage[] {
  if (!Array.isArray(messages)) return [];
  const out: ChatUiMessage[] = [];
  for (const message of messages) {
    if (!message || (message.role !== "user" && message.role !== "assistant")) continue;
    const content = typeof message.content === "string" ? message.content : "";
    const images = Array.isArray(message.images)
      ? message.images.filter(
          (image) =>
            image &&
            typeof image.mime === "string" &&
            typeof image.data === "string" &&
            image.data.length > 0
        )
      : [];
    const rawInstruction = message.instruction;
    const instruction =
      rawInstruction &&
      typeof rawInstruction.id === "string" &&
      typeof rawInstruction.prompt === "string" &&
      rawInstruction.prompt.trim()
        ? {
            id: rawInstruction.id,
            name: rawInstruction.name || rawInstruction.id,
            prompt: rawInstruction.prompt,
          }
        : undefined;
    const rawError = message.error;
    const error =
      rawError && typeof rawError === "object" && typeof rawError.message === "string"
        ? {
            message: rawError.message,
            ...(typeof rawError.hint === "string" && rawError.hint
              ? { hint: rawError.hint }
              : {}),
          }
        : undefined;
    if (!content.trim() && images.length === 0 && !error) continue;
    out.push({
      id: makeId(message.role),
      role: message.role,
      content,
      ...(images.length > 0 ? { images } : {}),
      ...(instruction ? { instruction } : {}),
      ...(error ? { error } : {}),
    });
  }
  return out;
}

function formatSessionTime(timestamp: number, locale: Locale): string {
  if (!timestamp) return "";
  try {
    return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(timestamp));
  } catch {
    return "";
  }
}

function imageUrl(image: ChatImage): string {
  return `data:${image.mime};base64,${image.data}`;
}

function providerName(option: ChatProviderOption, t: (key: string) => string): string {
  if (option.kind === "local" || option.id === "local") return t("chat.provider.local");
  switch (option.id) {
    case "deepseek":
      return "DeepSeek";
    case "openai":
      return t("chat.provider.openai");
    case "moonshot":
      return "Moonshot Kimi";
    case "zhipu":
      return t("chat.provider.zhipu");
    case "opencode-go":
      return "OpenCode Go";
    case "ollama":
      return "Ollama";
    case "lmstudio":
      return "LM Studio";
    case "custom":
      return t("chat.provider.custom");
    default:
      return option.preset || option.id;
  }
}

function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <span className="cx-brand-mark" aria-hidden="true" style={{ width: size, height: size }}>
      <svg viewBox="0 0 32 32" role="presentation">
        <rect width="32" height="32" rx="9" fill="#d81e1e" />
        <path
          d="M9.5 13.5v-4h4M18.5 9.5h4v4M22.5 18.5v4h-4M13.5 22.5h-4v-4"
          fill="none"
          stroke="#fffaf5"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M16 12.4 19.6 16 16 19.6 12.4 16Z"
          fill="none"
          stroke="#fffaf5"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export function ChatWindow({
  api = chatAPI,
  initialLocale,
}: {
  api?: ChatApi;
  initialLocale?: Locale;
}) {
  const [locale, setLocale] = useState<Locale>(() => initialLocale ?? guessChatLocale());
  return (
    <I18nProvider locale={locale}>
      <ChatBody api={api} onLocale={setLocale} />
    </I18nProvider>
  );
}

function ChatBody({
  api,
  onLocale,
}: {
  api: ChatApi;
  onLocale: (locale: Locale) => void;
}) {
  const { t, locale } = useI18n();
  const [provider, setProvider] = useState<ChatProviderInfo | null>(null);
  const [providerOptions, setProviderOptions] = useState<ChatProviderOption[]>([]);
  const [instructions, setInstructions] = useState<ChatInstruction[]>([]);
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [switchingProvider, setSwitchingProvider] = useState(false);
  const providerWrapRef = useRef<HTMLDivElement | null>(null);
  const [messages, setMessages] = useState<ChatUiMessage[]>([]);
  const messagesRef = useRef<ChatUiMessage[]>([]);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const activeRef = useRef<ActiveRequest | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [pinned, setPinned] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const speechAudioRef = useRef<HTMLAudioElement | null>(null);
  const speechUrlRef = useRef<string | null>(null);
  const speechSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  const drag = useQuickDrag(api);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const activeSessionRef = useRef<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const [input, setInput] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [images, setImages] = useState<ChatImage[]>([]);
  const imagesRef = useRef<ChatImage[]>([]);
  imagesRef.current = images;
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [selectedInstruction, setSelectedInstruction] = useState<ChatInstructionUse | null>(null);
  const [caretPos, setCaretPos] = useState(0);
  const pendingCaretRef = useRef<number | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [webSearchActive, setWebSearchActive] = useState(false);
  const [toolsInfo, setToolsInfo] = useState<ChatToolsInfo | null>(null);

  const focusComposer = () => {
    const input = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-input"]'
    );
    input?.focus();
  };

  const resizeTextarea = useCallback(() => {
    const node = inputRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 112)}px`;
  }, []);

  useEffect(() => {
    resizeTextarea();
  }, [input, resizeTextarea]);

  useEffect(() => {
    if (pendingCaretRef.current === null) return;
    const position = pendingCaretRef.current;
    pendingCaretRef.current = null;
    const node = inputRef.current;
    if (!node) return;
    node.focus();
    node.setSelectionRange(position, position);
    setCaretPos(position);
    resizeTextarea();
  }, [input, resizeTextarea]);

  const setMessagesBoth = useCallback((updater: (previous: ChatUiMessage[]) => ChatUiMessage[]) => {
    const next = updater(messagesRef.current);
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const applySessionMeta = useCallback((result: ChatSessionResult) => {
    if (Array.isArray(result.sessions)) setSessions(result.sessions);
    if (typeof result.activeId === "string" && result.activeId) {
      activeSessionRef.current = result.activeId;
      setActiveSessionId(result.activeId);
    }
  }, []);

  const persistNow = useCallback(
    (list: ChatUiMessage[], sessionId?: string | null) => {
      const target = sessionId ?? activeSessionRef.current;
      void api
        .saveSession(target, wireOf(list))
        .then((result) => {
          if (result && result.ok) applySessionMeta(result);
        })
        .catch((error) => {
          console.warn("[chat] save session failed:", error);
        });
    },
    [api, applySessionMeta]
  );

  const setActive = useCallback((value: ActiveRequest | null) => {
    activeRef.current = value;
    setActiveRequestId(value?.requestId ?? null);
  }, []);

  const refresh = useCallback(
    async (reloadMessages = true) => {
      try {
        const result = await api.ready();
        if (!result || result.ok === false) {
          setLoadError(true);
          return;
        }
        setLoadError(false);
        if (result.settings) {
          if (typeof result.settings.pinned === "boolean") setPinned(result.settings.pinned);
        }
        if (result.provider) setProvider(result.provider);
        if (Array.isArray(result.providers)) setProviderOptions(result.providers);
        if (Array.isArray(result.instructions)) setInstructions(result.instructions);
        if (result.tools) setToolsInfo(result.tools);
        if (result.locale) onLocale(normalizeLocale(result.locale));
        applySessionMeta(result);
        if (reloadMessages && !activeRef.current && Array.isArray(result.messages)) {
          const parsed = fromWire(result.messages);
          messagesRef.current = parsed;
          setMessages(parsed);
        }
      } catch (error) {
        console.warn("[chat] ready failed:", error);
        setLoadError(true);
      }
    },
    [api, applySessionMeta, onLocale]
  );

  useEffect(() => {
    void refresh();
    const offShow = api.onShow(() => {
      const hadActive = activeRef.current !== null;
      if (activeRef.current) {
        const active = activeRef.current;
        setMessagesBoth((previous) =>
          previous.map((message) =>
            message.id === active.assistantId
              ? { ...message, streaming: false, stopped: true }
              : message
          )
        );
        setActive(null);
        persistNow(messagesRef.current);
      }
      void refresh(!hadActive);
      window.setTimeout(focusComposer, 40);
    });
    const offLocale = api.onLocale((raw) => {
      onLocale(normalizeLocale(raw));
    });
    return () => {
      offShow();
      offLocale();
    };
  }, [api, onLocale, persistNow, refresh, setActive, setMessagesBoth]);

  useEffect(() => {
    if (pinned) return;
    const onBlur = () => {
      void api.hide();
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [api, pinned]);

  useEffect(() => {
    if (!providerMenuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!providerWrapRef.current?.contains(event.target as Node)) {
        setProviderMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [providerMenuOpen]);

  useEffect(() => {
    return api.onStreamEvent((payload) => {
      const active = activeRef.current;
      if (!active || !payload || payload.requestId !== active.requestId) return;
      if (payload.type === "status") {
        const nextState: ChatLiveStatus = LIVE_STATUSES.includes(payload.state ?? "")
          ? (payload.state as ChatLiveStatus)
          : "thinking";
        const detail =
          typeof payload.detail === "string" && payload.detail.trim()
            ? payload.detail.trim().slice(0, 120)
            : undefined;
        setMessagesBoth((previous) =>
          previous.map((message) =>
            message.id === active.assistantId && message.streaming
              ? { ...message, status: nextState, statusDetail: detail }
              : message
          )
        );
        return;
      }
      if (payload.type === "chunk") {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (!text) return;
        setMessagesBoth((previous) =>
          previous.map((message) =>
            message.id === active.assistantId
              ? {
                  ...message,
                  content: message.content + text,
                  streaming: true,
                  status: "writing",
                  statusDetail: undefined,
                }
              : message
          )
        );
        return;
      }
      if (payload.type === "done") {
        setMessagesBoth((previous) =>
          previous.map((message) =>
            message.id === active.assistantId
              ? {
                  ...message,
                  streaming: false,
                  elapsedMs:
                    typeof payload.elapsedMs === "number" ? payload.elapsedMs : undefined,
                }
              : message
          )
        );
        setActive(null);
        persistNow(messagesRef.current);
        return;
      }
      if (payload.type === "error") {
        setMessagesBoth((previous) =>
          previous.map((message) =>
            message.id === active.assistantId
              ? {
                  ...message,
                  streaming: false,
                  error: {
                    message: typeof payload.message === "string" ? payload.message : "",
                    hint: typeof payload.hint === "string" ? payload.hint : "",
                  },
                }
              : message
          )
        );
        setActive(null);
        persistNow(messagesRef.current);
      }
    });
  }, [api, persistNow, setActive, setMessagesBoth]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      if (providerMenuOpen) {
        event.preventDefault();
        setProviderMenuOpen(false);
        return;
      }
      if (historyOpen) {
        event.preventDefault();
        setHistoryOpen(false);
        return;
      }
      event.preventDefault();
      void api.hide();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      try {
        window.speechSynthesis?.cancel();
      } catch {
        /* ignore */
      }
      if (speechAudioRef.current) {
        speechAudioRef.current.pause();
        speechAudioRef.current.src = "";
        speechAudioRef.current = null;
      }
      if (speechUrlRef.current) {
        URL.revokeObjectURL(speechUrlRef.current);
        speechUrlRef.current = null;
      }
    };
  }, [api, historyOpen, providerMenuOpen]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    if (stickRef.current) {
      node.scrollTop = node.scrollHeight;
      setAtBottom(true);
    }
  }, [messages, activeRequestId]);

  const onScroll = () => {
    const node = scrollRef.current;
    if (!node) return;
    const bottom = node.scrollHeight - node.scrollTop - node.clientHeight < 56;
    stickRef.current = bottom;
    setAtBottom(bottom);
  };

  const finishError = useCallback(
    (active: ActiveRequest, message: string, hint?: string) => {
      if (activeRef.current?.requestId !== active.requestId) return;
      setMessagesBoth((previous) =>
        previous.map((item) =>
          item.id === active.assistantId
            ? { ...item, streaming: false, error: { message, hint } }
            : item
        )
      );
      setActive(null);
      persistNow(messagesRef.current);
    },
    [persistNow, setActive, setMessagesBoth]
  );

  const buildWire = useCallback(
    (history: ChatUiMessage[]): ChatWireMessage[] => {
      const wire = wireOf(history);
      if (!webSearchActive) return wire;
      for (let index = wire.length - 1; index >= 0; index -= 1) {
        if (wire[index].role === "user") {
          wire[index] = { ...wire[index], webAccess: true };
          break;
        }
      }
      return wire;
    },
    [webSearchActive]
  );

  const sendCurrent = useCallback(async () => {
    if (activeRef.current || imageBusy) return;
    const text = input.trim();
    const attached = imagesRef.current;
    if (!text && attached.length === 0) return;
    stickRef.current = true;
    const instruction = selectedInstruction;
    const userMessage: ChatUiMessage = {
      id: makeId("user"),
      role: "user",
      content: text,
      ...(attached.length > 0 ? { images: attached } : {}),
      ...(instruction ? { instruction: { ...instruction } } : {}),
    };
    const assistantId = makeId("assistant");
    const history: ChatUiMessage[] = [...messagesRef.current, userMessage];
    setActionError(null);
    const wire = buildWire(history);
    setMessagesBoth(() => [
      ...history,
      { id: assistantId, role: "assistant", content: "", streaming: true, status: "thinking" },
    ]);
    const active: ActiveRequest = { requestId: makeId("chat"), assistantId };
    setActive(active);
    setInput("");
    setCaretPos(0);
    setImages([]);
    setImageError(null);
    setSelectedInstruction(null);
    persistNow(history);
    try {
      const result = await api.send(active.requestId, wire);
      if (!result || result.ok === false) {
        finishError(active, result?.error || "", result?.hint);
      }
    } catch (error) {
      finishError(active, String(error));
    }
  }, [
    api,
    finishError,
    imageBusy,
    input,
    buildWire,
    persistNow,
    selectedInstruction,
    setActive,
    setMessagesBoth,
  ]);

  const regenerateMessage = useCallback(
    async (messageIndex: number) => {
      if (activeRef.current || imageBusy) return;
      const current = messagesRef.current;
      const target = current[messageIndex];
      if (!target || target.role !== "assistant") return;
      const history = current.slice(0, messageIndex);
      if (history.length === 0 || history[history.length - 1].role !== "user") return;
      setActionError(null);
      stickRef.current = true;
      setAtBottom(true);
      const assistantId = makeId("assistant");
      const wire = buildWire(history);
      setMessagesBoth(() => [
        ...history,
        { id: assistantId, role: "assistant", content: "", streaming: true, status: "thinking" },
      ]);
      const active: ActiveRequest = { requestId: makeId("chat"), assistantId };
      setActive(active);
      persistNow(history);
      try {
        const result = await api.send(active.requestId, wire);
        if (!result || result.ok === false) {
          finishError(active, result?.error || "", result?.hint);
        }
      } catch (error) {
        finishError(active, String(error));
      }
    },
    [api, buildWire, finishError, imageBusy, persistNow, setActive, setMessagesBoth]
  );

  const branchFromMessage = useCallback(
    async (messageIndex: number) => {
      if (activeRef.current) return;
      setActionError(null);
      try {
        const result = await api.branchSession(messageIndex);
        if (result && result.ok) {
          applySessionMeta(result);
          const parsed = fromWire(result.messages);
          messagesRef.current = parsed;
          setMessages(parsed);
          stickRef.current = true;
          setAtBottom(true);
          setSelectedInstruction(null);
          setHistoryOpen(false);
          window.setTimeout(focusComposer, 30);
        } else {
          setActionError(result?.error || t("chat.branchError"));
        }
      } catch (error) {
        setActionError(String(error));
      }
    },
    [api, applySessionMeta, setMessages, t]
  );

  const stop = useCallback(async () => {
    const active = activeRef.current;
    if (!active) return;
    try {
      await api.abort(active.requestId);
    } catch (error) {
      console.warn("[chat] abort failed:", error);
    }
    if (activeRef.current?.requestId !== active.requestId) return;
    setMessagesBoth((previous) =>
      previous.map((message) =>
        message.id === active.assistantId
          ? { ...message, streaming: false, stopped: true }
          : message
      )
    );
    setActive(null);
    persistNow(messagesRef.current);
  }, [api, persistNow, setActive, setMessagesBoth]);

  const newChat = useCallback(async () => {
    if (activeRef.current) {
      const active = activeRef.current;
      void api.abort(active.requestId).catch(() => undefined);
      setActive(null);
    }
    setHistoryError(null);
    try {
      const result = await api.newSession();
      if (result && result.ok) {
        applySessionMeta(result);
        const parsed = fromWire(result.messages);
        messagesRef.current = parsed;
        setMessages(parsed);
      } else {
        setMessagesBoth(() => []);
      }
    } catch (error) {
      console.warn("[chat] new session failed:", error);
      setMessagesBoth(() => []);
    }
    stickRef.current = true;
    setSelectedInstruction(null);
    setHistoryOpen(false);
    window.setTimeout(focusComposer, 30);
  }, [api, applySessionMeta, setActive, setMessagesBoth]);

  const selectSession = useCallback(
    async (id: string) => {
      if (id === activeSessionRef.current) {
        setHistoryOpen(false);
        return;
      }
      if (activeRef.current) {
        const active = activeRef.current;
        void api.abort(active.requestId).catch(() => undefined);
        setActive(null);
      }
      setHistoryError(null);
      try {
        const result = await api.selectSession(id);
        if (result && result.ok) {
          applySessionMeta(result);
          const parsed = fromWire(result.messages);
          messagesRef.current = parsed;
          setMessages(parsed);
          stickRef.current = true;
          setSelectedInstruction(null);
          setHistoryOpen(false);
          window.setTimeout(focusComposer, 30);
        } else {
          setHistoryError(result?.error || t("chat.sessionError"));
        }
      } catch (error) {
        setHistoryError(String(error));
      }
    },
    [api, applySessionMeta, setActive, t]
  );

  const deleteSession = useCallback(
    async (id: string) => {
      const deletingActive = id === activeSessionRef.current;
      if (deletingActive && activeRef.current) {
        const active = activeRef.current;
        void api.abort(active.requestId).catch(() => undefined);
        setActive(null);
      }
      setHistoryError(null);
      try {
        const result = await api.deleteSession(id);
        if (result && result.ok) {
          if (Array.isArray(result.sessions)) setSessions(result.sessions);
          if (deletingActive) {
            applySessionMeta(result);
            const parsed = fromWire(result.messages);
            messagesRef.current = parsed;
            setMessages(parsed);
            stickRef.current = true;
            setSelectedInstruction(null);
          }
        } else {
          setHistoryError(result?.error || t("chat.sessionError"));
        }
      } catch (error) {
        setHistoryError(String(error));
      }
    },
    [api, applySessionMeta, setActive, t]
  );

  useEffect(() => {
    if (!historyOpen) {
      setRenamingId(null);
      setRenameDraft("");
      setRenameBusy(false);
    }
  }, [historyOpen]);

  useEffect(() => {
    if (!renamingId) return;
    const node = renameInputRef.current;
    if (!node) return;
    node.focus();
    node.select();
  }, [renamingId]);

  const beginRename = (session: ChatSessionSummary) => {
    setHistoryError(null);
    setRenameBusy(false);
    setRenameDraft(session.title || t("chat.untitled"));
    setRenamingId(session.id);
  };

  const cancelRename = () => {
    if (renameBusy) return;
    setRenamingId(null);
    setRenameDraft("");
  };

  const commitRename = async (id: string) => {
    if (renameBusy) return;
    const next = renameDraft.trim().replace(/\s+/g, " ");
    const current = sessions.find((session) => session.id === id);
    if (!next) {
      setHistoryError(t("chat.renameEmpty"));
      renameInputRef.current?.focus();
      return;
    }
    if (current && next === current.title) {
      setRenamingId(null);
      setRenameDraft("");
      return;
    }
    setRenameBusy(true);
    setHistoryError(null);
    try {
      const result = await api.renameSession(id, next);
      if (result && result.ok) {
        if (Array.isArray(result.sessions)) setSessions(result.sessions);
        setRenamingId(null);
        setRenameDraft("");
      } else {
        setHistoryError(result?.error || t("chat.sessionError"));
      }
    } catch (error) {
      setHistoryError(String(error));
    } finally {
      setRenameBusy(false);
    }
  };

  const switchProvider = async () => {
    setProviderMenuOpen(false);
    try {
      await api.hide();
      await api.openSettings();
    } catch (error) {
      console.warn("[chat] open settings failed:", error);
    }
  };

  const selectProvider = async (id: string) => {
    if (switchingProvider || activeRef.current) return;
    setProviderMenuOpen(false);
    setProviderError(null);
    setSwitchingProvider(true);
    try {
      const result = await api.selectProvider(id);
      if (result && result.ok) {
        await refresh(false);
      } else {
        setProviderError(result?.error || t("chat.providerSwitchError"));
      }
    } catch (error) {
      setProviderError(String(error));
    } finally {
      setSwitchingProvider(false);
    }
  };

  const togglePin = async () => {
    const next = !pinned;
    try {
      const result = await api.setPinned(next);
      if (result && result.ok) {
        setPinned(next);
      }
    } catch (error) {
      console.warn("[chat] pin toggle failed:", error);
    }
  };

  const addImageFiles = useCallback(
    async (files: File[]) => {
      if (activeRef.current) return;
      setImageError(null);
      const imageFiles = files.filter((file) => file.type.startsWith("image/"));
      if (imageFiles.length === 0) return;
      const room = MAX_CHAT_IMAGES - imagesRef.current.length;
      if (room <= 0) {
        setImageError(t("chat.imageLimit"));
        return;
      }
      setImageBusy(true);
      try {
        const prepared = await prepareChatImages(imageFiles.slice(0, room));
        if (prepared.length === 0) {
          setImageError(t("chat.imageUnsupported"));
        } else {
          setImages((previous) => [...previous, ...prepared].slice(0, MAX_CHAT_IMAGES));
        }
      } finally {
        setImageBusy(false);
        window.setTimeout(focusComposer, 30);
      }
    },
    [t]
  );

  const removeImage = (index: number) => {
    setImages((previous) => previous.filter((_, position) => position !== index));
  };

  const onFileChange = (files: FileList | null) => {
    const list = files ? Array.from(files) : [];
    if (fileInputRef.current) fileInputRef.current.value = "";
    void addImageFiles(list);
  };

  const onPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const files: File[] = [];
    for (const item of Array.from(event.clipboardData?.items ?? [])) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length > 0) {
      event.preventDefault();
      void addImageFiles(files);
    }
  };

  const onDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    const files = Array.from(event.dataTransfer?.files ?? []).filter((file) =>
      file.type.startsWith("image/")
    );
    if (files.length > 0) void addImageFiles(files);
  };

  const onDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    setDragActive(true);
  };

  const copyMessage = async (message: ChatUiMessage) => {
    try {
      const result = await api.copy(message.content);
      if (!result?.ok) {
        console.warn("[chat] copy failed:", result?.error || "");
        return;
      }
      setCopiedId(message.id);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1400);
    } catch (error) {
      console.warn("[chat] copy failed:", error);
    }
  };

  const toggleSpeak = (message: ChatUiMessage) => {
    const synth = window.speechSynthesis;
    const stopAudio = () => {
      const audio = speechAudioRef.current;
      if (audio) {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.src = "";
        speechAudioRef.current = null;
      }
      if (speechUrlRef.current) {
        URL.revokeObjectURL(speechUrlRef.current);
        speechUrlRef.current = null;
      }
    };
    const seq = ++speechSeqRef.current;
    if (speakingId === message.id) {
      synth?.cancel();
      stopAudio();
      setSpeakingId(null);
      return;
    }
    synth?.cancel();
    stopAudio();
    const plain = message.content.replace(/[#*`_>\[\]\(\)]/g, " ");
    const speakSystem = () => {
      if (speechSeqRef.current !== seq) return;
      if (!synth || typeof window.SpeechSynthesisUtterance !== "function") {
        setSpeakingId((current) => (current === message.id ? null : current));
        return;
      }
      const utterance = new SpeechSynthesisUtterance(plain);
      utterance.lang = locale === "zh" ? "zh-CN" : "en-US";
      utteranceRef.current = utterance;
      utterance.onend = () => {
        if (speechSeqRef.current === seq) {
          setSpeakingId((current) => (current === message.id ? null : current));
        }
      };
      utterance.onerror = () => {
        if (speechSeqRef.current === seq) {
          setSpeakingId((current) => (current === message.id ? null : current));
        }
      };
      setSpeakingId(message.id);
      synth.speak(utterance);
    };
    const tts = toolsInfo?.tts;
    const canUseTts =
      typeof window.__TAURI__?.core?.invoke === "function" &&
      tts?.enabled === true &&
      tts?.ready === true;
    if (canUseTts) {
      setSpeakingId(message.id);
      void api
        .tts(plain, tts?.voiceId)
        .then((result) => {
          if (speechSeqRef.current !== seq) return;
          if (!result?.ok || !result.audioBase64) {
            if (result?.error) {
              setActionError(`${result.error} 已回退到系统朗读。`);
            }
            speakSystem();
            return;
          }
          let audio: HTMLAudioElement | null = null;
          let audioUrl = "";
          const finish = () => {
            if (audio && speechAudioRef.current === audio) {
              speechAudioRef.current = null;
              if (audioUrl && speechUrlRef.current === audioUrl) {
                URL.revokeObjectURL(audioUrl);
                speechUrlRef.current = null;
              }
            }
            if (speechSeqRef.current === seq) {
              setSpeakingId((current) => (current === message.id ? null : current));
            }
          };
          const fail = () => {
            if (!audio || speechAudioRef.current === audio) {
              stopAudio();
              speakSystem();
            }
          };
          try {
            const binary = window.atob(result.audioBase64);
            const bytes = new Uint8Array(binary.length);
            for (let index = 0; index < binary.length; index += 1) {
              bytes[index] = binary.charCodeAt(index);
            }
            const url = URL.createObjectURL(
              new Blob([bytes], { type: result.mime || "audio/wav" })
            );
            audioUrl = url;
            speechUrlRef.current = url;
            audio = new Audio(url);
            audio.preload = "auto";
            speechAudioRef.current = audio;
            audio.onended = finish;
            audio.onerror = fail;
            audio.load();
            void audio.play().catch(fail);
          } catch {
            stopAudio();
            speakSystem();
          }
        })
        .catch(() => {
          if (speechSeqRef.current === seq) speakSystem();
        });
      return;
    }
    speakSystem();
  };

  const resolvedInstructions = useMemo(
    () =>
      instructions
        .filter((instruction) => instruction.enabled !== false)
        .map((instruction) => {
          const builtinName = instruction.builtin
            ? t(`chat.instruction.${instruction.id}.name`)
            : "";
          const name = instruction.builtin
            ? builtinName && !builtinName.startsWith("chat.instruction.")
              ? builtinName
              : instruction.name.trim() || instruction.id
            : instruction.name.trim() || t("chat.instruction.unnamed");
          const builtinPrompt = instruction.builtin
            ? t(`chat.instruction.${instruction.id}.prompt`)
            : "";
          const prompt =
            instruction.prompt.trim() ||
            (builtinPrompt.startsWith("chat.instruction.") ? "" : builtinPrompt);
          return { id: instruction.id, name, prompt };
        })
        .filter((instruction) => instruction.prompt.trim().length > 0),
    [instructions, t]
  );

  const streaming = activeRequestId !== null;
  const effectiveCaret = Math.max(0, Math.min(caretPos, input.length));
  const beforeCaret = input.slice(0, effectiveCaret);
  const slashMatch = streaming
    ? null
    : /(?:^|[^/])(\/[^\s/]*)$/.exec(beforeCaret);
  const slashToken = slashMatch ? slashMatch[1] : "";
  const slashStart = slashMatch ? beforeCaret.length - slashToken.length : -1;
  const slashQuery = slashToken.replace(/^\//, "").toLowerCase();
  const slashOpen = !!slashMatch && !slashDismissed;
  const slashOptions = slashOpen
    ? resolvedInstructions.filter(
        (instruction) =>
          !slashQuery ||
          instruction.name.toLowerCase().includes(slashQuery) ||
          instruction.id.toLowerCase().includes(slashQuery)
      )
    : [];
  const activeSlashIndex = slashOptions.length
    ? Math.min(slashIndex, slashOptions.length - 1)
    : -1;

  // Choosing a command records it as an icon in the composer and removes the
  // `/query` token from wherever the caret was; the prompt is only applied to
  // the model request when the message is sent.
  const selectInstruction = (instruction: { id: string; name: string; prompt: string }) => {
    const caret = effectiveCaret;
    const start = slashStart >= 0 ? slashStart : caret;
    const before = input.slice(0, start);
    const after = input.slice(caret);
    const collapseSpaces = /\s$/.test(before) && /^\s/.test(after);
    const nextBefore = collapseSpaces ? before.replace(/\s+$/, " ") : before;
    const nextAfter = collapseSpaces ? after.replace(/^\s+/, "") : after;
    const nextInput = `${nextBefore}${nextAfter}`;
    setInput(nextInput);
    setSelectedInstruction({ ...instruction });
    setSlashDismissed(true);
    setSlashIndex(0);
    setCaretPos(nextBefore.length);
    pendingCaretRef.current = nextBefore.length;
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (
      selectedInstruction &&
      event.key === "Backspace" &&
      !event.nativeEvent.isComposing &&
      event.currentTarget.selectionStart === 0 &&
      event.currentTarget.selectionEnd === 0
    ) {
      event.preventDefault();
      setSelectedInstruction(null);
      return;
    }
    if (slashOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (slashOptions.length > 0) {
          setSlashIndex((activeSlashIndex + 1) % slashOptions.length);
        }
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (slashOptions.length > 0) {
          setSlashIndex(
            (activeSlashIndex - 1 + slashOptions.length) % slashOptions.length
          );
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setSlashDismissed(true);
        return;
      }
      if (
        (event.key === "Enter" || event.key === "Tab") &&
        !event.nativeEvent.isComposing &&
        event.keyCode !== 229
      ) {
        event.preventDefault();
        if (activeSlashIndex >= 0) {
          selectInstruction(slashOptions[activeSlashIndex]);
        }
        return;
      }
    }
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing &&
      event.keyCode !== 229
    ) {
      event.preventDefault();
      void sendCurrent();
    }
  };

  const scrollToLatest = () => {
    const node = scrollRef.current;
    if (!node) return;
    stickRef.current = true;
    setAtBottom(true);
    try {
      node.scrollTo({ top: node.scrollHeight, behavior: "smooth" });
    } catch {
      node.scrollTop = node.scrollHeight;
    }
  };

  const jumpToMessage = (index: number) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const row = scroller.querySelector<HTMLElement>(`[data-chat-row-index="${index}"]`);
    if (!row) return;
    stickRef.current = false;
    setAtBottom(false);
    const scrollerTop = scroller.getBoundingClientRect().top;
    const target = Math.max(
      0,
      scroller.scrollTop + row.getBoundingClientRect().top - scrollerTop - 16
    );
    try {
      scroller.scrollTo({ top: target, behavior: "smooth" });
    } catch {
      scroller.scrollTop = target;
    }
  };

  const providerLabel = provider?.label || t("chat.providerLoading");
  const providerHint = provider?.hint || "";
  const canSend = !imageBusy && (input.trim().length > 0 || images.length > 0);
  const localOptions = providerOptions.filter((option) => option.kind === "local");
  const onlineOptions = providerOptions.filter((option) => option.kind === "online");
  const mapItems = useMemo<ChatMapItem[]>(
    () =>
      messages.map((message) => {
        const plain = message.content.trim().replace(/\s+/g, " ");
        const preview =
          plain ||
          (message.images?.length
            ? t("chat.imageShort")
            : message.error
              ? t("chat.status.failed")
              : t("chat.untitled"));
        return {
          id: message.id,
          role: message.role,
          preview: preview.slice(0, 72),
        };
      }),
    [messages, t]
  );

  const renderProviderOption = (option: ChatProviderOption) => (
    <button
      key={option.id}
      type="button"
      role="menuitemradio"
      aria-checked={option.current}
      className={cn(
        "cx-provider-option",
        option.current && "is-current",
        !option.configured && "is-unconfigured"
      )}
      data-testid={`chat-provider-option-${option.id}`}
      disabled={streaming || switchingProvider}
      onClick={() => void selectProvider(option.id)}
    >
      <span className="cx-provider-option-icon" data-tone={option.configured ? "ok" : "idle"} aria-hidden="true">
        <ProviderIcon id={option.kind === "local" ? "local" : option.id} size={15} />
      </span>
      <span className="cx-provider-option-copy">
        <span className="cx-provider-option-name">{providerName(option, t)}</span>
        <span className="cx-provider-option-detail">
          {option.configured
            ? option.detail
            : option.detail
              ? `${option.detail} · ${t("chat.provider.notConfigured")}`
              : t("chat.provider.notConfigured")}
        </span>
      </span>
      {option.current ? <Check size={14} aria-hidden="true" /> : null}
    </button>
  );

  return (
    <div className="cx-window" data-testid="chat-window">
      <div className="cx-shell">
        <header
          className={cn("cx-header", drag.dragging && "is-dragging")}
          data-testid="chat-header"
          onMouseDown={drag.onMouseDown}
        >
          <div className="cx-title-group">
            <BrandMark size={28} />
            <div className="cx-title-copy">
              <h1 className="cx-title">{t("chat.title")}</h1>
              <div className="cx-provider-wrap" ref={providerWrapRef}>
                <button
                  type="button"
                  className="cx-provider"
                  data-testid="chat-provider"
                  data-tone={provider?.ready ? "ok" : "warn"}
                  aria-label={t("chat.providerSwitch", { label: providerLabel })}
                  aria-description={providerHint}
                  aria-haspopup="menu"
                  aria-expanded={providerMenuOpen}
                  onClick={() => {
                    setProviderError(null);
                    setProviderMenuOpen((open) => !open);
                  }}
                >
                  <span className="cx-provider-dot" aria-hidden="true" />
                  <span className="cx-provider-label">{providerLabel}</span>
                  <ChevronDown size={12} aria-hidden="true" />
                </button>
                {providerMenuOpen ? (
                  <div
                    className="cx-provider-menu"
                    role="menu"
                    data-testid="chat-provider-menu"
                    onMouseDown={(event) => event.stopPropagation()}
                  >
                    <div className="cx-provider-group-label">
                      {t("chat.provider.groupLocal")}
                    </div>
                    {localOptions.map(renderProviderOption)}
                    <div className="cx-provider-separator" aria-hidden="true" />
                    <div className="cx-provider-group-label">
                      {t("chat.provider.groupOnline")}
                    </div>
                    {onlineOptions.map(renderProviderOption)}
                    <div className="cx-provider-menu-foot">
                      <button
                        type="button"
                        className="cx-provider-manage"
                        data-testid="chat-provider-settings"
                        onClick={() => void switchProvider()}
                      >
                        <Settings2 size={14} aria-hidden="true" />
                        <span>{t("chat.providerManage")}</span>
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
          <div className="cx-header-actions">
            <button
              type="button"
              className={cn("cx-icon-btn", pinned && "is-active")}
              data-testid="chat-pin"
              aria-label={pinned ? t("chat.unpin") : t("chat.pin")}
              aria-pressed={pinned}
              onClick={() => void togglePin()}
            >
              <Pin size={15} aria-hidden="true" fill={pinned ? "currentColor" : "none"} />
            </button>
            <button
              type="button"
              className={cn("cx-icon-btn", historyOpen && "is-active")}
              data-testid="chat-history-open"
              aria-label={t("chat.historyTitle")}
              aria-expanded={historyOpen}
              onClick={() => {
                setHistoryError(null);
                setHistoryOpen((open) => !open);
              }}
            >
              <History size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="cx-icon-btn"
              data-testid="chat-new"
              aria-label={t("chat.newChat")}
              onClick={() => void newChat()}
            >
              <MessageSquarePlus size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="cx-icon-btn"
              data-testid="chat-close"
              aria-label={t("chat.close")}
              onClick={() => void api.hide()}
            >
              <X size={17} aria-hidden="true" />
            </button>
          </div>
        </header>

        {providerError ? (
          <div className="cx-notice cx-inline-notice" role="alert" data-testid="chat-provider-error">
            {providerError}
          </div>
        ) : null}
        {actionError ? (
          <div className="cx-notice cx-inline-notice" role="alert" data-testid="chat-action-error">
            {actionError}
          </div>
        ) : null}

        <div className="cx-conversation">
          <main
            ref={scrollRef}
            className="cx-messages"
            data-testid="chat-messages"
            onScroll={onScroll}
            aria-live="polite"
          >
          {loadError ? (
            <div className="cx-notice" role="alert">
              {t("chat.loadError")}
            </div>
          ) : null}
          {messages.length === 0 && !loadError ? (
            <div className="cx-empty" data-testid="chat-empty">
              <BrandMark size={40} />
              <h2 className="cx-empty-title">{t("chat.emptyTitle")}</h2>
            </div>
          ) : (
            <div className="cx-thread">
              {messages.map((message, messageIndex) => {
                const isUser = message.role === "user";
                const canCopy = !message.streaming && message.content.trim().length > 0;
                const showActions = !message.streaming && (canCopy || !isUser);
                const liveStatus: ChatLiveStatus =
                  message.status ??
                  (message.content ? "writing" : webSearchActive ? "researching" : "thinking");
                const statusState = message.streaming
                  ? liveStatus
                  : message.error
                    ? "error"
                    : "done";
                const elapsedSeconds = Math.max(
                  0,
                  Math.round((message.elapsedMs ?? 0) / 1000)
                );
                const elapsedLabel =
                  elapsedSeconds < 60
                    ? `${elapsedSeconds}s`
                    : `${Math.floor(elapsedSeconds / 60)}m ${String(elapsedSeconds % 60).padStart(2, "0")}s`;
                const statusLabel = message.streaming
                  ? statusState === "writing"
                    ? t("chat.status.writing")
                    : statusState === "researching"
                      ? t("chat.status.researching")
                      : statusState === "analyzing"
                        ? t("chat.status.analyzing")
                        : t("chat.status.thinking")
                  : statusState === "error"
                    ? t("chat.status.failed")
                    : t("chat.status.done", { elapsed: elapsedLabel });
                const showStatus =
                  !isUser &&
                  (message.streaming ||
                    message.error !== undefined ||
                    typeof message.elapsedMs === "number");
                return (
                  <article
                    key={message.id}
                    className={cn("cx-msg-row", isUser ? "is-user" : "is-assistant")}
                    data-chat-row-index={messageIndex}
                    data-testid={isUser ? "chat-user-message" : "chat-assistant-message"}
                    data-streaming={message.streaming ? "true" : "false"}
                  >
                    <span className={cn("cx-avatar", isUser ? "is-user" : "is-assistant")} aria-hidden="true">
                      {isUser ? <UserRound size={15} /> : <BrandMark size={32} />}
                    </span>
                    <div className="cx-msg-main">
                      <div className="cx-msg-head">
                        <span className="cx-msg-author">{isUser ? t("chat.you") : "Lexora"}</span>
                      </div>
                      {showStatus ? (
                        <div
                          className="cx-msg-status"
                          data-testid="chat-status"
                          data-state={statusState}
                        >
                          <AiStatus
                            state={statusState}
                            label={statusLabel}
                            timer={
                              statusState === "thinking" ||
                              statusState === "researching" ||
                              statusState === "analyzing" ||
                              statusState === "writing"
                            }
                            detail={
                              message.streaming &&
                              (statusState === "researching" || statusState === "analyzing")
                                ? message.statusDetail
                                : undefined
                            }
                            elapsed={
                              statusState === "done" || statusState === "error"
                                ? elapsedSeconds
                                : undefined
                            }
                            className="cx-ai-status"
                          />
                        </div>
                      ) : null}
                      <div
                        className={cn(
                          "cx-bubble",
                          isUser ? "is-user" : "is-assistant",
                          !isUser && message.streaming && !message.content && "is-status-only"
                        )}
                      >
                        {isUser && message.instruction ? (
                          <span
                            className="cx-msg-instruction"
                            data-testid="chat-message-instruction"
                            data-instruction-id={message.instruction.id}
                          >
                            <InstructionIcon id={message.instruction.id} size={13} />
                            <span>{message.instruction.name}</span>
                          </span>
                        ) : null}
                        {isUser && message.images && message.images.length > 0 ? (
                          <div className="cx-msg-images" data-testid="chat-message-images">
                            {message.images.map((image, index) => (
                              <img
                                key={`${message.id}-img-${index}`}
                                src={imageUrl(image)}
                                alt={t("chat.imageAlt", { index: index + 1 })}
                              />
                            ))}
                          </div>
                        ) : null}
                        {isUser ? (
                          message.content ? (
                            <p className="cx-user-text">{message.content}</p>
                          ) : null
                        ) : message.content ? (
                          <StreamingResponse
                            text={message.content}
                            status={message.streaming ? "streaming" : "done"}
                            speed={60}
                            actions={false}
                            className="cx-rare-response"
                            data-testid="chat-assistant-text"
                          />
                        ) : null}
                        {message.error ? (
                          <div className="cx-msg-error" role="alert" data-testid="chat-message-error">
                            <p>{message.error.message || t("chat.errorGeneric")}</p>
                            {message.error.hint ? <p>{message.error.hint}</p> : null}
                          </div>
                        ) : null}
                        {message.stopped ? (
                          <span className="cx-msg-meta">{t("chat.stopped")}</span>
                        ) : null}
                      </div>
                      {showActions ? (
                        <div className={cn("cx-msg-actions", isUser && "cx-user-actions")}>
                          {canCopy ? (
                            <button
                              type="button"
                              className="cx-action-btn"
                              data-testid={isUser ? "chat-user-copy" : "chat-copy"}
                              aria-label={
                                copiedId === message.id
                                  ? t("chat.copied")
                                  : isUser
                                    ? t("chat.userCopy")
                                    : t("chat.copy")
                              }
                              onClick={() => void copyMessage(message)}
                            >
                              {copiedId === message.id ? (
                                <Check size={14} aria-hidden="true" />
                              ) : (
                                <Copy size={14} aria-hidden="true" />
                              )}
                            </button>
                          ) : null}
                          {canCopy ? (
                            <button
                              type="button"
                              className={cn("cx-action-btn", speakingId === message.id && "is-speaking")}
                              data-testid={isUser ? "chat-user-speak" : "chat-speak"}
                              aria-label={
                                speakingId === message.id
                                  ? t("chat.stopSpeak")
                                  : isUser
                                    ? t("chat.userSpeak")
                                    : t("chat.speak")
                              }
                              aria-pressed={speakingId === message.id}
                              onClick={() => toggleSpeak(message)}
                            >
                              <SpeechIcon speaking={speakingId === message.id} size={14} />
                            </button>
                          ) : null}
                          {!isUser ? (
                            <>
                              <button
                                type="button"
                                className="cx-action-btn"
                                data-testid="chat-regenerate"
                                aria-label={t("chat.regenerate")}
                                onClick={() => void regenerateMessage(messageIndex)}
                              >
                                <RotateCcw size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="cx-action-btn"
                                data-testid="chat-branch"
                                aria-label={t("chat.branch")}
                                onClick={() => void branchFromMessage(messageIndex)}
                              >
                                <GitBranch size={14} aria-hidden="true" />
                              </button>
                            </>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          </main>
          {messages.length > 0 ? (
            <ChatMap
              items={mapItems}
              scrollerRef={scrollRef}
              onJump={jumpToMessage}
              label={t("chat.mapNavigator")}
              jumpLabel={(preview) => t("chat.mapJump", { preview })}
              roleLabel={(role) => (role === "user" ? t("chat.you") : "Lexora")}
            />
          ) : null}
          {messages.length > 0 && !atBottom ? (
            <button
              type="button"
              className="cx-scroll-latest"
              data-testid="chat-scroll-bottom"
              aria-label={t("chat.scrollToBottom")}
              onClick={scrollToLatest}
            >
              <ArrowDown size={15} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <footer className="cx-composer-wrap" data-testid="chat-footer">
          {slashOpen ? (
            <div
              className="cx-slash-menu"
              role="listbox"
              aria-label={t("chat.slash.label")}
              data-testid="chat-slash-menu"
            >
              {slashOptions.length === 0 ? (
                <p className="cx-slash-empty">{t("chat.slash.empty")}</p>
              ) : (
                slashOptions.map((instruction, index) => (
                  <button
                    key={instruction.id}
                    type="button"
                    role="option"
                    aria-selected={index === activeSlashIndex}
                    className={cn(
                      "cx-slash-item",
                      index === activeSlashIndex && "is-active"
                    )}
                    data-testid={`chat-slash-option-${instruction.id}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setSlashIndex(index)}
                    onClick={() => selectInstruction(instruction)}
                  >
                    <span className="cx-slash-icon" aria-hidden="true">
                      <InstructionIcon id={instruction.id} />
                    </span>
                    <span className="cx-slash-copy">
                      <span className="cx-slash-name">/{instruction.name}</span>
                      <span className="cx-slash-prompt">
                        {instruction.prompt.replace(/\s+/g, " ").trim()}
                      </span>
                    </span>
                  </button>
                ))
              )}
            </div>
          ) : null}
          {imageError ? (
            <div className="cx-composer-error" role="alert" data-testid="chat-image-error">
              {imageError}
            </div>
          ) : null}
          {images.length > 0 || imageBusy ? (
            <div className="cx-attachments" data-testid="chat-attachments">
              {images.map((image, index) => (
                <div className="cx-attachment" key={`attachment-${index}`}>
                  <img src={imageUrl(image)} alt={t("chat.imageAlt", { index: index + 1 })} />
                  <button
                    type="button"
                    className="cx-attachment-remove"
                    data-testid="chat-image-remove"
                    aria-label={t("chat.removeImage")}
                    onClick={() => removeImage(index)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </div>
              ))}
              {imageBusy ? (
                <div className="cx-attachment is-busy" aria-label={t("chat.imageBusy")}>
                  <LoaderCircle size={16} className="cx-spinner" aria-hidden="true" />
                </div>
              ) : null}
            </div>
          ) : null}
          <div
            className={cn("cx-composer", dragActive && "is-dragging")}
            onPaste={onPaste}
            onDrop={onDrop}
            onDragOver={onDragOver}
            onDragLeave={() => setDragActive(false)}
          >
            <div className="cx-composer-input-row">
              {selectedInstruction ? (
                <span
                  className="cx-instruction-chip"
                  data-testid="chat-active-instruction"
                  data-instruction-id={selectedInstruction.id}
                  aria-label={selectedInstruction.name}
                >
                  <InstructionIcon id={selectedInstruction.id} size={14} />
                  <button
                    type="button"
                    className="cx-instruction-clear"
                    data-testid="chat-clear-instruction"
                    aria-label={t("chat.clearInstruction")}
                    onClick={() => setSelectedInstruction(null)}
                  >
                    <X size={10} aria-hidden="true" />
                  </button>
                </span>
              ) : null}
              <textarea
                ref={inputRef}
                data-testid="chat-input"
                className="cx-input"
                rows={1}
                value={input}
                placeholder={t("chat.inputPlaceholder")}
                aria-label={t("chat.inputAria")}
                spellCheck={false}
                disabled={streaming || loadError}
                onChange={(event) => {
                  setInput(event.target.value);
                  setCaretPos(event.target.selectionStart ?? event.target.value.length);
                  setSlashDismissed(false);
                  setSlashIndex(0);
                }}
                onClick={(event) => setCaretPos(event.currentTarget.selectionStart ?? 0)}
                onKeyUp={(event) => setCaretPos(event.currentTarget.selectionStart ?? 0)}
                onSelect={(event) => setCaretPos(event.currentTarget.selectionStart ?? 0)}
                onKeyDown={onInputKeyDown}
              />
            </div>
            <div className="cx-composer-bar">
              <div className="cx-composer-tools">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  hidden
                  data-testid="chat-image-input"
                  onChange={(event) => onFileChange(event.target.files)}
                />
                <button
                  type="button"
                  className="cx-tool-btn"
                  data-testid="chat-attach-image"
                  aria-label={t("chat.addImage")}
                  data-tip={t("chat.addImageTip")}
                  disabled={
                    streaming ||
                    loadError ||
                    imageBusy ||
                    images.length >= MAX_CHAT_IMAGES
                  }
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImagePlus size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={cn("cx-tool-btn", webSearchActive && "is-active")}
                  data-testid="chat-web-search"
                  aria-label={t("chat.webSearch")}
                  data-tip={t("chat.webSearchTip")}
                  aria-pressed={webSearchActive}
                  disabled={streaming || loadError}
                  onClick={() => {
                    setActionError(null);
                    setWebSearchActive((active) => !active);
                  }}
                >
                  <Globe2 size={15} aria-hidden="true" />
                </button>
              </div>
              {streaming ? (
                <button
                  type="button"
                  className="cx-send is-stop"
                  data-testid="chat-send"
                  data-state="stop"
                  aria-label={t("chat.stop")}
                  onClick={() => void stop()}
                >
                  <Square size={12} aria-hidden="true" fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  className="cx-send"
                  data-testid="chat-send"
                  data-state="send"
                  aria-label={t("chat.send")}
                  disabled={!canSend}
                  onClick={() => void sendCurrent()}
                >
                  <ArrowUp size={17} aria-hidden="true" strokeWidth={2.4} />
                </button>
              )}
            </div>
          </div>
        </footer>

        {historyOpen ? (
          <div
            className="cx-history-layer"
            data-testid="chat-history"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setHistoryOpen(false);
            }}
          >
            <aside
              className="cx-history-panel"
              role="dialog"
              aria-modal="false"
              aria-label={t("chat.historyTitle")}
            >
              <header className="cx-history-head">
                <div className="cx-history-heading">
                  <h2>{t("chat.historyTitle")}</h2>
                  <p>{t("chat.historySubtitle")}</p>
                </div>
                <button
                  type="button"
                  className="cx-icon-btn"
                  data-testid="chat-history-close"
                  aria-label={t("chat.historyClose")}
                  onClick={() => setHistoryOpen(false)}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </header>
              {historyError ? (
                <div className="cx-notice" role="alert">
                  {historyError}
                </div>
              ) : null}
              <div className="cx-history-list">
                {sessions.length === 0 ? (
                  <p className="cx-history-empty">{t("chat.historyEmpty")}</p>
                ) : (
                  sessions.map((session) => {
                    const isActive = session.id === activeSessionId;
                    return (
                      <div
                        key={session.id}
                        className={cn("cx-history-item", isActive && "is-active")}
                        data-testid="chat-history-item"
                        data-session-id={session.id}
                      >
                        {renamingId === session.id ? (
                          <div className="cx-history-open is-editing">
                            <input
                              ref={renameInputRef}
                              type="text"
                              className="cx-history-rename-input"
                              data-testid="chat-history-rename-input"
                              value={renameDraft}
                              maxLength={36}
                              disabled={renameBusy}
                              aria-label={t("chat.renameSession")}
                              onChange={(event) => setRenameDraft(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.nativeEvent.isComposing) return;
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  void commitRename(session.id);
                                } else if (event.key === "Escape") {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  cancelRename();
                                }
                              }}
                              onBlur={() => {
                                if (renameBusy) return;
                                if (!renameDraft.trim()) {
                                  cancelRename();
                                  return;
                                }
                                void commitRename(session.id);
                              }}
                            />
                            <span className="cx-history-meta">
                              {formatSessionTime(session.updatedAt, locale)}
                              {session.messageCount > 0
                                ? ` · ${t("chat.messageCount", { count: session.messageCount })}`
                                : ""}
                            </span>
                            {session.preview ? (
                              <span className="cx-history-preview">{session.preview}</span>
                            ) : null}
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="cx-history-open"
                              aria-current={isActive ? "true" : undefined}
                              onClick={() => void selectSession(session.id)}
                            >
                              <span className="cx-history-title">
                                {session.title || t("chat.untitled")}
                              </span>
                              <span className="cx-history-meta">
                                {formatSessionTime(session.updatedAt, locale)}
                                {session.messageCount > 0
                                  ? ` · ${t("chat.messageCount", { count: session.messageCount })}`
                                  : ""}
                              </span>
                              {session.preview ? (
                                <span className="cx-history-preview">{session.preview}</span>
                              ) : null}
                            </button>
                            <div className="cx-history-actions">
                              <button
                                type="button"
                                className="cx-history-rename"
                                data-testid="chat-history-rename"
                                aria-label={t("chat.renameSession")}
                                onClick={() => beginRename(session)}
                              >
                                <Pencil size={13} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="cx-history-delete"
                                data-testid="chat-history-delete"
                                aria-label={t("chat.deleteSession")}
                                onClick={() => void deleteSession(session.id)}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
              <footer className="cx-history-foot">
                <button
                  type="button"
                  className="cx-history-new"
                  data-testid="chat-history-new"
                  onClick={() => void newChat()}
                >
                  <Plus size={15} aria-hidden="true" />
                  {t("chat.newChat")}
                </button>
              </footer>
            </aside>
          </div>
        ) : null}
      </div>
    </div>
  );
}
