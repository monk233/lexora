import {
  forwardRef,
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
import type { Value } from "platejs";
import { KEYS } from "platejs";
import { MarkdownPlugin } from "@platejs/markdown";
import {
  createPlateEditor,
  Plate,
  PlateContent,
  type PlateEditor,
  useEditorRef,
  usePlateEditor,
} from "platejs/react";

import { cn } from "@/lib/utils";
import { NOTES_PLATE_PLUGINS } from "@/components/notes/plate-kit";
import { normalizePlateMediaValue } from "@/components/notes/plateMediaMarkdown";
import { insertMediaFiles } from "@/components/notes/plateMediaInsert";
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

let markdownHelper: PlateEditor | null = null;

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

function getMarkdownHelper(): PlateEditor {
  if (!markdownHelper) {
    markdownHelper = createPlateEditor({ plugins: NOTES_PLATE_PLUGINS });
  }
  return markdownHelper;
}

export function deserializeNoteMarkdown(markdown: string): Value {
  const normalized = (markdown || "").replace(/^\+-\s+/gm, "- ");
  try {
    const value = normalizePlateMediaValue(
      getMarkdownHelper().getApi(MarkdownPlugin).markdown.deserialize(normalized)
    );
    return value.length ? value : [{ type: KEYS.p, children: [{ text: "" }] }];
  } catch (error) {
    console.warn("[notes] markdown parse failed", error);
    return [{ type: KEYS.p, children: [{ text: markdown || "" }] }];
  }
}

export function serializeNoteValue(editor: PlateEditor): string {
  if (!editor.children?.length) return "";
  const markdown = editor.getApi(MarkdownPlugin).markdown.serialize();
  return markdown === "\u200b" ? "" : markdown;
}

export const NotesPlateEditor = forwardRef<NotesPlateEditorHandle, NotesPlateEditorProps>(
  function NotesPlateEditor({ initialMarkdown, editable = true, theme = "light", className, onChange }, ref) {
    const initialValue = useRef<Value | null>(null);
    if (!initialValue.current) initialValue.current = deserializeNoteMarkdown(initialMarkdown);
    const editor = usePlateEditor({ plugins: NOTES_PLATE_PLUGINS, value: initialValue.current });
    const suppressChange = useRef(false);

    useImperativeHandle(
      ref,
      () => ({
        getMarkdown: () => serializeNoteValue(editor),
        setMarkdown: (markdown: string) => {
          suppressChange.current = true;
          try {
            const nextValue = deserializeNoteMarkdown(markdown);
            (window as unknown as Record<string, unknown>).__plateLastDeserialized = nextValue;
            editor.tf.setValue(nextValue);
          } finally {
            suppressChange.current = false;
          }
        },
        getValue: () => editor.children,
        focus: () => editor.tf.focus(),
      }),
      [editor]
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
          </SelectionToolbar>
        </TooltipProvider>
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
      </Plate>
    );
  }
);

export default NotesPlateEditor;
