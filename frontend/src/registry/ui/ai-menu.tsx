// @ts-nocheck
'use client';

import {
  AIChatPlugin,
  AIPlugin,
  insertBelowGenerate,
  useEditorChat,
  useLastAssistantMessage,
} from '@platejs/ai/react';
import { getTransientCommentKey } from '@platejs/comment';
import { BlockSelectionPlugin, useIsSelecting } from '@platejs/selection/react';
import { getTransientSuggestionKey } from '@platejs/suggestion';
import { Command as CommandPrimitive } from 'cmdk';
import {
  Album,
  BadgeHelp,
  BookOpenCheck,
  Check,
  CornerUpLeft,
  FeatherIcon,
  ListEnd,
  ListMinus,
  ListPlus,
  Loader2Icon,
  MoreHorizontal,
  PauseIcon,
  PenLine,
  SmileIcon,
  Wand,
  X,
} from 'lucide-react';
import {
  isHotkey,
  KEYS,
  NodeApi,
  type NodeEntry,
  type SlateEditor,
  TextApi,
} from 'platejs';
import {
  type PlateEditor,
  useEditorPlugin,
  useEditorRef,
  useFocusedLast,
  useHotkeys,
  usePluginOption,
} from 'platejs/react';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { commentPlugin } from '@/registry/components/editor/plugins/comment-kit';
import { Button } from '@/registry/ui/button';
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
} from '@/registry/ui/command';
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@/registry/ui/popover';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { useNotesAiSkills } from '@/lib/notes/notesAiSkillsContext';
import { getNotesAiSkillName, getNotesAiSkillPrompt } from '@/lib/notes/aiSkills';
import { setNotesAiSkillRun, useNotesAiSkillRun } from '@/lib/notes/aiSkillRun';
import { addCrashBreadcrumb } from '@/lib/crashLog';

import { AIChatEditor } from './ai-chat-editor';
import {
  acceptLexoraEditSuggestions,
  discardLexoraEditSuggestions,
} from '@/registry/components/editor/plugins/applyLexoraEditSuggestions';

type AIAnchorRect = { x: number; y: number; width: number; height: number };

function getAIAnchorRect(editor: any, fallback?: HTMLElement | null): AIAnchorRect {
  try {
    const slateSelection = editor?.selection;
    if (slateSelection) {
      const range = editor.api.toDOMRange(slateSelection);
      if (range) {
        const rects = Array.from(range.getClientRects()).filter(
          (rect: DOMRect) => rect.height > 0
        ) as DOMRect[];
        const isExpanded =
          !!slateSelection.anchor &&
          !!slateSelection.focus &&
          (slateSelection.anchor.offset !== slateSelection.focus.offset ||
            slateSelection.anchor.path?.join(',') !== slateSelection.focus.path?.join(','));
        const rect = isExpanded
          ? range.getBoundingClientRect()
          : rects[0] ?? range.getBoundingClientRect();
        if (rect && rect.height > 0) {
          return { x: rect.left, y: rect.top, width: Math.max(0, rect.width), height: rect.height };
        }
      }
    }
  } catch {
    /* fall back to the block DOM rect */
  }
  const rect = fallback?.getBoundingClientRect();
  if (rect && rect.height > 0) {
    return { x: rect.left, y: rect.top, width: 0, height: rect.height };
  }
  return {
    x: typeof window === 'undefined' ? 0 : window.innerWidth / 2,
    y: typeof window === 'undefined' ? 0 : window.innerHeight / 2,
    width: 0,
    height: 0,
  };
}

/** The caret/selection rect currently active in the editor. */
function getCurrentSelectionAnchor(editor: any): AIAnchorRect | null {
  try {
    const slateSelection = editor?.selection;
    if (!slateSelection) return null;
    const range = editor.api.toDOMRange(slateSelection);
    if (!range) return null;
    const isExpanded =
      !!slateSelection.anchor &&
      !!slateSelection.focus &&
      (slateSelection.anchor.offset !== slateSelection.focus.offset ||
        slateSelection.anchor.path?.join(',') !== slateSelection.focus.path?.join(','));
    if (isExpanded) {
      const rect = range.getBoundingClientRect();
      if (rect && rect.height > 0) {
        return { x: rect.left, y: rect.top, width: Math.max(0, rect.width), height: rect.height };
      }
    }
    return getAIAnchorRect(editor);
  } catch {
    return null;
  }
}

/** End of an inline AI preview (the generated purple content). */
function getGeneratedEndAnchor(): AIAnchorRect | null {
  try {
    const root = document.querySelector('.nt-plate-content');
    if (!root) return null;
    const leaves = Array.from(
      root.querySelectorAll(
        '.slate-ai, [class*="bg-purple-50"], [class*="bg-purple-100"]'
      )
    ).filter((node): node is HTMLElement => node instanceof HTMLElement);
    const rects: DOMRect[] = [];
    for (const leaf of leaves) {
      if (!(leaf.textContent || '').trim()) continue;
      const clientRects = Array.from(leaf.getClientRects());
      if (clientRects.length) rects.push(...clientRects);
      else rects.push(leaf.getBoundingClientRect());
    }
    if (!rects.length) return null;
    const right = Math.max(...rects.map((rect) => rect.right));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    return {
      x: right,
      y: bottom,
      width: 0,
      height: 0,
    };
  } catch {
    return null;
  }
}

/** End of Plate's inline red/green edit suggestions (toolName=edit). */
function getSuggestionEndAnchor(): AIAnchorRect | null {
  try {
    const root = document.querySelector('.nt-plate-content');
    if (!root) return null;
    const leaves = Array.from(
      root.querySelectorAll(
        '.slate-suggestion, [class*="bg-emerald-100"], [class*="bg-red-100"]'
      )
    ).filter((node): node is HTMLElement => node instanceof HTMLElement);
    let left = Number.POSITIVE_INFINITY;
    let bottom = 0;
    for (const leaf of leaves) {
      if (!(leaf.textContent || '').trim()) continue;
      const clientRects = Array.from(leaf.getClientRects());
      const rects = clientRects.length ? clientRects : [leaf.getBoundingClientRect()];
      for (const rect of rects) {
        if (rect && rect.height > 0) {
          left = Math.min(left, rect.left);
          bottom = Math.max(bottom, rect.bottom);
        }
      }
    }
    if (!Number.isFinite(left) || bottom <= 0) return null;
    return {
      x: left,
      y: bottom,
      width: 0,
      height: 0,
    };
  } catch {
    return null;
  }
}

/** Confirmation anchor for manual Ask AI: follow the live cursor or the end
 * of the generated inline content instead of staying at the old selection. */
