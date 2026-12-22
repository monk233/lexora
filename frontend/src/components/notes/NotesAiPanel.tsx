import { useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, Check, Sparkles, X } from "lucide-react";

import {
  aiActionLabel,
  type NotesAiAction,
  type NotesAiLocale,
  type NotesAiPanelState,
} from "@/components/notes/plateAi";

interface NotesAiPanelProps {
  state: NotesAiPanelState;
  locale: NotesAiLocale;
  onAction: (action: NotesAiAction, customPrompt?: string) => void;
  onApply: (mode: "replace" | "insert" | "continue") => void;
  onStop: () => void;
  onRetry: () => void;
  onClose: () => void;
}

const PRESET_ACTIONS: NotesAiAction[] = ["continue", "rewrite", "shorten", "translate", "explain"];

export function NotesAiPanel({ state, locale, onAction, onApply, onStop, onRetry, onClose }: NotesAiPanelProps) {
  const zh = locale !== "en";
  const [customPrompt, setCustomPrompt] = useState("");
  const isRunning = state.phase === "running";
  const hasOutput = state.phase === "done" && state.output.trim().length > 0;
  const hasText = !!state.target.text.trim();

  const tr = (cn: string, en: string) => (zh ? cn : en);
  const panelStyle = {
    left: state.anchor.x,
    top: state.anchor.y,
    transform: state.anchor.below ? "translate(-50%, 0)" : "translate(-50%, -100%)",
  } as const;

  let title = tr("AI 笔记助手", "AI note assistant");
  if (state.phase !== "menu") title = `${title} · ${state.label}`;

  const submitCustom = () => {
    const prompt = customPrompt.trim();
    if (!prompt) return;
    onAction("custom", prompt);
  };

  return createPortal(
    <div
      className="nt-ai-panel"
      style={panelStyle}
      role="dialog"
      aria-label={title}
      data-testid="notes-ai-panel"
      data-phase={state.phase}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="nt-ai-head">
        <span className="nt-ai-head-title">
          <Sparkles size={14} aria-hidden="true" />
          {title}
        </span>
        <button type="button" className="nt-ai-close" aria-label={tr("关闭", "Close")} onClick={onClose}>
          <X size={15} />
        </button>
      </div>

      {state.phase === "menu" ? (
        <>
          {hasText ? (
            <div className="nt-ai-context" title={state.target.text}>
              {state.target.text.replace(/\s+/g, " ").slice(0, 150)}
              {state.target.text.length > 150 ? "…" : ""}
            </div>
          ) : (
            <div className="nt-ai-context is-empty">{tr("没有选中内容；可以直接向 AI 提问。", "Nothing selected — ask AI anything.")}</div>
          )}

          <div className="nt-ai-actions" role="group" aria-label={tr("快捷指令", "Quick actions")}>
            {PRESET_ACTIONS.map((action) => (
              <button
                key={action}
                type="button"
                className="nt-ai-action"
                disabled={!hasText}
                onClick={() => onAction(action)}
                data-action={action}
              >
                {aiActionLabel(action, locale)}
              </button>
            ))}
          </div>

          <div className="nt-ai-prompt">
            <input
              value={customPrompt}
              onChange={(event) => setCustomPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  submitCustom();
                }
                if (event.key === "Escape") onClose();
              }}
              placeholder={tr("告诉 AI 要做什么…", "Tell AI what to do…")}
              aria-label={tr("自定义指令", "Custom prompt")}
              autoFocus
            />
            <button type="button" className="nt-ai-send" disabled={!customPrompt.trim()} onClick={submitCustom}>
              <Check size={14} />
              {tr("执行", "Run")}
            </button>
          </div>
          <div className="nt-ai-hint">{tr("使用 Lexora 当前模型通道 · 结果可预览后再写入", "Uses your current Lexora model channel · preview before applying")}</div>
        </>
      ) : (
        <>
          <div className="nt-ai-context">
            {state.action === "custom" ? tr("自定义指令", "Custom prompt") : aiActionLabel(state.action, locale)}
            <span className="nt-ai-context-sep">·</span>
            <span className="nt-ai-context-src">{hasText ? tr("基于选区/当前段落", "From selection / current block") : tr("无上下文", "No context")}</span>
          </div>

          <div className="nt-ai-preview" aria-live="polite" data-testid="notes-ai-output">
            {state.output || (isRunning ? tr("正在思考…", "Thinking…") : "")}
            {isRunning ? <span className="nt-ai-caret" aria-hidden="true" /> : null}
          </div>

          {state.phase === "error" ? (
            <div className="nt-ai-error" role="alert">
              <strong>{state.error || tr("AI 生成失败", "AI request failed")}</strong>
              {state.hint ? <span>{state.hint}</span> : null}
            </div>
          ) : null}

          <div className="nt-ai-footer">
            {isRunning ? (
              <button type="button" className="nt-ai-btn is-secondary" onClick={onStop}>
                {tr("停止生成", "Stop")}
              </button>
            ) : state.phase === "error" ? (
              <>
                <button type="button" className="nt-ai-btn is-secondary" onClick={onRetry}>
                  {tr("重试", "Retry")}
                </button>
                <button type="button" className="nt-ai-btn" onClick={onClose}>
                  {tr("关闭", "Close")}
                </button>
              </>
            ) : (
              <>
                {state.target.range ? (
                  <button
                    type="button"
                    className="nt-ai-btn is-secondary"
                    disabled={!hasOutput}
                    onClick={() => onApply("replace")}
                  >
                    {tr("替换选区", "Replace selection")}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="nt-ai-btn is-primary"
                  disabled={!hasOutput}
                  onClick={() =>
                    onApply(
                      state.action === "continue" && state.target.range ? "continue" : "insert"
                    )
                  }
                >
                  <ArrowDown size={13} aria-hidden="true" />
                  {state.action === "continue" && state.target.range
                    ? tr("接续到原文", "Continue in place")
                    : tr("插入下方", "Insert below")}
                </button>
              </>
            )}
          </div>
          {hasOutput ? <div className="nt-ai-hint">{tr("写入后可用 Ctrl+Z 撤销", "Use Ctrl+Z to undo after applying")}</div> : null}
        </>
      )}
    </div>,
    document.body
  );
}
