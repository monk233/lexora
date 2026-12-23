// @ts-nocheck
'use client';

import {
  BaselineIcon,
  BoldIcon,
  Code2Icon,
  ItalicIcon,
  PaintBucketIcon,
  StrikethroughIcon,
  UnderlineIcon,
  WandSparklesIcon,
} from 'lucide-react';
import { KEYS } from 'platejs';
import { useEditorReadOnly } from 'platejs/react';

import { AIToolbarButton } from './ai-toolbar-button';
import { CommentToolbarButton } from './comment-toolbar-button';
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
import { MoreToolbarButton } from './more-toolbar-button';
import { SuggestionToolbarButton } from './suggestion-toolbar-button';
import { ToolbarGroup, ToolbarSeparator } from './toolbar';
import { TurnIntoToolbarButton } from './turn-into-toolbar-button';
import { useI18n } from '@/lib/i18n';
import { translateEditorLabel } from '@/lib/notes/editorI18n';
import { useNotesSelectionToolbar } from '@/lib/notes/notesSelectionToolbarContext';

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
  comment: 'extra',
  suggestion: 'extra',
  more: 'extra',
};

export function FloatingToolbarButtons() {
  const readOnly = useEditorReadOnly();
  const { t } = useI18n();
  const configured = useNotesSelectionToolbar();
  const items = configured.filter(
    (id) => !readOnly || id === 'comment' || id === 'suggestion'
  );

  const renderItem = (id) => {
    switch (id) {
      case 'askAi':
        return (
          <AIToolbarButton key={id} tooltip={translateEditorLabel(t, 'AI commands')}>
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
      case 'comment':
        return <CommentToolbarButton key={id} />;
      case 'suggestion':
        return <SuggestionToolbarButton key={id} />;
      case 'more':
        return <MoreToolbarButton key={id} />;
      default:
        return null;
    }
  };

  if (!items.length) return null;

  const nodes = [];
  items.forEach((id, index) => {
    if (index > 0 && ITEM_GROUP[items[index - 1]] !== ITEM_GROUP[id]) {
      nodes.push(<ToolbarSeparator key={`sep-${id}`} />);
    }
    nodes.push(renderItem(id));
  });

  return <ToolbarGroup>{nodes}</ToolbarGroup>;
}