function getManualConfirmationAnchor(editor: any): AIAnchorRect {
  const suggestion = getSuggestionEndAnchor();
  if (suggestion) return suggestion;
  const selection = getCurrentSelectionAnchor(editor);
  const slateSelection = editor?.selection;
  const isExpanded =
    !!slateSelection?.anchor &&
    !!slateSelection?.focus &&
    (slateSelection.anchor.offset !== slateSelection.focus.offset ||
      slateSelection.anchor.path?.join(',') !== slateSelection.focus.path?.join(','));
  if (isExpanded && selection) return selection;
  return getGeneratedEndAnchor() ?? selection ?? getAIAnchorRect(editor);
}

/** Non-overlay footer position: a dedicated strip below the shortened editor
 * viewport, inside the notes column. Never covers note text or window edge. */
function getDockedConfirmationAnchor(editor: any): AIAnchorRect {
  const main = document.querySelector<HTMLElement>('.nt-main');
  const wrap = document.querySelector<HTMLElement>('.nt-editor-wrap');
  if (!main || !wrap) return getManualConfirmationAnchor(editor);
  const mainRect = main.getBoundingClientRect();
  const wrapRect = wrap.getBoundingClientRect();
  const suggestion = getSuggestionEndAnchor();
  const selection = getCurrentSelectionAnchor(editor);
  const preferredX = suggestion?.x ?? selection?.x ?? wrapRect.left + 32;
  const leftLimit = mainRect.left + 24;
  const x = Math.min(
    Math.max(leftLimit, preferredX),
    Math.max(leftLimit, mainRect.right - 252)
  );
  return {
    x,
    y: wrapRect.bottom + 8,
    width: 0,
    height: 0,
  };
}

/** Block element that owns the active inline suggestions (edit mode). */
function getAiSuggestionBlock(): HTMLElement | null {
  const root = document.querySelector<HTMLElement>('.nt-plate-content');
  if (!root) return null;
  const leaves = Array.from(
    root.querySelectorAll<HTMLElement>(
      '.slate-suggestion, [class*="bg-emerald-100"], [class*="bg-red-100"]'
    )
  );
  for (let index = leaves.length - 1; index >= 0; index--) {
    const leaf = leaves[index];
    if (!(leaf.textContent || '').trim()) continue;
    const block = leaf.closest<HTMLElement>('[data-slate-node="element"]');
    if (block) return block;
  }
  return null;
}

/** Block element for the current selection/caret; fallback to a suggestion
 * block or the last top-level block. */
function getAiCurrentBlock(editor: any): HTMLElement | null {
  const root = document.querySelector<HTMLElement>('.nt-plate-content');
  if (!root) return null;
  try {
    const blockEntry = editor.api.block({
      at: editor.selection ?? undefined,
    });
    if (blockEntry) {
      const dom = editor.api.toDOMNode(blockEntry[0]) as HTMLElement | null;
      if (dom && root.contains(dom)) return dom;
    }
  } catch {
    /* fall through */
  }
  const suggestionBlock = getAiSuggestionBlock();
  if (suggestionBlock) return suggestionBlock;
  const selection = window.getSelection();
  const node = selection?.anchorNode;
  if (node && root.contains(node)) {
    const element =
      node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
    const block = element?.closest<HTMLElement>('[data-slate-node="element"]');
    if (block && root.contains(block)) return block;
  }
  const blocks = root.querySelectorAll<HTMLElement>(
    '[data-slate-node="element"].slate-p, [data-slate-node="element"].slate-h1, [data-slate-node="element"].slate-h2, [data-slate-node="element"].slate-h3'
  );
  return blocks.length ? blocks[blocks.length - 1] : null;
}

type InlineAiReservation = {
  el: HTMLElement;
  editor: HTMLElement | null;
  marginBottom: string;
  paddingBottom: string;
  baseMargin: number;
  basePad: number;
};

function restoreAiInlineReservation(
  reservation: InlineAiReservation | null
): void {
  if (!reservation) return;
  reservation.el.style.marginBottom = reservation.marginBottom;
  if (reservation.editor) {
    reservation.editor.style.paddingBottom = reservation.paddingBottom;
  }
}

