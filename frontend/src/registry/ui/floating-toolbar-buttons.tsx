// @ts-nocheck
'use client';

import {
  BaselineIcon,
  BoldIcon,
  Code2Icon,
  ItalicIcon,
  MoreHorizontal,
  PaintBucketIcon,
  StrikethroughIcon,
  UnderlineIcon,
  WandSparklesIcon,
} from 'lucide-react';
import { KEYS } from 'platejs';
import { useEditorReadOnly } from 'platejs/react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { AIToolbarButton } from './ai-toolbar-button';
import { EmojiToolbarButton } from './emoji-toolbar-button';
import { InlineEquationToolbarButton } from './equation-toolbar-button';
import { FontColorToolbarButton } from './font-color-toolbar-button';
import { FontSizeToolbarButton } from './font-size-toolbar-button';
import { LinkToolbarButton } from './link-toolbar-button';
import {
  BulletedListToolbarButton,
  NumberedListToolbarButton,
  TodoListToolbarButton,
} from './list-toolbar-button';
import { MarkToolbarButton } from './mark-toolbar-button';
import { MediaToolbarButton } from './media-toolbar-button';
import { ToolbarButton, ToolbarGroup, ToolbarSeparator } from './toolbar';
import { TurnIntoToolbarButton } from './turn-into-toolbar-button';
import { useI18n } from '@/lib/i18n';
import { translateEditorLabel } from '@/lib/notes/editorI18n';
import { useNotesSelectionToolbar } from '@/lib/notes/notesSelectionToolbarContext';

const MAX_VISIBLE_ITEMS = 8;

const ITEM_GROUP = {
  askAi: 'ai',
  fontSize: 'format',
  textColor: 'format',
  backgroundColor: 'format',
  turnInto: 'format',
  bold: 'format',
  italic: 'format',
  underline: 'format',
  strikethrough: 'format',
  code: 'format',
  inlineEquation: 'format',
  link: 'format',
  bulletedList: 'lists',
  numberedList: 'lists',
  todoList: 'lists',
  emoji: 'insert',
  image: 'insert',
  video: 'insert',
  audio: 'insert',
  file: 'insert',
};

