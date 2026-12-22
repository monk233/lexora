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
import { AIChatPlugin } from "@platejs/ai/react";
import { Sparkles } from "lucide-react";

import { cn } from "@/lib/utils";
import { NOTES_PLATE_PLUGINS } from "@/components/notes/plate-kit";
import { deserializeNoteMarkdown, serializeNoteValue } from "@/components/notes/plateMarkdown";
import { insertMediaFiles } from "@/components/notes/plateMediaInsert";
import { IndentToolbarButton, OutdentToolbarButton } from "@/registry/ui/indent-toolbar-button";
import { LinkToolbarButton } from "@/registry/ui/link-toolbar-button";
import {
  BulletedListToolbarButton,
  NumberedListToolbarButton,
  TodoListToolbarButton,
} from "@/registry/ui/list-toolbar-button";
import { MarkToolbarButton } from "@/registry/ui/mark-toolbar-button";
import { Toolbar, ToolbarSeparator } from "@/registry/ui/toolbar";
import { TooltipProvider } from "@/registry/ui/tooltip";
import { TurnIntoToolbarButton } from "@/registry/ui/turn-into-toolbar-button";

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
  function NotesPlateEditor({ initialMarkdown, editable = true, locale = "zh", className, onChange }, ref) {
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
            // makes note switching cheap. History is explicitly reset below.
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

    const postAiCheck = useRef<number | null>(null);
    const schedulePostAiCheck = useCallback(() => {
      if (postAiCheck.current !== null) window.clearTimeout(postAiCheck.current);
      postAiCheck.current = window.setTimeout(() => {
        postAiCheck.current = null;
        if (!editable) return;
        if (editor.getOption(AIChatPlugin, "streaming")) return;
        const hasAiDraft = (nodes: unknown[]): boolean =>
          nodes.some((raw) => {
            if (!raw || typeof raw !== "object") return false;
            const node = raw as { type?: string; ai?: boolean; children?: unknown[] };
            if (node.type === "aiChat" || node.type === "ai_chat" || node.ai === true) return true;
            return Array.isArray(node.children) ? hasAiDraft(node.children) : false;
          });
        if (hasAiDraft(editor.children as unknown[])) return;
        onChange?.();
      }, 0);
    }, [editable, editor, onChange]);

    useEffect(
      () => () => {
        if (postAiCheck.current !== null) window.clearTimeout(postAiCheck.current);
      },
      []
    );

    const handleChange = useCallback(() => {
      if (suppressChange.current) return;
      // Plate AIKit streams/accepts drafts inside `withoutSaving`. Do not
      // autosave draft AI marks, but once an accept/discard operation removes
      // those artifacts (still flagged non-saving), persist the final document.
      const streaming = !!editor.getOption(AIChatPlugin, "streaming");
      const saving = typeof editor.api.isSaving === "function" ? editor.api.isSaving() : true;
      if (streaming || !saving) {
        schedulePostAiCheck();
        return;
      }
      onChange?.();
    }, [editor, onChange, schedulePostAiCheck]);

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

    const showAiMenu = useCallback(() => {
      if (!editable) return;
      editor.getApi(AIChatPlugin).aiChat.show();
    }, [editor, editable]);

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
              onClick={showAiMenu}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>AI</span>
            </button>
          </SelectionToolbar>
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
