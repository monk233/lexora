import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { KEYS, type Value } from "platejs";
import { AIChatPlugin } from "@platejs/ai/react";
import { BlockSelectionPlugin } from "@platejs/selection/react";
import { BlockPlaceholderPlugin, Plate, usePlateEditor } from "platejs/react";

import { cn } from "@/lib/utils";
import "@/styles/plate-shell.css";
import { NOTES_PLATE_PLUGINS } from "@/components/notes/plate-kit";
import { deserializeNoteMarkdown, serializeNoteValue } from "@/components/notes/plateMarkdown";
import { insertMediaFiles } from "@/components/notes/plateMediaInsert";
import { normalizeNotesAiSkills, type NotesAiSkill } from "@/lib/notes/aiSkills";
import { NotesAiSkillsProvider } from "@/lib/notes/notesAiSkillsContext";
import { NotesSelectionToolbarProvider } from "@/lib/notes/notesSelectionToolbarContext";
import { NotesListDefaultsProvider } from "@/lib/notes/notesListDefaultsContext";
import { NotesBaseFontSizeProvider } from "@/lib/notes/notesFontSizeContext";
import type { NotesListDefaults } from "@/lib/notes/listDefaults";
import { NotesSlashTools } from "@/components/notes/NotesSlashTools";
import { setNotesAiSkillRun } from "@/lib/notes/aiSkillRun";
import {
  normalizeNotesSelectionToolbar,
  type NotesSelectionToolbarId,
} from "@/lib/notes/selectionToolbar";
import {
  normalizeNotesSlashCommands,
  NotesSlashCommandsProvider,
} from "@/lib/notes/notesSlashCommandsContext";
import type { NotesSlashCommandId } from "@/lib/notes/slashCommands";
import { addCrashBreadcrumb } from "@/lib/crashLog";
import { Editor } from "@/registry/ui/editor";
import { AILoadingBar } from "@/registry/ui/ai-menu";
import { TooltipProvider } from "@/registry/ui/tooltip";
import { useI18n } from "@/lib/i18n";

export interface NotesPlateEditorHandle {
  getMarkdown(): string;
  /** Cheap value snapshot for asynchronous serialization. */
  getSaveValue(): Value;
  setMarkdown(markdown: string): void;
  /** Restore a captured value directly (no Markdown round-trip). */
  setValue(value: Value): void;
  /** Insert dropped files as media nodes into the current note. */
  insertFiles(files: File[]): Promise<void>;
  getValue(): Value;
  focus(): void;
}

export interface NotesPlateEditorProps {
  initialMarkdown: string;
  editable?: boolean;
  theme?: "light" | "dark";
  locale?: "zh" | "en";
  aiSkills?: NotesAiSkill[];
  selectionToolbar?: NotesSelectionToolbarId[];
  slashCommands?: NotesSlashCommandId[];
  listDefaults?: Partial<NotesListDefaults> | null;
  baseFontSize?: number;
  className?: string;
  onChange?: () => void;
}

/** True while the document still contains transient AI preview nodes or
 * pending inline edit suggestions (red/green diff) that must not autosave. */
function hasPendingAiDraft(nodes: unknown[]): boolean {
  return nodes.some((raw) => {
    if (!raw || typeof raw !== "object") return false;
    const node = raw as { type?: string; ai?: boolean; children?: unknown[] };
    if (node.type === "aiChat" || node.type === "ai_chat" || node.ai === true) return true;
    if (Object.keys(raw).some((key) => key.startsWith("suggestion_"))) return true;
    return Array.isArray(node.children) ? hasPendingAiDraft(node.children) : false;
  });
}

/** Clone a document with transient AI edit suggestions resolved back to the
 * original user text: drop green insert suggestions and strip suggestion marks
 * from the red originals. Used only when a debounced save fires mid-review. */
