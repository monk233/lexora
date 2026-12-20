import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { ChatInput as RareChatInput, LoadingIndicator } from "@rare-ui/core";
import {
  Check,
  ChevronDown,
  Copy,
  MessageSquarePlus,
  Pin,
  Sparkles,
  UserRound,
  Volume2,
  X,
} from "lucide-react";

import { StreamingMarkdown } from "@/components/ui/StreamingMarkdown";
import { useQuickDrag } from "@/hooks/useQuickDrag";
import { chatAPI, type ChatApi, type ChatProviderInfo, type ChatWireMessage } from "@/lib/chat/api";
import { I18nProvider, useI18n, type Locale } from "@/lib/i18n";
import { formatShortcut } from "@/lib/settings/hotkeys";
import { cn } from "@/lib/utils";

export interface ChatUiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  streaming?: boolean;
  stopped?: boolean;
  elapsedMs?: number;
  error?: { message: string; hint?: string };
}

interface ActiveRequest {
  requestId: string;
  assistantId: string;
}

interface ChatSettingsView {
  enabled: boolean;
  hotkey: string;
  systemPrompt: string;
  pinned?: boolean;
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
    .filter((message) => message.content.trim().length > 0)
    .map((message) => ({ role: message.role, content: message.content }));
}

function fromWire(messages: ChatWireMessage[] | undefined): ChatUiMessage[] {
  if (!Array.isArray(messages)) return [];
  const out: ChatUiMessage[] = [];
  for (const message of messages) {
    if (!message || (message.role !== "user" && message.role !== "assistant")) continue;
    if (typeof message.content !== "string" || !message.content.trim()) continue;
    out.push({ id: makeId(message.role), role: message.role, content: message.content });
  }
  return out;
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

const STARTERS = [
  "chat.starter.translate",
  "chat.starter.explain",
  "chat.starter.polish",
] as const;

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
  const [settings, setSettings] = useState<ChatSettingsView | null>(null);
  const [provider, setProvider] = useState<ChatProviderInfo | null>(null);
  const [messages, setMessages] = useState<ChatUiMessage[]>([]);
  const messagesRef = useRef<ChatUiMessage[]>([]);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const activeRef = useRef<ActiveRequest | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [pinned, setPinned] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  const drag = useQuickDrag(api);

  const focusComposer = () => {
    const input = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-composer"] textarea'
    );
    input?.focus();
  };

  const setMessagesBoth = useCallback((updater: (previous: ChatUiMessage[]) => ChatUiMessage[]) => {
    const next = updater(messagesRef.current);
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const persistNow = useCallback(
    (list: ChatUiMessage[]) => {
      void api.saveSession(wireOf(list)).catch((error) => {
        console.warn("[chat] save session failed:", error);
      });
    },
    [api]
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
          setSettings(result.settings);
          if (typeof result.settings.pinned === "boolean") setPinned(result.settings.pinned);
        }
        if (result.provider) setProvider(result.provider);
        if (result.locale) onLocale(normalizeLocale(result.locale));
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
    [api, onLocale]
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

  // Hiding an unpinned window on blur matches the quick-translate panel; a
  // pinned chat stays on top while the user works in other applications.
  useEffect(() => {
    if (pinned) return;
    const onBlur = () => {
      void api.hide();
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [api, pinned]);

  useEffect(() => {
    return api.onStreamEvent((payload) => {
      const active = activeRef.current;
      if (!active || !payload || payload.requestId !== active.requestId) return;
      if (payload.type === "chunk") {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (!text) return;
        setMessagesBoth((previous) =>
          previous.map((message) =>
            message.id === active.assistantId
              ? { ...message, content: message.content + text, streaming: true }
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
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        void api.hide();
      }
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
    };
  }, [api]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    if (stickRef.current) node.scrollTop = node.scrollHeight;
  }, [messages, activeRequestId]);

  const onScroll = () => {
    const node = scrollRef.current;
    if (!node) return;
    stickRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 56;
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

  const sendText = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || activeRef.current) return;
      stickRef.current = true;
      const userMessage: ChatUiMessage = { id: makeId("user"), role: "user", content: text };
      const assistantId = makeId("assistant");
      const history: ChatUiMessage[] = [...messagesRef.current, userMessage];
      const wire = wireOf(history);
      setMessagesBoth(() => [
        ...history,
        { id: assistantId, role: "assistant", content: "", streaming: true },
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
    [api, finishError, persistNow, setActive, setMessagesBoth]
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

  const newChat = useCallback(() => {
    if (activeRef.current) {
      const active = activeRef.current;
      void api.abort(active.requestId).catch(() => undefined);
      setActive(null);
    }
    setMessagesBoth(() => []);
    stickRef.current = true;
    void api.clearSession().catch(() => undefined);
    window.setTimeout(focusComposer, 20);
  }, [api, setActive, setMessagesBoth]);

  const switchProvider = async () => {
    try {
      await api.hide();
      await api.openSettings();
    } catch (error) {
      console.warn("[chat] open settings failed:", error);
    }
  };

  const togglePin = async () => {
    const next = !pinned;
    try {
      const result = await api.setPinned(next);
      if (result && result.ok) {
        setPinned(next);
        setSettings((current) => (current ? { ...current, pinned: next } : current));
      }
    } catch (error) {
      console.warn("[chat] pin toggle failed:", error);
    }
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
    if (!synth) return;
    if (speakingId === message.id) {
      synth.cancel();
      setSpeakingId(null);
      return;
    }
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(
      message.content.replace(/[#*`_>\[\]\(\)]/g, " ")
    );
    utterance.lang = locale === "zh" ? "zh-CN" : "en-US";
    utteranceRef.current = utterance;
    utterance.onend = () => setSpeakingId((current) => (current === message.id ? null : current));
    utterance.onerror = () => setSpeakingId((current) => (current === message.id ? null : current));
    setSpeakingId(message.id);
    synth.speak(utterance);
  };

  // Chinese/Japanese IME confirmation fires Enter with isComposing=true;
  // stop it before Rare ChatInput's textarea keydown handler can submit.
  const guardImeSubmit = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) event.stopPropagation();
  };

  const streaming = activeRequestId !== null;
  const hotkeyLabel = formatShortcut(settings?.hotkey || "Alt+Space");
  const providerLabel = provider?.label || t("chat.providerLoading");
  const providerHint = provider?.hint || "";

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
              <button
                type="button"
                className="cx-provider"
                data-testid="chat-provider"
                data-tone={provider?.ready ? "ok" : "warn"}
                aria-label={t("chat.providerSwitch", { label: providerLabel })}
                aria-description={providerHint}
                onClick={() => void switchProvider()}
              >
                <span className="cx-provider-dot" aria-hidden="true" />
                <span className="cx-provider-label">{providerLabel}</span>
                <ChevronDown size={12} aria-hidden="true" />
              </button>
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
              className="cx-icon-btn"
              data-testid="chat-new"
              aria-label={t("chat.newChat")}
              onClick={newChat}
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
              <p className="cx-empty-sub">{t("chat.emptySubtitle")}</p>
              <div className="cx-starters">
                {STARTERS.map((key) => (
                  <button
                    key={key}
                    type="button"
                    className="cx-starter"
                    disabled={streaming}
                    onClick={() => {
                      stickRef.current = true;
                      void sendText(t(key));
                      window.setTimeout(focusComposer, 30);
                    }}
                  >
                    {t(key)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="cx-thread">
              {messages.map((message) => {
                const isUser = message.role === "user";
                const canCopy =
                  !isUser && !message.streaming && message.content.trim().length > 0;
                return (
                  <article
                    key={message.id}
                    className={cn("cx-msg-row", isUser ? "is-user" : "is-assistant")}
                    data-testid={isUser ? "chat-user-message" : "chat-assistant-message"}
                    data-streaming={message.streaming ? "true" : "false"}
                  >
                    <span className={cn("cx-avatar", isUser ? "is-user" : "is-assistant")} aria-hidden="true">
                      {isUser ? <UserRound size={15} /> : <Sparkles size={17} />}
                    </span>
                    <div className="cx-msg-main">
                      <div className="cx-msg-head">
                        <span className="cx-msg-author">{isUser ? t("chat.you") : "Lexora"}</span>
                        {!isUser && typeof message.elapsedMs === "number" && !message.streaming ? (
                          <span className="cx-msg-meta">
                            {t("chat.elapsed", { seconds: (message.elapsedMs / 1000).toFixed(1) })}
                          </span>
                        ) : null}
                      </div>
                      <div className={cn("cx-bubble", isUser ? "is-user" : "is-assistant")}>
                        {isUser ? (
                          <p className="cx-user-text">{message.content}</p>
                        ) : message.content ? (
                          <StreamingMarkdown
                            text={message.content}
                            streaming={message.streaming === true}
                            className="cx-markdown"
                            data-testid="chat-assistant-text"
                          />
                        ) : message.streaming ? (
                          <span className="cx-thinking" data-testid="chat-thinking" role="status" aria-label={t("chat.thinking")}>
                            <LoadingIndicator variant="orbit" size="sm" label="" />
                            <span>{t("chat.thinking")}</span>
                          </span>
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
                      {!isUser && (canCopy || speakingId === message.id) ? (
                        <div className="cx-msg-actions">
                          {canCopy ? (
                            <button
                              type="button"
                              className="cx-action-btn"
                              data-testid="chat-copy"
                              aria-label={copiedId === message.id ? t("chat.copied") : t("chat.copy")}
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
                              className="cx-action-btn"
                              data-testid="chat-speak"
                              aria-label={speakingId === message.id ? t("chat.stopSpeak") : t("chat.speak")}
                              aria-pressed={speakingId === message.id}
                              onClick={() => toggleSpeak(message)}
                            >
                              <Volume2 size={14} aria-hidden="true" />
                            </button>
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

        <footer className="cx-composer-wrap">
          <div className="cx-rare-input-wrap" onKeyDownCapture={guardImeSubmit}>
            <RareChatInput
              placeholder={t("chat.inputPlaceholder")}
              onSubmit={(value) => {
                stickRef.current = true;
                void sendText(value);
              }}
              disabled={streaming || loadError}
              isGenerating={streaming}
              onStop={() => void stop()}
              showAttach={false}
              showMic={false}
              className="cx-rare-input"
              data-testid="chat-composer"
              toolbarSlot={
                <span className="cx-input-meta">
                  <span className="cx-hint">
                    {streaming ? t("chat.streamingHint") : t("chat.composerHint")}
                  </span>
                  <span className="cx-kbd" data-testid="chat-hotkey">
                    {hotkeyLabel}
                  </span>
                </span>
              }
            />
          </div>
        </footer>
      </div>
    </div>
  );
}