export function FloatingToolbarButtons() {
  const readOnly = useEditorReadOnly();
  const { t } = useI18n();
  const configured = useNotesSelectionToolbar();
  const items = readOnly ? [] : configured;
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [overflowPos, setOverflowPos] = useState<{ left: number; top: number; width: number } | null>(null);

  useEffect(() => {
    if (!overflowOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-slot="notes-toolbar-overflow"]')) return;
      if (target.closest('[data-testid="notes-toolbar-overflow"]')) return;
      if (
        target.closest(
          '[data-radix-popper-content-wrapper], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="popover-content"], [role="alertdialog"], [data-slot="alert-dialog-content"]'
        )
      ) {
        return;
      }
      setOverflowOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOverflowOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [overflowOpen]);

  const renderItem = (id) => {
    switch (id) {
      case 'askAi':
        return (
          <AIToolbarButton key={id} tooltip={translateEditorLabel(t, 'Ask AI')}>
            <WandSparklesIcon />
            {translateEditorLabel(t, 'Ask AI')}
          </AIToolbarButton>
        );
      case 'turnInto':
        return <TurnIntoToolbarButton key={id} />;
      case 'fontSize':
        return <FontSizeToolbarButton key={id} />;
      case 'textColor':
        return (
          <FontColorToolbarButton
            key={id}
            nodeType={KEYS.color}
            tooltip={t('notes.editor.toolbar.textColor')}
          >
            <BaselineIcon />
          </FontColorToolbarButton>
        );
      case 'backgroundColor':
        return (
          <FontColorToolbarButton
            key={id}
            nodeType={KEYS.backgroundColor}
            tooltip={t('notes.editor.toolbar.backgroundColor')}
          >
            <PaintBucketIcon />
          </FontColorToolbarButton>
        );
      case 'bold':
        return (
          <MarkToolbarButton key={id} nodeType={KEYS.bold} tooltip={translateEditorLabel(t, 'Bold (⌘+B)')}>
            <BoldIcon />
          </MarkToolbarButton>
        );
      case 'italic':
        return (
          <MarkToolbarButton key={id} nodeType={KEYS.italic} tooltip={translateEditorLabel(t, 'Italic (⌘+I)')}>
            <ItalicIcon />
          </MarkToolbarButton>
        );
      case 'underline':
        return (
          <MarkToolbarButton key={id} nodeType={KEYS.underline} tooltip={translateEditorLabel(t, 'Underline (⌘+U)')}>
            <UnderlineIcon />
          </MarkToolbarButton>
        );
      case 'strikethrough':
        return (
          <MarkToolbarButton
            key={id}
            nodeType={KEYS.strikethrough}
            tooltip={translateEditorLabel(t, 'Strikethrough (⌘+⇧+M)')}
          >
            <StrikethroughIcon />
          </MarkToolbarButton>
        );
      case 'code':
        return (
          <MarkToolbarButton key={id} nodeType={KEYS.code} tooltip={translateEditorLabel(t, 'Code (⌘+E)')}>
            <Code2Icon />
          </MarkToolbarButton>
        );
      case 'inlineEquation':
        return <InlineEquationToolbarButton key={id} />;
      case 'link':
        return <LinkToolbarButton key={id} />;
      case 'bulletedList':
        return <BulletedListToolbarButton key={id} />;
      case 'numberedList':
        return <NumberedListToolbarButton key={id} />;
      case 'todoList':
        return <TodoListToolbarButton key={id} />;
      case 'emoji':
        return <EmojiToolbarButton key={id} tooltip={t('notes.editor.toolbar.emoji')} />;
      case 'image':
        return <MediaToolbarButton key={id} nodeType={KEYS.img} />;
      case 'video':
        return <MediaToolbarButton key={id} nodeType={KEYS.video} />;
      case 'audio':
        return <MediaToolbarButton key={id} nodeType={KEYS.audio} />;
      case 'file':
        return <MediaToolbarButton key={id} nodeType={KEYS.file} />;
      default:
        return null;
    }
  };

  if (!items.length) return null;

  const visible = items.slice(0, MAX_VISIBLE_ITEMS);
  const remaining = items.slice(MAX_VISIBLE_ITEMS);

  const buildNodes = (list, prefix) => {
    const nodes = [];
    list.forEach((id, index) => {
      if (index > 0 && ITEM_GROUP[list[index - 1]] !== ITEM_GROUP[id]) {
        nodes.push(<ToolbarSeparator key={`${prefix}-sep-${id}`} />);
      }
      nodes.push(renderItem(id));
    });
    return nodes;
  };

  const toggleOverflow = (event) => {
    if (overflowOpen) {
      setOverflowOpen(false);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.min(360, window.innerWidth - 24);
    const left = Math.min(Math.max(rect.right - width, 12), Math.max(12, window.innerWidth - width - 12));
    let top = rect.bottom + 8;
    if (top + 180 > window.innerHeight) top = Math.max(12, rect.top - 188);
    setOverflowPos({ left, top, width });
    setOverflowOpen(true);
  };

  const nodes = buildNodes(visible, 'main');
  if (remaining.length > 0) {
    nodes.push(
      <ToolbarButton
        key="overflow"
        className="ml-1"
        data-testid="notes-toolbar-overflow"
        onClick={toggleOverflow}
        tooltip={t('notes.editor.label.more')}
      >
        <MoreHorizontal />
      </ToolbarButton>
    );
  }

  return (
    <>
      <ToolbarGroup className="nt-floating-toolbar-main">{nodes}</ToolbarGroup>
      {overflowOpen && remaining.length > 0 && overflowPos
        ? createPortal(
            <div
              data-slot="notes-toolbar-overflow"
              data-testid="notes-toolbar-overflow-panel"
              className="ignore-click-outside/toolbar"
              style={{
                position: 'fixed',
                left: overflowPos.left,
                top: overflowPos.top,
                zIndex: 0,
                width: overflowPos.width,
                maxWidth: 'calc(100vw - 24px)',
                padding: 8,
                border: '1px solid color-mix(in srgb, var(--lx-border) 82%, transparent)',
                borderRadius: 14,
                background: 'color-mix(in srgb, var(--lx-surface) 95%, transparent)',
                backdropFilter: 'blur(14px) saturate(1.2)',
                WebkitBackdropFilter: 'blur(14px) saturate(1.2)',
                boxShadow: '0 14px 36px rgba(0, 0, 0, 0.16), 0 2px 8px rgba(0, 0, 0, 0.06)',
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                {remaining.map((id) => renderItem(id))}
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