function originalChildrenWithoutAiDraft(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map((entry) => originalChildrenWithoutAiDraft(entry))
      .filter((entry) => entry !== null);
  }
  if (!value || typeof value !== "object") return value;
  const node = value as Record<string, unknown>;
  if (typeof node.text === "string") {
    const suggestionKeys = Object.keys(node).filter((key) =>
      key.startsWith("suggestion")
    );
    const isInserted = suggestionKeys.some((key) => {
      const mark = node[key] as { type?: string } | undefined;
      return mark?.type === "insert";
    });
    if (isInserted) return null;
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(node)) {
      if (key.startsWith("suggestion")) continue;
      copy[key] = node[key];
    }
    return copy;
  }
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(node)) {
    if (key.startsWith("suggestion")) continue;
    copy[key] = node[key];
  }
  if (Array.isArray(node.children)) {
    const children = originalChildrenWithoutAiDraft(node.children) as unknown[];
    copy.children = children.length ? children : [{ text: "" }];
  }
  return copy;
}

/**
 * Lexora quick-notes mount for the official Plate Playground editor stack:
 * EditorKit (fixed + floating toolbars, slash command/combobox, block menu,
 * drag-and-drop, tables, media, AIKit, …) renders through the upstream copied
 * components. Only note load/save and Lexora's data-URL media paste/drop
 * bridge live here.
 */