export function AIMenu() {
  const { api, editor } = useEditorPlugin(AIChatPlugin);
  const { t } = useI18n();
  const mode = usePluginOption(AIChatPlugin, 'mode');
  const toolName = usePluginOption(AIChatPlugin, 'toolName');

  const skillRun = useNotesAiSkillRun();
  const isSelecting = useIsSelecting();
  const isFocusedLast = useFocusedLast();
  const open = usePluginOption(AIChatPlugin, 'open') && isFocusedLast;
  const [value, setValue] = React.useState('');

  const [input, setInput] = React.useState('');

  const chat = usePluginOption(AIChatPlugin, 'chat');
  const skills = useNotesAiSkills();
  const [dockEl, setDockEl] = React.useState<HTMLElement | null>(null);
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [panelPosition, setPanelPosition] = React.useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const panelRef = React.useRef<HTMLDivElement | null>(null);
  const targetBlockRef = React.useRef<HTMLElement | null>(null);
  const reservationRef = React.useRef<InlineAiReservation | null>(null);
  React.useEffect(() => {
    setDockEl(document.getElementById('nt-ai-inline-layer'));
  }, []);

  const { messages, status } = chat;
  const [anchorRect, setAnchorRect] = React.useState<AIAnchorRect | null>(null);
  const virtualAnchorRef = React.useMemo(
    () => ({
      current: anchorRect
        ? {
            getBoundingClientRect: () => {
              const viewportWidth =
                typeof window !== 'undefined' ? window.innerWidth : 1200;
              const x = Math.min(
                Math.max(12, anchorRect.x),
                Math.max(12, viewportWidth - 252)
              );
              return {
                x,
                y: anchorRect.y,
                left: x,
                top: anchorRect.y,
                right: x + anchorRect.width,
                bottom: anchorRect.y + anchorRect.height,
                width: anchorRect.width,
                height: anchorRect.height,
                toJSON: () => ({ ...anchorRect, x }),
              };
            },
          }
        : null,
    }),
    [anchorRect]
  );

  const content = useLastAssistantMessage()?.parts.find(
    (part) => part.type === 'text'
  )?.text;
  const isLoading = status === 'streaming' || status === 'submitted';
  const isEditConfirmation =
    open &&
    !isLoading &&
    mode === 'chat' &&
    toolName === 'edit' &&
    !!(messages && messages.length > 0) &&
    !!content?.trim();
  const inlinePanelVisible =
    !!dockEl &&
    open &&
    toolName !== 'comment' &&
    !(isLoading && mode === 'insert') &&
    !(isLoading && !!skillRun) &&
    !(
      !isLoading &&
      messages &&
      messages.length > 0 &&
      (mode === 'insert' || (toolName === 'generate' && mode !== 'chat'))
    );

  React.useEffect(() => {
    if (!inlinePanelVisible || isLoading) setMoreOpen(false);
  }, [inlinePanelVisible, isLoading]);

  React.useLayoutEffect(() => {
    if (!inlinePanelVisible || !dockEl) {
      setPanelPosition(null);
      return;
    }
    const layerRect = dockEl.getBoundingClientRect();
    const hasSuggestionResult =
      (messages && messages.length > 0 && mode === 'chat' && toolName === 'edit') ||
      isEditConfirmation;
    const target =
      (hasSuggestionResult ? getAiSuggestionBlock() : null) ??
      getAiCurrentBlock(editor);
    if (!target) {
      setPanelPosition(null);
      return;
    }
    const blockRect = target.getBoundingClientRect();
    const left = Math.max(0, Math.round(blockRect.left - layerRect.left));
    const width = Math.max(
      240,
      Math.min(
        Math.round(blockRect.width || layerRect.width),
        Math.round(layerRect.width - left)
      )
    );
    const top = Math.round(blockRect.bottom - layerRect.top + 8);
    targetBlockRef.current = target;
    setPanelPosition((previous) =>
      previous &&
      previous.top === top &&
      previous.left === left &&
      previous.width === width
        ? previous
        : { top, left, width }
    );
  }, [
    dockEl,
    inlinePanelVisible,
    isLoading,
    content,
    mode,
    toolName,
    messages,
    isEditConfirmation,
    moreOpen,
    editor,
  ]);

  React.useLayoutEffect(() => {
    if (!inlinePanelVisible || !panelPosition) return;
    const panel = panelRef.current;
    const block = targetBlockRef.current;
    if (!panel || !block) return;
    const applyReservation = () => {
      const height = panel.getBoundingClientRect().height;
      if (!height) return;
      let reservation = reservationRef.current;
      if (!reservation || reservation.el !== block) {
        restoreAiInlineReservation(reservation);
        const editorEl = block.closest<HTMLElement>('.nt-editor');
        reservation = {
          el: block,
          editor: editorEl,
          marginBottom: block.style.marginBottom,
          paddingBottom: editorEl?.style.paddingBottom ?? '',
          baseMargin: Number.parseFloat(getComputedStyle(block).marginBottom) || 0,
          basePad: editorEl
            ? Number.parseFloat(getComputedStyle(editorEl).paddingBottom) || 0
            : 0,
        };
        reservationRef.current = reservation;
      }
      block.style.marginBottom = `${reservation.baseMargin + height + 10}px`;
      if (reservation.editor) {
        reservation.editor.style.paddingBottom = `${
          reservation.basePad + height + 14
        }px`;
      }
      window.requestAnimationFrame(() => {
        if (!panel.isConnected) return;
        const wrap = document.querySelector<HTMLElement>('.nt-editor-wrap');
        if (!wrap) return;
        const panelRect = panel.getBoundingClientRect();
        const wrapRect = wrap.getBoundingClientRect();
        if (panelRect.bottom > wrapRect.bottom - 10) {
          wrap.scrollTop += panelRect.bottom - (wrapRect.bottom - 10);
        } else if (panelRect.top < wrapRect.top + 10) {
          wrap.scrollTop -= wrapRect.top + 10 - panelRect.top;
        }
      });
    };
    applyReservation();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(applyReservation);
      observer.observe(panel);
    }
    return () => observer?.disconnect();
  }, [
    inlinePanelVisible,
    panelPosition,
    moreOpen,
    isLoading,
    messages,
    content,
  ]);

  React.useEffect(() => {
    if (inlinePanelVisible) return;
    restoreAiInlineReservation(reservationRef.current);
    reservationRef.current = null;
  }, [inlinePanelVisible]);

  React.useEffect(
    () => () => {
      restoreAiInlineReservation(reservationRef.current);
      reservationRef.current = null;
    },
    []
  );

  React.useEffect(() => {
    if (dockEl || isLoading || !content || !open) return;
    if (skillRun && mode !== 'chat') return;
    const main = document.querySelector<HTMLElement>('.nt-main');
    const previousPadding = main?.style.paddingBottom ?? '';
    if (isEditConfirmation && main) {
      // Reserve a real footer strip below the editor viewport. The editor
      // shrinks instead of being covered by a floating panel.
      main.style.paddingBottom = '208px';
      const wrap = document.querySelector<HTMLElement>('.nt-editor-wrap');
      if (wrap) {
        const wrapRect = wrap.getBoundingClientRect();
        const suggestion = getSuggestionEndAnchor();
        if (suggestion && suggestion.y > wrapRect.bottom - 10) {
          wrap.scrollTop += suggestion.y - (wrapRect.bottom - 16);
        }
      }
    }
    const update = () => {
      const next = isEditConfirmation
        ? getDockedConfirmationAnchor(editor)
        : getManualConfirmationAnchor(editor);
      setAnchorRect((prev) =>
        prev &&
        Math.abs(prev.x - next.x) < 1 &&
        Math.abs(prev.y - next.y) < 1 &&
        Math.abs(prev.width - next.width) < 1
          ? prev
          : next
      );
    };
    update();
    document.addEventListener('selectionchange', update);
    document.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update);
      const targets = [
        document.querySelector<HTMLElement>('.nt-plate-content'),
        document.querySelector<HTMLElement>('.nt-editor-wrap'),
        main,
      ];
      for (const target of targets) {
        if (target) observer.observe(target);
      }
    }
    return () => {
      document.removeEventListener('selectionchange', update);
      document.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      observer?.disconnect();
      if (main) main.style.paddingBottom = previousPadding;
    };
  }, [content, isLoading, mode, open, skillRun, editor, isEditConfirmation, dockEl]);

  const setOpen = (open: boolean) => {
    if (open) {
      api.aiChat.show();
    } else {
      api.aiChat.hide();
    }
  };

  const show = (anchorElement: HTMLElement) => {
    addCrashBreadcrumb('ai.menu.open', { mode, toolName });
    setAnchorRect(getAIAnchorRect(editor, anchorElement));
    setNotesAiSkillRun(null);
    setOpen(true);
  };

  useEditorChat({
    onOpenBlockSelection: (blocks: NodeEntry[]) => {
      show(editor.api.toDOMNode(blocks.at(-1)![0])!);
    },
    onOpenChange: (open) => {
      if (!open) {
        discardLexoraEditSuggestions(editor);
        addCrashBreadcrumb('ai.menu.close', { mode });
        setAnchorRect(null);
        setInput('');
        setNotesAiSkillRun(null);
      }
    },
    onOpenCursor: () => {
      const [ancestor] = editor.api.block({ highest: true })!;

      if (!editor.api.isAt({ end: true }) && !editor.api.isEmpty(ancestor)) {
        editor
          .getApi(BlockSelectionPlugin)
          .blockSelection.set(ancestor.id as string);
      }

      show(editor.api.toDOMNode(ancestor)!);
    },
    onOpenSelection: () => {
      show(editor.api.toDOMNode(editor.api.blocks().at(-1)![0])!);
    },
  });

  useHotkeys('esc', () => {
    api.aiChat.stop();

    // remove when you implement the route /api/ai/command
    (chat as any)._abortFakeStream();
  });

  React.useEffect(() => {
    if (toolName !== 'edit' || mode !== 'chat' || isLoading) return;

    let anchorNode = editor.api.node({
      at: [],
      reverse: true,
      match: (n) => !!n[KEYS.suggestion] && !!n[getTransientSuggestionKey()],
    });

    if (!anchorNode) {
      anchorNode = editor
        .getApi(BlockSelectionPlugin)
        .blockSelection.getNodes({ selectionFallback: true, sort: true })
        .at(-1);
    }

    if (!anchorNode) return;

    // eslint-disable-next-line react-hooks/set-state-in-effect -- Position the popover from editor DOM after the edit stream completes.
    setAnchorRect(getManualConfirmationAnchor(editor));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoading]);

  const submitDockPrompt = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    setMoreOpen(false);
    const selectionEdit = isSelecting || (mode === 'chat' && toolName === 'edit');
    addCrashBreadcrumb('ai.manual.submit', {
      mode: selectionEdit ? 'chat' : 'insert',
      inputChars: text.length,
    });
    if (selectionEdit && messages && messages.length > 0) {
      // A follow-up instruction starts from the original selection again.
      discardLexoraEditSuggestions(editor);
    }
    setNotesAiSkillRun(null);
    void api.aiChat.submit(
      text,
      selectionEdit
        ? { mode: 'chat', toolName: 'edit' }
        : { mode: 'insert', toolName: 'generate' }
    );
    setInput('');
  };

  const runDockSkill = (skill: (typeof skills)[number]) => {
    setMoreOpen(false);
    const prompt = getNotesAiSkillPrompt(t, skill);
    addCrashBreadcrumb('ai.skill.submit', {
      skill: skill.id,
      skillMode: skill.mode,
    });
    setNotesAiSkillRun(skill.id);
    void api.aiChat.submit(input, {
      mode: skill.mode === 'selection' ? 'chat' : 'insert',
      prompt,
      toolName: skill.mode === 'selection' ? 'edit' : 'generate',
    });
    setInput('');
  };

  const acceptDockResult = () => {
    setMoreOpen(false);
    if (
      mode === 'chat' &&
      toolName === 'edit' &&
      acceptLexoraEditSuggestions(editor)
    ) {
      editor.tf.focus({ edge: 'end' });
      return;
    }
    editor.getTransforms(AIChatPlugin).aiChat.accept();
    editor.tf.focus({ edge: 'end' });
  };

  const discardDockResult = () => {
    setMoreOpen(false);
    discardLexoraEditSuggestions(editor);
    editor.getTransforms(AIPlugin).ai.undo();
    api.aiChat.hide();
  };

  const insertDockResultBelow = () => {
    setMoreOpen(false);
    const aiEditorOption = editor.getOption(AIChatPlugin, 'aiEditor');
    if (toolName === 'edit' && mode === 'chat') {
      discardLexoraEditSuggestions(editor);
      if (aiEditorOption) {
        insertBelowGenerate(editor, aiEditorOption, { format: 'none' });
      }
      return;
    }
    void editor
      .getTransforms(AIChatPlugin)
      .aiChat.insertBelow(aiEditorOption, { format: 'none' });
  };

  const retryDockResult = () => {
    setMoreOpen(false);
    discardLexoraEditSuggestions(editor);
    editor.setOption(AIChatPlugin, '_blockPath', null);
    editor.setOption(AIChatPlugin, '_blockChunks', '');
    editor.setOption(AIChatPlugin, 'streaming', false);
    void api.aiChat.reload();
  };

  if (isLoading && mode === 'insert') return null;
  if (isLoading && skillRun) return null;

  // Generate/command results (inline purple AI content) are confirmed by the
  // bottom-center capsule inside AILoadingBar; never show a popover for them.
  if (
    !isLoading &&
    messages &&
    messages.length > 0 &&
    (mode === 'insert' || (toolName === 'generate' && mode !== 'chat'))
  ) {
    return null;
  }

  if (toolName === 'comment') return null;

  if (!open) return null;

  if (dockEl) {
    const interaction = isSelecting ? 'selection' : 'cursor';
    const availableSkills = skills.filter(
      (skill) => skill.enabled !== false && skill.mode === interaction
    );
    const showingConfirmation =
      !isLoading && !!(messages && messages.length > 0);
    const panelMode = isLoading
      ? 'loading'
      : showingConfirmation
        ? 'confirm'
        : 'command';
    const inputNode = (
      <input
        aria-label={t('notes.editor.ai.placeholder')}
        autoFocus={!showingConfirmation || moreOpen}
        className="nt-ai-input"
        data-ai-dock-input=""
        data-plate-focus
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={(event) => {
          if (isHotkey('backspace')(event) && input.length === 0) {
            event.preventDefault();
            api.aiChat.hide();
          }
          if (isHotkey('enter')(event) && !event.shiftKey) {
            event.preventDefault();
            submitDockPrompt(input);
          }
        }}
        placeholder={t('notes.editor.ai.placeholder')}
        value={input}
      />
    );
    return createPortal(
      <div
        className="nt-ai-inline-panel"
        data-ai-inline-panel=""
        data-ai-dock-mode={panelMode}
        data-testid="ai-inline-panel"
        ref={panelRef}
        style={{
          top: panelPosition?.top ?? 0,
          left: panelPosition?.left ?? 0,
          width: panelPosition?.width ?? 280,
          visibility: panelPosition ? 'visible' : 'hidden',
        }}
      >
        {isLoading ? (
          <div className="nt-ai-capsule nt-ai-loading-capsule">
            <span
              aria-hidden="true"
              className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent"
            />
            <span className="nt-ai-loading-text">
              {content
                ? t('notes.editor.ai.editing')
                : t('notes.editor.ai.thinking')}
            </span>
            <button
              className="nt-ai-pill-btn"
              onClick={() => {
                addCrashBreadcrumb('ai.dock.stop');
                api.aiChat.stop();
              }}
              type="button"
            >
              <PauseIcon />
              {t('notes.editor.ai.stop')}
            </button>
          </div>
        ) : (
          <>
            {mode === 'chat' && content && toolName === 'edit' ? (
              <div hidden aria-hidden="true">
                {/* Populates AIChatPlugin.aiEditor for "Insert below" without
                    showing a duplicate preview card. */}
                <AIChatEditor content={content} />
              </div>
            ) : null}
            {showingConfirmation ? (
              <div
                className={cn(
                  'nt-ai-capsule',
                  moreOpen && 'is-expanded'
                )}
              >
                <div
                  className="nt-ai-capsule-row"
                  data-testid="ai-inline-actions"
                >
                  <button
                    className="nt-ai-pill-btn is-accept"
                    onClick={acceptDockResult}
                    type="button"
                  >
                    <Check />
                    {t('notes.editor.ai.accept')}
                  </button>
                  <button
                    className="nt-ai-pill-btn"
                    onClick={discardDockResult}
                    type="button"
                  >
                    <X />
                    {t('notes.editor.ai.discard')}
                  </button>
                  <button
                    className="nt-ai-pill-btn"
                    onClick={retryDockResult}
                    type="button"
                  >
                    <CornerUpLeft />
                    {t('notes.editor.ai.tryAgain')}
                  </button>
                  <span className="nt-ai-pill-sep" aria-hidden="true" />
                  <button
                    aria-expanded={moreOpen}
                    aria-label={t('notes.editor.ai.more')}
                    className="nt-ai-pill-btn nt-ai-more-btn"
                    data-testid="ai-inline-more-toggle"
                    onClick={() => setMoreOpen((open) => !open)}
                    title={t('notes.editor.ai.more')}
                    type="button"
                  >
                    <MoreHorizontal />
                  </button>
                </div>
                {moreOpen ? (
                  <div
                    className="nt-ai-capsule-expand"
                    data-testid="ai-inline-more"
                  >
                    <div className="nt-ai-input-wrap">{inputNode}</div>
                    <button
                      className="nt-ai-pill-btn nt-ai-expand-action"
                      onClick={insertDockResultBelow}
                      type="button"
                    >
                      <ListEnd />
                      {t('notes.editor.ai.insertBelow')}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : (
              <div
                className="nt-ai-composer"
                data-testid="ai-inline-composer"
              >
                <div className="nt-ai-input-wrap">{inputNode}</div>
                <div
                  className="nt-ai-dock-chiprow"
                  data-testid="ai-inline-skills"
                >
                  <span className="shrink-0 pr-1 text-[11px] font-medium text-muted-foreground">
                    {t(
                      isSelecting
                        ? 'notes.editor.ai.group.selection'
                        : 'notes.editor.ai.group.cursor'
                    )}
                  </span>
                  {availableSkills.map((skill) => (
                    <button
                      className="nt-ai-skill-chip"
                      data-skill-id={skill.id}
                      key={skill.id}
                      onClick={() => runDockSkill(skill)}
                      type="button"
                    >
                      {skillIcon(skill.id)}
                      <span>{getNotesAiSkillName(t, skill)}</span>
                    </button>
                  ))}
                  {availableSkills.length === 0 ? (
                    <span className="text-xs text-muted-foreground">
                      {t('notes.editor.ai.noSkills')}
                    </span>
                  ) : null}
                </div>
              </div>
            )}
          </>
        )}
      </div>,
      dockEl
    );
  }

  return (
    <Popover modal={false} onOpenChange={setOpen} open={open}>
      <PopoverAnchor virtualRef={virtualAnchorRef as any} />

      <PopoverContent
        align="start"
        className="w-max min-w-[240px] max-w-[min(92vw,560px)] border-none bg-transparent p-0 shadow-none"
        collisionPadding={12}
        data-ai-menu-content=""
        data-ai-edit-dock={isEditConfirmation ? 'true' : 'false'}
        onEscapeKeyDown={(e) => {
          e.preventDefault();

          api.aiChat.hide();
        }}
        side="bottom"
        sideOffset={6}
        style={{ maxHeight: 'calc(100vh - 24px)', overflowY: 'auto' }}
      >
        <Command
          className="max-h-[calc(100vh-24px)] w-full min-w-[240px] overflow-y-auto rounded-lg border shadow-md"
          onValueChange={setValue}
          value={value}
        >
          {mode === 'chat' && content && toolName === 'edit' && !isLoading ? (
            <div hidden aria-hidden="true">
              {/* Keeps AIChatPlugin.aiEditor populated for "Insert below" in
                  edit/diff mode, without showing a duplicate preview card. */}
              <AIChatEditor content={content} />
            </div>
          ) : null}
          {isLoading ? (
            <div className="flex grow select-none items-center gap-2 p-2 text-muted-foreground text-sm">
              <Loader2Icon className="size-4 animate-spin" />
              {content ? t('notes.editor.ai.editing') : t('notes.editor.ai.thinking')}
            </div>
          ) : (
            <CommandPrimitive.Input
              autoFocus
              className={cn(
                'flex h-9 w-full min-w-0 border-input bg-transparent px-3 py-1 text-base outline-none transition-[color,box-shadow] placeholder:text-muted-foreground md:text-sm dark:bg-input/30',
                'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
                'border-b focus-visible:ring-transparent'
              )}
              data-plate-focus
              onKeyDown={(e) => {
                if (isHotkey('backspace')(e) && input.length === 0) {
                  e.preventDefault();
                  api.aiChat.hide();
                }
                if (isHotkey('enter')(e) && !e.shiftKey && !value) {
                  e.preventDefault();
                  addCrashBreadcrumb('ai.manual.submit', { mode, inputChars: input.length });
                  setNotesAiSkillRun(null);
                  void api.aiChat.submit(input, isSelecting
                    ? { mode: 'chat', toolName: 'edit' }
                    : { mode: 'insert', toolName: 'generate' });
                  setInput('');
                }
              }}
              onValueChange={setInput}
              placeholder={t('notes.editor.ai.placeholder')}
              value={input}
            />
          )}

          {!isLoading && (
            <CommandList>
              <AIMenuItems
                input={input}
                setInput={setInput}
                setValue={setValue}
              />
            </CommandList>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}

type EditorChatState =
  | 'cursorCommand'
  | 'cursorSuggestion'
  | 'selectionCommand'
  | 'selectionSuggestion';

const AICommentIcon = () => (
  <svg
    fill="none"
    height="24"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="2"
    viewBox="0 0 24 24"
    width="24"
    xmlns="http://www.w3.org/2000/svg"
  >
    <path d="M0 0h24v24H0z" fill="none" stroke="none" />
    <path d="M8 9h8" />
    <path d="M8 13h4.5" />
    <path d="M10 19l-1 -1h-3a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v4.5" />
    <path d="M17.8 20.817l-2.172 1.138a.392 .392 0 0 1 -.568 -.41l.415 -2.411l-1.757 -1.707a.389 .389 0 0 1 .217 -.665l2.428 -.352l1.086 -2.193a.392 .392 0 0 1 .702 0l1.086 2.193l2.428 .352a.39 .39 0 0 1 .217 .665l-1.757 1.707l.414 2.41a.39 .39 0 0 1 -.567 .411l-2.172 -1.138z" />
  </svg>
);

const aiChatItems = {
  accept: {
    icon: <Check />,
    label: 'Accept',
    value: 'accept',
    onSelect: ({ aiEditor, editor }) => {
      const { mode, toolName } = editor.getOptions(AIChatPlugin);

      if (mode === 'chat' && toolName === 'generate') {
        return editor
          .getTransforms(AIChatPlugin)
          .aiChat.replaceSelection(aiEditor);
      }
      if (
        mode === 'chat' &&
        toolName === 'edit' &&
        acceptLexoraEditSuggestions(editor)
      ) {
        editor.tf.focus({ edge: 'end' });
        return;
      }

      editor.getTransforms(AIChatPlugin).aiChat.accept();
      editor.tf.focus({ edge: 'end' });
    },
  },
  comment: {
    icon: <AICommentIcon />,
    label: 'Comment',
    value: 'comment',
    onSelect: ({ editor, input }) => {
      editor.getApi(AIChatPlugin).aiChat.submit(input, {
        mode: 'insert',
        prompt:
          'Please comment on the following content and provide reasonable and meaningful feedback.',
        toolName: 'comment',
      });
    },
  },
  continueWrite: {
    icon: <PenLine />,
    label: 'Continue writing',
    value: 'continueWrite',
    onSelect: ({ editor, input }) => {
      const ancestorNode = editor.api.block({ highest: true });

      if (!ancestorNode) return;

      const isEmpty = NodeApi.string(ancestorNode[0]).trim().length === 0;

      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        mode: 'insert',
        prompt: isEmpty
          ? `<Document>
{editor}
</Document>
Start writing a new paragraph AFTER <Document> ONLY ONE SENTENCE`
          : 'Continue writing AFTER <Block> ONLY ONE SENTENCE. DONT REPEAT THE TEXT.',
        toolName: 'generate',
      });
    },
  },
  discard: {
    icon: <X />,
    label: 'Discard',
    shortcut: 'Escape',
    value: 'discard',
    onSelect: ({ editor }) => {
      discardLexoraEditSuggestions(editor);
      editor.getTransforms(AIPlugin).ai.undo();
      editor.getApi(AIChatPlugin).aiChat.hide();
    },
  },
  emojify: {
    icon: <SmileIcon />,
    label: 'Emojify',
    value: 'emojify',
    onSelect: ({ editor, input }) => {
      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        prompt:
          'Add a small number of contextually relevant emojis within each block only. You may insert emojis, but do not remove, replace, or rewrite existing text, and do not modify Markdown syntax, links, or line breaks.',
        toolName: 'generate',
      });
    },
  },
  explain: {
    icon: <BadgeHelp />,
    label: 'Explain',
    value: 'explain',
    onSelect: ({ editor, input }) => {
      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        prompt: {
          default: 'Explain {editor}',
          selecting: 'Explain',
        },
        toolName: 'generate',
      });
    },
  },
  fixSpelling: {
    icon: <Check />,
    label: 'Fix spelling & grammar',
    value: 'fixSpelling',
    onSelect: ({ editor, input }) => {
      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        prompt:
          'Fix spelling, grammar, and punctuation errors within each block only, without changing meaning, tone, or adding new information.',
        toolName: 'generate',
      });
    },
  },
  generateMarkdownSample: {
    icon: <BookOpenCheck />,
    label: 'Generate Markdown sample',
    value: 'generateMarkdownSample',
    onSelect: ({ editor, input }) => {
      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        prompt: 'Generate a markdown sample',
        toolName: 'generate',
      });
    },
  },
  generateMdxSample: {
    icon: <BookOpenCheck />,
    label: 'Generate MDX sample',
    value: 'generateMdxSample',
    onSelect: ({ editor, input }) => {
      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        prompt: 'Generate a mdx sample',
        toolName: 'generate',
      });
    },
  },
  improveWriting: {
    icon: <Wand />,
    label: 'Improve writing',
    value: 'improveWriting',
    onSelect: ({ editor, input }) => {
      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        prompt:
          'Improve the writing for clarity and flow, without changing meaning or adding new information.',
        toolName: 'generate',
      });
    },
  },
  insertBelow: {
    icon: <ListEnd />,
    label: 'Insert below',
    value: 'insertBelow',
    onSelect: ({ aiEditor, editor }) => {
      const { mode: currentMode, toolName: currentToolName } =
        editor.getOptions(AIChatPlugin);
      if (currentToolName === 'edit' && currentMode === 'chat') {
        // Edit/diff mode uses inline suggestions instead of a preview editor.
        // With only text selected (no block-selection ids), stock
        // insertBelowAIChat early-returns; insert the hidden editor's blocks.
        discardLexoraEditSuggestions(editor);
        if (aiEditor) insertBelowGenerate(editor, aiEditor, { format: 'none' });
        return;
      }
      /** Format: 'none' Fix insert table */
      void editor
        .getTransforms(AIChatPlugin)
        .aiChat.insertBelow(aiEditor, { format: 'none' });
    },
  },
  makeLonger: {
    icon: <ListPlus />,
    label: 'Make longer',
    value: 'makeLonger',
    onSelect: ({ editor, input }) => {
      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        prompt:
          'Make the content longer by elaborating on existing ideas within each block only, without changing meaning or adding new information.',
        toolName: 'generate',
      });
    },
  },
  makeShorter: {
    icon: <ListMinus />,
    label: 'Make shorter',
    value: 'makeShorter',
    onSelect: ({ editor, input }) => {
      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        prompt:
          'Make the content shorter by reducing verbosity within each block only, without changing meaning or removing essential information.',
        toolName: 'generate',
      });
    },
  },
  replace: {
    icon: <Check />,
    label: 'Replace selection',
    value: 'replace',
    onSelect: ({ aiEditor, editor }) => {
      void editor.getTransforms(AIChatPlugin).aiChat.replaceSelection(aiEditor);
    },
  },
  simplifyLanguage: {
    icon: <FeatherIcon />,
    label: 'Simplify language',
    value: 'simplifyLanguage',
    onSelect: ({ editor, input }) => {
      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        prompt:
          'Simplify the language by using clearer and more straightforward wording within each block only, without changing meaning or adding new information.',
        toolName: 'generate',
      });
    },
  },
  summarize: {
    icon: <Album />,
    label: 'Add a summary',
    value: 'summarize',
    onSelect: ({ editor, input }) => {
      void editor.getApi(AIChatPlugin).aiChat.submit(input, {
        mode: 'insert',
        prompt: {
          default: 'Summarize {editor}',
          selecting: 'Summarize',
        },
        toolName: 'generate',
      });
    },
  },
  tryAgain: {
    icon: <CornerUpLeft />,
    label: 'Try again',
    value: 'tryAgain',
    onSelect: ({ editor }) => {
      // Retry after a completed inline insertion can keep an old _blockPath
      // while ai.undo() removes that preview block; reset chunk state so the
      // next stream starts a fresh preview instead of indexing a stale path.
      discardLexoraEditSuggestions(editor);
      editor.setOption(AIChatPlugin, '_blockPath', null);
      editor.setOption(AIChatPlugin, '_blockChunks', '');
      editor.setOption(AIChatPlugin, 'streaming', false);
      void editor.getApi(AIChatPlugin).aiChat.reload();
    },
  },
} satisfies Record<
  string,
  {
    icon: React.ReactNode;
    label: string;
    value: string;
    component?: React.ComponentType<{ menuState: EditorChatState }>;
    filterItems?: boolean;
    items?: { label: string; value: string }[];
    shortcut?: string;
    onSelect?: ({
      aiEditor,
      editor,
      input,
    }: {
      aiEditor: SlateEditor;
      editor: PlateEditor;
      input: string;
    }) => void;
  }
