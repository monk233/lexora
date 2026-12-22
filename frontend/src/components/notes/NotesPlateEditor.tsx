import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { createPortal } from "react-dom";
import "@/styles/plate-notes.css";
import { KEYS, type Value } from "platejs";
import {
  Plate,
  PlateContent,
  useEditorRef,
  usePlateEditor,
} from "platejs/react";

import { cn } from "@/lib/utils";
import type { ChatWireMessage } from "@/lib/chat/api";
import { Sparkles } from "lucide-react";
import { NOTES_PLATE_PLUGINS } from "@/components/notes/plate-kit";
import { deserializeNoteMarkdown, serializeNoteValue } from "@/components/notes/plateMarkdown";
import { insertMediaFiles } from "@/components/notes/plateMediaInsert";
import {
  aiActionLabel,
  applyNotesAiOutput,
  buildNotesAiPrompt,
  captureNotesAiTarget,
  type NotesAiAction,
  type NotesAiPanelState,
} from "@/components/notes/plateAi";
import { NotesAiPanel } from "@/components/notes/NotesAiPanel";
import { notesAiAPI } from "@/lib/notes/aiApi";
import { IndentToolbarButton, OutdentToolbarButton } from "@/registry/ui/indent-toolbar-button";
import { LinkToolbarButton } from "@/registry/ui/link-toolbar-button";
import {
  BulletedListToolbarButton,
  NumberedListToolbarButton,
  TodoListToolbarButton,
} from "@/registry/ui/list-toolbar-button";
import { MarkToolbarButton } from "@/registry/ui/mark-toolbar-button";
import { ToolbarSeparator } from "@/registry/ui/toolbar";
import { TooltipProvider } from "@/registry/ui/tooltip";
import { TurnIntoToolbarButton } from "@/registry/ui/turn-into-toolbar-button";
import { Toolbar } from "@/registry/ui/toolbar";

export interface NotesPlateEditorHandle {
  getMarkdown(): string;
  setMarkdown(markdown: string): void;
  getValue(): Value;
  focus(): void;
}

export interface NotesPlateEditorProps {
  initialMarkdown: string;
  editable?: boolean;
  theme?: "light" | "dark";
  locale?: "zh" | "en";
  className?: string;
  onChange?: () => void;
}

interface ToolbarRect {
  x: number;
  y: number;
  below: boolean;
}

/** Notion-style selection toolbar positioned from the real DOM range. */
function SelectionToolbar({ children }: { children: React.ReactNode }) {
  const editor = useEditorRef();
  const [rect, setRect] = useState<ToolbarRect | null>(null);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const selection = window.getSelection();
        const node = selection?.anchorNode ?? null;
        const element = node instanceof Element ? node : node?.parentElement ?? null;
        if (
          !selection ||
          selection.rangeCount === 0 ||
          selection.isCollapsed ||
          !editor.api.isExpanded() ||
          !selection.toString().trim() ||
          !element?.closest(".nt-plate-content")
        ) {
          setRect(null);
          return;
        }
        const range = selection.getRangeAt(0);
        const bounds = range.getBoundingClientRect();
        if (!bounds.width && !bounds.height) {
          setRect(null);
          return;
        }
        const half = Math.min(230, window.innerWidth / 2 - 16);
        const x = Math.min(Math.max(bounds.left + bounds.width / 2, half), window.innerWidth - half);
        const below = bounds.top < 64;
        setRect({ x, y: below ? bounds.bottom + 12 : bounds.top - 12, below });
      });
    };
    document.addEventListener("selectionchange", update);
    document.addEventListener("mouseup", update, true);
    document.addEventListener("keyup", update, true);
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    update();
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("mouseup", update, true);
      document.removeEventListener("keyup", update, true);
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [editor]);

  if (!rect) return null;
  return createPortal(
    <Toolbar
      className="nt-plate-toolbar"
      style={{
        position: "fixed",
        left: rect.x,
        top: rect.y,
        transform: rect.below ? "translate(-50%, 0)" : "translate(-50%, -100%)",
      }}
      onMouseDown={(event) => {
        if (!(event.target as HTMLElement).closest("[data-radix-popper-content-wrapper]")) {
          event.preventDefault();
        }
      }}
    >
      {children}
    </Toolbar>,
    document.body
  );
}