export const NotesPlateEditor = memo(forwardRef<NotesPlateEditorHandle, NotesPlateEditorProps>(
function NotesPlateEditor({ initialMarkdown, editable = true, aiSkills, selectionToolbar, slashCommands, listDefaults, baseFontSize, className, onChange }, ref) {
    const { t } = useI18n();
    const initialValue = useRef<Value | null>(null);
    if (!initialValue.current) initialValue.current = deserializeNoteMarkdown(initialMarkdown);
    const editor = usePlateEditor({ plugins: NOTES_PLATE_PLUGINS, value: initialValue.current });
    // Slate keeps the same `children` reference for selection-only changes.
    // Plate still runs onChange for those; remember the last handled value so
    // clicks / arrow keys never look like document edits (which used to
    // serialize and save the whole note after every caret move).
    const handledValueRef = useRef<Value>(editor.children);

    useEffect(() => {
      try {
        editor.setOption(BlockPlaceholderPlugin, "placeholders", {
          [KEYS.p]: t("notes.editor.blockPlaceholder"),
        });
      } catch {
        /* placeholder plugin may not be mounted yet */
      }
    }, [editor, t]);

    // Plate reports document swaps through React `onChange` one commit later.
    // Suppress those changes through the current macrotask so switching notes
    // never schedules a bogus autosave.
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
      () => {
        const replaceDocument = (nextValue: Value) => {
          suppressChangeBriefly();
          try {
            const chat = editor.getOption(AIChatPlugin, "chat") as
              | { status?: string }
              | undefined;
            const aiStatus = chat?.status;
            if (aiStatus === "streaming" || aiStatus === "submitted") {
              addCrashBreadcrumb("notes.switch.cancelAi", { aiStatus });
            }
            try {
              // Switching notes must abort an in-flight AI stream and clear
              // its preview/anchor state; otherwise the next chunk would run
              // against the new document with the old _blockPath.
              editor.getApi(AIChatPlugin).aiChat.stop();
              editor
                .getApi(AIChatPlugin)
                .aiChat.hide({ undo: false, focus: false });
            } catch {
              /* AI plugin state may not be initialized yet */
            }
            setNotesAiSkillRun(null);
            // Direct children swap avoids setValue's per-block operations and
            // the list plugin's O(n²) adjacent-path error serialization on
            // note switches. History belongs to the previous note; reset it.
            const mutable = editor as unknown as { children: Value };
            mutable.children = nextValue;
            handledValueRef.current = nextValue;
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
            console.warn("[notes] replace document failed", error);
          }
        };

        const pendingOriginalValue = (): Value => {
          if (!hasPendingAiDraft(editor.children as unknown[])) return editor.children;
          // A save timer scheduled just before suggestions appeared must not
          // write the red/green draft into the note. Project the original text
          // instead of the live suggestion tree.
          return originalChildrenWithoutAiDraft(editor.children as unknown[]) as Value;
        };

        return {
          getMarkdown: () => {
            const value = pendingOriginalValue();
            if (value === editor.children) return serializeNoteValue(editor);
            const live = editor.children;
            const mutable = editor as unknown as { children: Value };
            mutable.children = value;
            try {
              return serializeNoteValue(editor);
            } finally {
              mutable.children = live;
            }
          },
          getSaveValue: pendingOriginalValue,
          setMarkdown: (markdown: string) => replaceDocument(deserializeNoteMarkdown(markdown)),
          setValue: (value: Value) => replaceDocument(value),
          insertFiles: (files: File[]) => insertMediaFiles(editor, files),
          getValue: () => editor.children,
          focus: () => editor.tf.focus(),
        };
      },
      [editor, suppressChangeBriefly]
    );

    const postAiCheck = useRef<number | null>(null);
    const schedulePostAiCheck = useCallback(() => {
      if (postAiCheck.current !== null) window.clearTimeout(postAiCheck.current);
      postAiCheck.current = window.setTimeout(() => {
        postAiCheck.current = null;
        if (!editable) return;
        if (editor.getOption(AIChatPlugin, "streaming")) return;
        if (hasPendingAiDraft(editor.children as unknown[])) return;
        onChange?.();
      }, 0);
    }, [editable, editor, onChange]);

    useEffect(
      () => () => {
        if (postAiCheck.current !== null) window.clearTimeout(postAiCheck.current);
      },
      []
    );

    const emptyMarkCleanupTimer = useRef<number | null>(null);
    const clearEmptyBlockMarks = useCallback(() => {
      const markKeys = [
        KEYS.fontSize,
        KEYS.color,
        KEYS.backgroundColor,
        KEYS.bold,
        KEYS.italic,
        KEYS.underline,
        KEYS.strikethrough,
        KEYS.code,
      ];
      const textPaths: number[][] = [];
      editor.children.forEach((raw, blockIndex) => {
        const block = raw as { type?: string; listStyleType?: string; children?: unknown[] };
        if (!block || block.type !== KEYS.p || block.listStyleType) return;
        if (editor.api.string([blockIndex]).replace(/[\u200b\ufeff]/g, "") !== "") return;
        if (!Array.isArray(block.children)) return;
        block.children.forEach((rawChild, childIndex) => {
          if (!rawChild || typeof rawChild !== "object" || !("text" in rawChild)) return;
          const leaf = rawChild as Record<string, unknown>;
          if (markKeys.some((key) => leaf[key] !== undefined)) {
            textPaths.push([blockIndex, childIndex]);
          }
        });
      });
      if (!textPaths.length) return;
      editor.tf.withoutNormalizing(() => {
        for (const path of textPaths) {
          try {
            editor.tf.unsetNodes(markKeys, { at: path });
          } catch {
            // The block may have been replaced by a concurrent operation.
          }
        }
      });
    }, [editor]);
    const scheduleEmptyBlockCleanup = useCallback(() => {
      if (emptyMarkCleanupTimer.current !== null) return;
      emptyMarkCleanupTimer.current = window.setTimeout(() => {
        emptyMarkCleanupTimer.current = null;
        clearEmptyBlockMarks();
      }, 0);
    }, [clearEmptyBlockMarks]);
    useEffect(
      () => () => {
        if (emptyMarkCleanupTimer.current !== null) {
          window.clearTimeout(emptyMarkCleanupTimer.current);
          emptyMarkCleanupTimer.current = null;
        }
      },
      []
    );

    const handleChange = useCallback(() => {
      if (suppressChange.current) {
        // Document swaps and the first mount commit are not user edits; keep
        // the snapshot in sync so the next selection change is ignored too.
        handledValueRef.current = editor.children;
        return;
      }
      if (editor.children === handledValueRef.current) return;
      handledValueRef.current = editor.children;
      scheduleEmptyBlockCleanup();
      const streaming = !!editor.getOption(AIChatPlugin, "streaming");
      const saving = typeof editor.api.isSaving === "function" ? editor.api.isSaving() : true;
      if (streaming || !saving) {
        schedulePostAiCheck();
        return;
      }
      // Inline AI edit suggestions are live only until Accept/Discard; never
      // autosave their red/green draft text into the Markdown note.
      if (hasPendingAiDraft(editor.children as unknown[])) {
        schedulePostAiCheck();
        return;
      }
      onChange?.();
    }, [editor, onChange, schedulePostAiCheck, scheduleEmptyBlockCleanup]);

    // A selected image is a void block, so Enter has no text point to split.
    // Insert a fresh paragraph right after it and put the caret there so the
    // user can keep typing without leaving the keyboard.
    const handleEditorKeyDownCapture = useCallback(
      (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (!editable || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest("input, textarea, select")) return;
        const selection = editor.selection;
        if (!selection) return;
        let imageEntry: [unknown, number[]] | undefined;
        try {
          imageEntry = editor.api.above({
            at: selection,
            match: (node) => (node as { type?: string })?.type === KEYS.img,
          }) as [unknown, number[]] | undefined;
        } catch {
          return;
        }
        if (!imageEntry) return;
        event.preventDefault();
        event.stopPropagation();
        const imagePath = imageEntry[1];
        const nextPath = [...imagePath.slice(0, -1), imagePath[imagePath.length - 1] + 1];
        try {
          const paragraph = editor.api.create.block({ type: KEYS.p, children: [{ text: "" }] });
          editor.tf.insertNodes(paragraph, { at: nextPath, select: true });
          const caret = editor.api.end(nextPath);
          if (caret) editor.tf.select(caret);
          editor.tf.focus();
        } catch (error) {
          addCrashBreadcrumb("notes.editor.enterAfterImageError", { message: String(error) });
        }
      },
      [editable, editor]
    );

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

    // WebView2 disables its native context menu for the notes window, and in
    // that state does not deliver a DOM contextmenu event. Recreate one from
    // the right-button pointer sequence so the existing Radix/Plate custom
    // menu still opens (without opening a native menu).
    const pendingContextPointerRef = useRef<{
      target: Element;
      seen: boolean;
      x: number;
      y: number;
      screenX: number;
      screenY: number;
    } | null>(null);

    useEffect(() => {
      const markSeen = () => {
        if (pendingContextPointerRef.current) {
          pendingContextPointerRef.current.seen = true;
        }
      };
      window.addEventListener("contextmenu", markSeen, true);
      return () => window.removeEventListener("contextmenu", markSeen, true);
    }, []);

    const handleContextPointerDownCapture = useCallback(
      (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.button !== 2) return;
        const target = event.target as Element | null;
        if (!target || typeof target.closest !== "function") return;
        const root = event.currentTarget;
        const menuTarget = target.closest(".slate-editor")
          ? target
          : root.querySelector(".w-full");
        if (!menuTarget) return;
        pendingContextPointerRef.current = {
          target: menuTarget,
          seen: false,
          x: event.clientX,
          y: event.clientY,
          screenX: event.screenX,
          screenY: event.screenY,
        };
      },
      []
    );

    const handleContextPointerUpCapture = useCallback(
      (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.button !== 2) return;
        const pending = pendingContextPointerRef.current;
        if (!pending) return;
        window.setTimeout(() => {
          if (pendingContextPointerRef.current === pending) {
            pendingContextPointerRef.current = null;
          }
          if (pending.seen) return;
          if (!(pending.target instanceof Element) || !pending.target.isConnected) return;
          pending.target.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              view: window,
              button: 2,
              buttons: 0,
              clientX: pending.x,
              clientY: pending.y,
              screenX: pending.screenX,
              screenY: pending.screenY,
            })
          );
        }, 0);
      },
      []
    );

    const handleContextMenuCapture = useCallback(
      (event: ReactMouseEvent<HTMLDivElement>) => {
        const native = event.nativeEvent as MouseEvent & {
          __notesContextReplay?: boolean;
        };
        if (native.__notesContextReplay) return;
        event.preventDefault();
        const target = event.target as Element | null;
        if (!target || typeof target.closest !== "function") return;
        const root = event.currentTarget;
        const editable = root.querySelector<HTMLElement>(".slate-editor");
        if (!editable || !target.closest(".slate-editor")) return;
        // Plate's BlockSelectionPlugin stops contextmenu propagation when the
        // editor has focus but the right-clicked block is not yet selected.
        // Replay the event on the editor surface so the Radix trigger opens
        // our custom menu instead of being swallowed.
        event.stopPropagation();
        const blockElement = target.closest<HTMLElement>(
          '[data-slate-node="element"][data-block-id]'
        );
        const blockId = blockElement?.getAttribute("data-block-id");
        if (blockId && !editor.api.isExpanded()) {
          try {
            editor.getApi(BlockSelectionPlugin).blockSelection.set(blockId);
          } catch {
            // Keep the current selection if the block cannot be selected.
          }
        }
        const replay = new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          view: window,
          button: 2,
          buttons: 0,
          clientX: event.clientX,
          clientY: event.clientY,
          screenX: event.screenX,
          screenY: event.screenY,
        });
        (replay as MouseEvent & { __notesContextReplay?: boolean }).__notesContextReplay = true;
        // Dispatching inside React's capture handler can be swallowed by the
        // event system's re-entrancy guard; replay in the next task instead.
        window.setTimeout(() => {
          if (editable.isConnected) editable.dispatchEvent(replay);
        }, 0);
      },
      [editor]
    );

    const skills = normalizeNotesAiSkills(aiSkills);
  const toolbarItems = normalizeNotesSelectionToolbar(selectionToolbar);
    const slashCommandItems = normalizeNotesSlashCommands(slashCommands);

    return (
      <NotesSlashCommandsProvider value={slashCommandItems}>
      <NotesAiSkillsProvider value={skills}>
      <NotesListDefaultsProvider value={listDefaults}>
      <NotesBaseFontSizeProvider value={baseFontSize ?? 16}>
      <NotesSelectionToolbarProvider value={toolbarItems}>
      <Plate editor={editor} readOnly={!editable} onChange={handleChange}>
        <TooltipProvider delayDuration={300}>
          <div
            className={cn("nt-editor nt-plate-editor", className)}
            data-testid="notes-plate-editor"
            onPasteCapture={handleFilesPaste}
            onKeyDownCapture={handleEditorKeyDownCapture}
            onPointerDownCapture={handleContextPointerDownCapture}
            onPointerUpCapture={handleContextPointerUpCapture}
            onContextMenuCapture={handleContextMenuCapture}
            onContextMenu={(event) => event.preventDefault()}
          >
            <Editor
              variant="none"
              className="nt-plate-content"
              disableDefaultStyles
              placeholder={t("notes.editor.placeholder")}
              readOnly={!editable}
            />
            <div
              id="nt-ai-inline-layer"
              className="nt-ai-inline-layer"
              data-testid="ai-inline-layer"
            />
            {/* afterContainer slots only render in PlateContainer; our notes
                wrapper supplies its own scroller/container, so mount the
                official AI status bar here inside the Plate context. */}
            <AILoadingBar />
            <NotesSlashTools />
          </div>
        </TooltipProvider>
      </Plate>
      </NotesSelectionToolbarProvider>
      </NotesBaseFontSizeProvider>
      </NotesListDefaultsProvider>
      </NotesAiSkillsProvider>
      </NotesSlashCommandsProvider>
    );
  }
), (previous, next) =>
  // `initialMarkdown` only seeds the editor on mount; note switches replace the
  // document imperatively (setMarkdown / setValue), so parent ref churn in this
  // prop must not re-render the whole editor with the previous note still shown.
  previous.aiSkills === next.aiSkills &&
  previous.theme === next.theme &&
  previous.locale === next.locale &&
  previous.editable === next.editable &&
  previous.className === next.className &&
  previous.onChange === next.onChange &&
  previous.listDefaults?.ordered === next.listDefaults?.ordered &&
  previous.listDefaults?.unordered === next.listDefaults?.unordered &&
  previous.baseFontSize === next.baseFontSize &&
  (previous.selectionToolbar || []).join("|") === (next.selectionToolbar || []).join("|") &&
  (previous.slashCommands || []).join("|") === (next.slashCommands || []).join("|")
);

export default NotesPlateEditor;