>;

const menuStateItems: Record<
  EditorChatState,
  {
    items: (typeof aiChatItems)[keyof typeof aiChatItems][];
    heading?: string;
  }[]
> = {
  cursorCommand: [
    {
      items: [
        aiChatItems.generateMdxSample,
        aiChatItems.generateMarkdownSample,
        aiChatItems.continueWrite,
        aiChatItems.summarize,
        aiChatItems.explain,
      ],
    },
  ],
  cursorSuggestion: [
    {
      items: [aiChatItems.accept, aiChatItems.discard, aiChatItems.tryAgain],
    },
  ],
  selectionCommand: [
    {
      items: [
        aiChatItems.improveWriting,
        aiChatItems.emojify,
        aiChatItems.makeLonger,
        aiChatItems.makeShorter,
        aiChatItems.fixSpelling,
        aiChatItems.simplifyLanguage,
      ],
    },
  ],
  selectionSuggestion: [
    {
      items: [
        aiChatItems.accept,
        aiChatItems.discard,
        aiChatItems.insertBelow,
        aiChatItems.tryAgain,
      ],
    },
  ],
};

const AI_ACTION_LABEL_KEYS: Record<string, string> = {
  accept: 'notes.editor.ai.accept',
  discard: 'notes.editor.ai.discard',
  insertBelow: 'notes.editor.ai.insertBelow',
  tryAgain: 'notes.editor.ai.tryAgain',
  replace: 'notes.editor.ai.replace',
};