export const NotesPlateEditor = memo(forwardRef<NotesPlateEditorHandle, NotesPlateEditorProps>(
  function NotesPlateEditor({ initialMarkdown, editable = true, theme = "light", locale = "zh", className, onChange }, ref) {
    const initialValue = useRef<Value | null>(null);
    if (!initialValue.current) initialValue.current = deserializeNoteMarkdown(initialMarkdown);
    const editor = usePlateEditor({ plugins: NOTES_PLATE_PLUGINS, value: initialValue.current });
    // Plate reports setValue() through its React `onChange` prop one commit
    // later, so a synchronous flag around setValue is not enough. Keep changes
    // suppressed through the current macrotask to avoid an automatic bogus
    // save on every note switch (and on first mount).
    const suppressChange = useRef(true);
    const suppressTimer = useRef<number | null>(null);
    const suppressChangeBriefly = useCallback(() => {
      suppressChange.current = true;
      if (suppressTimer.current !== null) window.clearTimeout(suppressTimer.current);
      suppressTimer.current = window.setTimeout(() => {
        suppressTimer.current = null;
        suppressChange.current = false;
      }, 0);
    }, []);
    useEffect(() => {
      suppressChangeBriefly();
      return () => {
        if (suppressTimer.current !== null) {
          window.clearTimeout(suppressTimer.current);
          suppressTimer.current = null;
        }
      };
    }, [suppressChangeBriefly]);
    const [aiPanel, setAiPanel] = useState<NotesAiPanelState | null>(null);
    const aiRequestRef = useRef<{ requestId: string } | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        getMarkdown: () => serializeNoteValue(editor),
        setMarkdown: (markdown: string) => {
          suppressChangeBriefly();
          try {
            const nextValue = deserializeNoteMarkdown(markdown);
            // Swap the document in one shot. `editor.tf.setValue` uses
            // replaceNodes(at: [], children: true), which emits one operation
            // per removed/inserted block. Plate's list plugin then probes
            // adjacent paths on every operation, throwing (and JSON-
            // stringifying the whole huge tree for the error message) hundreds
            // of times. A direct children swap avoids that O(n^2) churn and
            // makes note switching cheap. History is explicit reset below.
            const mutable = editor as unknown as { children: Value };
            mutable.children = nextValue;
            editor.selection = null;
            editor.marks = null;
            editor.operations = [];
            const history = (editor as unknown as { history?: { undos?: unknown[]; redos?: unknown[] } }).history;
            if (history) {
              if (Array.isArray(history.undos)) history.undos.length = 0;
              if (Array.isArray(history.redos)) history.redos.length = 0;
            }
            (editor.onChange as unknown as (() => void) | undefined)?.();
          } catch (error) {
            console.warn("[notes] setMarkdown failed", error);
          }
        },
        getValue: () => editor.children,
        focus: () => editor.tf.focus(),
      }),
      [editor, suppressChangeBriefly]
    );

    const handleChange = useCallback(() => {
      if (suppressChange.current) return;
      onChange?.();
    }, [onChange]);

    const handleFilesPaste = useCallback(
      (event: ClipboardEvent<HTMLDivElement>) => {
        const files = Array.from(event.clipboardData?.files || []);
        if (!files.length || !editable) return;
        event.preventDefault();
        event.stopPropagation();
        void insertMediaFiles(editor, files);
      },
      [editor, editable]
    );

    const handleFilesDrop = useCallback(
      (event: DragEvent<HTMLDivElement>) => {
        const files = Array.from(event.dataTransfer?.files || []);
        if (!files.length || !editable) return;
        event.preventDefault();
        event.stopPropagation();
        void insertMediaFiles(editor, files);
      },
      [editor, editable]
    );

    const openAiMenu = useCallback(() => {
      if (!editable) return;
      let target = captureNotesAiTarget(editor);
      if (!target) {
        target = { range: null, blockPath: editor.api.block()?.[1] ?? null, text: "" };
      }
      if (!target.text.trim()) {
        // Opened from the slash menu in an empty block: use the end of the
        // document as context, but do not offer "replace selection".
        const docText = editor.api.string([]) || "";
        target = { ...target, range: null, text: docText.slice(-2600) };
      }
      const selection = window.getSelection();
      const bounds = selection?.rangeCount ? selection.getRangeAt(0).getBoundingClientRect() : null;
      const half = Math.min(220, window.innerWidth / 2 - 16);
      const x = bounds && bounds.width
        ? Math.min(Math.max(bounds.left + bounds.width / 2, half), window.innerWidth - half)
        : Math.min(Math.max(window.innerWidth / 2, half), window.innerWidth - half);
      const below = bounds && bounds.top >= 280 ? false : true;
      const y = bounds && bounds.height ? (below ? bounds.bottom + 12 : bounds.top - 12) : 160;
      setAiPanel({ phase: "menu", target, anchor: { x, y, below } });
    }, [editor, editable]);

    useEffect(() => {
      const handleSlashAi = () => {
        window.setTimeout(() => openAiMenu(), 0);
      };
      window.addEventListener("nt-notes-ai-open", handleSlashAi);
      return () => window.removeEventListener("nt-notes-ai-open", handleSlashAi);
    }, [openAiMenu]);

    useEffect(() => {
      return notesAiAPI.onStreamEvent((payload) => {
        const active = aiRequestRef.current;
        if (!active || payload.requestId !== active.requestId) return;
        if (payload.type === "done" || payload.type === "error") {
          aiRequestRef.current = null;
        }
        setAiPanel((prev) => {
          if (!prev || prev.phase === "menu" || prev.requestId !== payload.requestId) return prev;
          if (payload.type === "chunk") {
            return { ...prev, phase: "running", output: prev.output + (payload.text || "") };
          }
          if (payload.type === "status") return prev;
          if (payload.type === "done") return { ...prev, phase: "done" };
          if (payload.type === "error") {
            return {
              ...prev,
              phase: "error",
              error: payload.message || (locale === "en" ? "AI request failed" : "AI 生成失败"),
              hint: payload.hint,
            };
          }
          return prev;
        });
      });
    }, [locale]);

    const startAiAction = useCallback(
      async (
        action: NotesAiAction,
        customPrompt?: string,
        override?: { target: NotesAiPanelState["target"]; anchor: NotesAiPanelState["anchor"] }
      ) => {
        const context = override ?? (aiPanel && aiPanel.phase === "menu" ? aiPanel : null);
        if (!context) return;
        const { target, anchor } = context;
        const requestId = `notes-ai-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const label = aiActionLabel(action, locale);
        const prompt = buildNotesAiPrompt(action, target.text, locale, customPrompt || "");
        aiRequestRef.current = { requestId };
        setAiPanel({
          phase: "running",
          target,
          anchor,
          action,
          label,
          requestId,
          output: "",
          customPrompt,
        });
        try {
          const result = await notesAiAPI.send(requestId, [{ role: "user", content: prompt } as ChatWireMessage]);
          if (!result?.ok && aiRequestRef.current?.requestId === requestId) {
            aiRequestRef.current = null;
            setAiPanel((prev) =>
              prev && prev.phase !== "menu" && prev.requestId === requestId
                ? {
                    ...prev,
                    phase: "error",
                    error: result?.error || (locale === "en" ? "AI request failed" : "AI 请求失败"),
                    hint: result?.hint,
                  }
                : prev
            );
          }
        } catch (error) {
          if (aiRequestRef.current?.requestId === requestId) {
            aiRequestRef.current = null;
            setAiPanel((prev) =>
              prev && prev.phase !== "menu" && prev.requestId === requestId
                ? {
                    ...prev,
                    phase: "error",
                    error: error instanceof Error ? error.message : String(error),
                  }
                : prev
            );
          }
        }
      },
      [aiPanel, locale]
    );

    const stopAi = useCallback(() => {
      const panel = aiPanel;
      if (!panel || panel.phase === "menu") return;
      aiRequestRef.current = null;
      void notesAiAPI.abort(panel.requestId);
      if (panel.phase === "running") {
        if (panel.output.trim()) {
          setAiPanel({ ...panel, phase: "done" });
        } else {
          setAiPanel({
            ...panel,
            phase: "error",
            error: locale === "en" ? "Generation stopped" : "已停止生成",
          });
        }
      }
    }, [aiPanel, locale]);

    const closeAi = useCallback(() => {
      const panel = aiPanel;
      if (panel && panel.phase === "running") {
        aiRequestRef.current = null;
        void notesAiAPI.abort(panel.requestId);
      }
      setAiPanel(null);
      editor.tf.focus();
    }, [aiPanel, editor]);

    const applyAiResult = useCallback(
      (mode: "replace" | "insert" | "continue") => {
        const panel = aiPanel;
        if (!panel || panel.phase === "menu") return;
        const ok = applyNotesAiOutput(editor, panel.target, mode, panel.output);
        if (ok) {
          aiRequestRef.current = null;
          setAiPanel(null);
        }
      },
      [aiPanel, editor]
    );

    // Keep the editor theme class in sync without remounting the Plate store.
    useEffect(() => {
      const root = document.documentElement;
      const apply = () => root.dataset.plateTheme = theme;
      apply();
    }, [theme]);

    return (
      <Plate editor={editor} readOnly={!editable} onChange={handleChange}>
        <TooltipProvider delayDuration={300}>
          <SelectionToolbar>
            <TurnIntoToolbarButton />
            <ToolbarSeparator className="nt-plate-toolbar-sep" />
            <MarkToolbarButton nodeType={KEYS.bold} tooltip="加粗" aria-label="加粗">B</MarkToolbarButton>
            <MarkToolbarButton nodeType={KEYS.italic} tooltip="斜体" aria-label="斜体">I</MarkToolbarButton>
            <MarkToolbarButton nodeType={KEYS.underline} tooltip="下划线" aria-label="下划线">U</MarkToolbarButton>
            <MarkToolbarButton nodeType={KEYS.strikethrough} tooltip="删除线" aria-label="删除线">S</MarkToolbarButton>
            <MarkToolbarButton nodeType={KEYS.code} tooltip="行内代码" aria-label="行内代码">{"</>"}</MarkToolbarButton>
            <ToolbarSeparator className="nt-plate-toolbar-sep" />
            <BulletedListToolbarButton />
            <NumberedListToolbarButton />
            <TodoListToolbarButton />
            <OutdentToolbarButton />
            <IndentToolbarButton />
            <ToolbarSeparator className="nt-plate-toolbar-sep" />
            <LinkToolbarButton />
            <button
              type="button"
              className="nt-ai-trigger"
              aria-label={locale === "en" ? "AI writing assistant" : "AI 写作助手"}
              onMouseDown={(event) => event.preventDefault()}
              onClick={openAiMenu}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>AI</span>
            </button>
          </SelectionToolbar>
          {aiPanel ? (
            <NotesAiPanel
              state={aiPanel}
              locale={locale}
              onAction={(action, customPrompt) => void startAiAction(action, customPrompt)}
              onApply={applyAiResult}
              onStop={stopAi}
              onRetry={() => {
                if (aiPanel.phase !== "menu") {
                  void startAiAction(aiPanel.action, aiPanel.customPrompt, {
                    target: aiPanel.target,
                    anchor: aiPanel.anchor,
                  });
                }
              }}
              onClose={closeAi}
            />
          ) : null}
        <div
          className={cn("nt-editor nt-plate-editor", className)}
          data-testid="notes-plate-editor"
          onPasteCapture={handleFilesPaste}
          onDropCapture={handleFilesDrop}
          onDragOver={(event) => {
            if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
          }}
        >
          <PlateContent
            className="nt-plate-content"
            disableDefaultStyles
            placeholder="输入 / 唤起命令，或直接开始记录…"
            readOnly={!editable}
          />
        </div>
        </TooltipProvider>
      </Plate>
    );
  }
));

export default NotesPlateEditor;