function skillIcon(id: string): React.ReactNode {
  switch (id) {
    case 'improveWriting':
    case 'generateMdxSample':
    case 'generateMarkdownSample':
      return id === 'improveWriting' ? <Wand /> : <BookOpenCheck />;
    case 'emojify':
      return <SmileIcon />;
    case 'makeLonger':
      return <ListPlus />;
    case 'makeShorter':
      return <ListMinus />;
    case 'fixSpelling':
      return <Check />;
    case 'simplifyLanguage':
      return <FeatherIcon />;
    case 'continueWrite':
      return <PenLine />;
    case 'summarize':
      return <Album />;
    case 'explain':
      return <BadgeHelp />;
    default:
      return <Wand />;
  }
}

export const AIMenuItems = ({
  input,
  setInput,
  setValue,
}: {
  input: string;
  setInput: (value: string) => void;
  setValue: (value: string) => void;
}) => {
  const editor = useEditorRef();
  const { t } = useI18n();
  const skills = useNotesAiSkills();
  const { messages } = usePluginOption(AIChatPlugin, 'chat');
  const aiEditor = usePluginOption(AIChatPlugin, 'aiEditor')!;
  const isSelecting = useIsSelecting();
  const mode = usePluginOption(AIChatPlugin, 'mode');
  const toolName = usePluginOption(AIChatPlugin, 'toolName');

  const menuGroups = React.useMemo(() => {
    if (messages && messages.length > 0) {
      const selectionResult =
        isSelecting || (toolName === 'edit' && mode === 'chat');
      return menuStateItems[selectionResult ? 'selectionSuggestion' : 'cursorSuggestion'];
    }
    const interaction = isSelecting ? 'selection' : 'cursor';
    const items = skills
      .filter((skill) => skill.enabled !== false && skill.mode === interaction)
      .map((skill) => ({
        icon: skillIcon(skill.id),
        label: getNotesAiSkillName(t, skill),
        value: skill.id,
        onSelect: ({ editor: currentEditor, input: userInput }: any) => {
          const prompt = getNotesAiSkillPrompt(t, skill);
          addCrashBreadcrumb('ai.skill.submit', { skill: skill.id, skillMode: skill.mode });
          setNotesAiSkillRun(skill.id);
          void currentEditor.getApi(AIChatPlugin).aiChat.submit(userInput, {
            // Interaction is decided by skill category, not by guessing from
            // whether the cursor happened to have a selection.
            mode: skill.mode === 'selection' ? 'chat' : 'insert',
            prompt,
            // Selection rewrites use Plate's inline diff suggestions
            // (red = original, green = AI rewrite); cursor/command skills
            // insert purple AI preview content inline.
            toolName: skill.mode === 'selection' ? 'edit' : 'generate',
          });
        },
      }));
    return [
      {
        heading: t(
          interaction === 'selection'
            ? 'notes.editor.ai.group.selection'
            : 'notes.editor.ai.group.cursor'
        ),
        items,
      },
    ];
  }, [isSelecting, messages, mode, skills, t, toolName]);

  React.useEffect(() => {
    if (menuGroups.length > 0 && menuGroups[0].items.length > 0) {
      setValue(menuGroups[0].items[0].value);
    }
  }, [menuGroups, setValue]);

  return (
    <>
      {menuGroups[0]?.items.length === 0 ? (
        <div className="px-3 py-2 text-muted-foreground text-sm">
          {t('notes.editor.ai.noSkills')}
        </div>
      ) : null}
      {menuGroups.map((group, index) => (
        <CommandGroup heading={group.heading} key={index}>
          {group.items.map((menuItem) => (
            <CommandItem
              className="[&_svg]:text-muted-foreground"
              key={menuItem.value}
              onSelect={() => {
                menuItem.onSelect?.({
                  aiEditor,
                  editor,
                  input,
                });
                setInput('');
              }}
              value={menuItem.value}
            >
              {menuItem.icon}
              <span>
                {AI_ACTION_LABEL_KEYS[menuItem.value]
                  ? t(AI_ACTION_LABEL_KEYS[menuItem.value])
                  : menuItem.label}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      ))}
    </>
  );
};

export function AILoadingBar() {
  const editor = useEditorRef();
  const { t } = useI18n();
  const content = useLastAssistantMessage()?.parts.find(
    (part) => part.type === 'text'
  )?.text;

  const toolName = usePluginOption(AIChatPlugin, 'toolName');
  const chat = usePluginOption(AIChatPlugin, 'chat');
  const mode = usePluginOption(AIChatPlugin, 'mode');
  const skillRun = useNotesAiSkillRun();
  const aiEditor = usePluginOption(AIChatPlugin, 'aiEditor');

  const { messages, status } = chat;

  const { api } = useEditorPlugin(AIChatPlugin);

  const isLoading = status === 'streaming' || status === 'submitted';
  const showStatusBar =
    isLoading && (!!skillRun || mode === 'insert' || toolName === 'comment');
  const isInsertResult =
    mode === 'insert' || (toolName === 'generate' && mode !== 'chat');
  const showSkillConfirm =
    !isLoading &&
    (status === 'ready' || status === 'error') &&
    !!(messages && messages.length > 0) &&
    !!content?.trim() &&
    isInsertResult;
  const showBar = showStatusBar || showSkillConfirm;
  const [barLeft, setBarLeft] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (!showBar) return;
    const update = () => {
      const wrap =
        document.querySelector<HTMLElement>('.nt-editor-wrap') ||
        document.querySelector<HTMLElement>('.nt-plate-editor');
      if (!wrap) {
        setBarLeft(window.innerWidth / 2);
        return;
      }
      const rect = wrap.getBoundingClientRect();
      setBarLeft(rect.left + rect.width / 2);
    };
    update();
    window.addEventListener('resize', update);
    let observer: ResizeObserver | null = null;
    const wrap = document.querySelector<HTMLElement>('.nt-editor-wrap');
    if (wrap && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update);
      observer.observe(wrap);
    }
    return () => {
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [showBar]);

  const acceptSkill = () => {
    addCrashBreadcrumb('ai.skill.accept', { skillRun });
    const options = editor.getOptions(AIChatPlugin);
    if (options.mode === 'chat' && options.toolName === 'generate') {
      void editor
        .getTransforms(AIChatPlugin)
        .aiChat.replaceSelection(aiEditor!);
    } else {
      editor.getTransforms(AIChatPlugin).aiChat.accept();
      editor.tf.focus({ edge: 'end' });
    }
    setNotesAiSkillRun(null);
    api.aiChat.hide();
  };

  const discardSkill = () => {
    addCrashBreadcrumb('ai.skill.discard', { skillRun });
    editor.getTransforms(AIPlugin).ai.undo();
    setNotesAiSkillRun(null);
    api.aiChat.hide();
  };

  const retrySkill = () => {
    addCrashBreadcrumb('ai.skill.retry', { skillRun });
    editor.setOption(AIChatPlugin, '_blockPath', null);
    editor.setOption(AIChatPlugin, '_blockChunks', '');
    editor.setOption(AIChatPlugin, 'streaming', false);
    void api.aiChat.reload();
  };

  const handleComments = (type: 'accept' | 'reject') => {
    if (type === 'accept') {
      editor.tf.unsetNodes([getTransientCommentKey()], {
        at: [],
        match: (n) => TextApi.isText(n) && !!n[KEYS.comment],
      });
    }

    if (type === 'reject') {
      editor
        .getTransforms(commentPlugin)
        .comment.unsetMark({ transient: true });
    }

    api.aiChat.hide();
  };

  useHotkeys('esc', () => {
    api.aiChat.stop();

    // remove when you implement the route /api/ai/command
    (chat as any)._abortFakeStream();
  });

  if (showStatusBar) {
    return (
      <div
        data-skill-run={skillRun || ''}
        data-testid="ai-status-bar"
        className={cn(
          'flex items-center gap-3 rounded-md border border-border bg-muted px-3 py-1.5 text-muted-foreground text-sm shadow-md'
        )}
        style={{
          position: 'fixed',
          left: barLeft ?? '50vw',
          bottom: 24,
          transform: 'translateX(-50%)',
          zIndex: 60,
        }}
      >
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
        <span>
          {content ? t('notes.editor.ai.writing') : t('notes.editor.ai.thinking')}
        </span>
        <Button
          className="flex items-center gap-1 text-xs"
          onClick={() => {
            addCrashBreadcrumb('ai.skill.stop', { skillRun });
            api.aiChat.stop();
          }}
          size="sm"
          variant="ghost"
        >
          <PauseIcon className="h-4 w-4" />
          {t('notes.editor.ai.stop')}
          <kbd className="ml-1 rounded bg-border px-1 font-mono text-[10px] text-muted-foreground shadow-sm">
            Esc
          </kbd>
        </Button>
      </div>
    );
  }

  if (showSkillConfirm) {
    return (
      <div
        className="flex flex-row items-center gap-2 whitespace-nowrap rounded-lg border border-border bg-popover p-1.5 shadow-md"
        data-skill-run={skillRun || ''}
        data-testid="ai-skill-confirm-bar"
        style={{
          position: 'fixed',
          left: barLeft ?? '50vw',
          bottom: 24,
          transform: 'translateX(-50%)',
          zIndex: 60,
        }}
      >
        <Button
          className="gap-1.5"
          onClick={acceptSkill}
          size="sm"
          type="button"
          variant="outline"
        >
          <Check className="size-4" />
          {t('notes.editor.ai.accept')}
        </Button>
        <Button
          className="gap-1.5"
          onClick={discardSkill}
          size="sm"
          type="button"
          variant="ghost"
        >
          <X className="size-4" />
          {t('notes.editor.ai.discard')}
        </Button>
        <Button
          className="gap-1.5"
          onClick={retrySkill}
          size="sm"
          type="button"
          variant="ghost"
        >
          <CornerUpLeft className="size-4" />
          {t('notes.editor.ai.tryAgain')}
        </Button>
      </div>
    );
  }

  if (toolName === 'comment' && status === 'ready') {
    return (
      <div
        className={cn(
          'absolute bottom-4 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-0 rounded-xl border border-border/50 bg-popover p-1 text-muted-foreground text-sm shadow-xl backdrop-blur-sm',
          'p-3'
        )}
      >
        {/* Header with controls */}
        <div className="flex w-full items-center justify-between gap-3">
          <div className="flex items-center gap-5">
            <Button
              disabled={isLoading}
              onClick={() => handleComments('accept')}
              size="sm"
            >
              {t('notes.editor.ai.accept')}
            </Button>

            <Button
              disabled={isLoading}
              onClick={() => handleComments('reject')}
              size="sm"
            >
              {t('notes.editor.ai.reject')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
