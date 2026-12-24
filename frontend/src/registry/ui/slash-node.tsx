// @ts-nocheck
'use client';

import { AIChatPlugin } from '@platejs/ai/react';
import {
  AudioLinesIcon,
  CalendarIcon,
  ChevronRightIcon,
  Code2,
  Columns3Icon,
  FilmIcon,
  FileUpIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  ImageIcon,
  LightbulbIcon,
  ListIcon,
  ListOrdered,
  PenToolIcon,
  PilcrowIcon,
  Quote,
  RadicalIcon,
  SmileIcon,
  SparklesIcon,
  Square,
  SuperscriptIcon,
  Table,
  TableOfContentsIcon,
} from 'lucide-react';
import { KEYS, type TComboboxInputElement } from 'platejs';
import type { PlateEditor, PlateElementProps } from 'platejs/react';
import { PlateElement } from 'platejs/react';
import type * as React from 'react';
import { useI18n } from '@/lib/i18n';
import { translateEditorLabel, translateSlashGroup } from '@/lib/notes/editorI18n';
import { openNotesCommandTool, type NotesCommandTool } from '@/lib/notes/notesCommandBus';
import { useNotesSlashCommands } from '@/lib/notes/notesSlashCommandsContext';
import { slashCommandIdForValue, type NotesSlashCommandId } from '@/lib/notes/slashCommands';

import {
  insertBlock,
  insertInlineElement,
} from '@/registry/components/editor/transforms';

import {
  InlineCombobox,
  InlineComboboxContent,
  InlineComboboxEmpty,
  InlineComboboxGroup,
  InlineComboboxGroupLabel,
  InlineComboboxInput,
  InlineComboboxItem,
} from './inline-combobox';

type Group = {
  group: string;
  items: {
    icon: React.ReactNode;
    value: string;
    onSelect: (editor: PlateEditor, value: string) => void;
    className?: string;
    focusEditor?: boolean;
    keywords?: string[];
    label?: string;
  }[];
};

const groups: Group[] = [
  {
    group: 'AI',
    items: [
      {
        focusEditor: false,
        icon: <SparklesIcon />,
        value: 'AI',
        onSelect: (editor) => {
          editor.getApi(AIChatPlugin).aiChat.show();
        },
      },
    ],
  },
  {
    group: 'Basic blocks',
    items: [
      {
        icon: <PilcrowIcon />,
        keywords: ['paragraph'],
        label: 'Text',
        value: KEYS.p,
      },
      {
        icon: <Heading1Icon />,
        keywords: ['title', 'h1'],
        label: 'Heading 1',
        value: KEYS.h1,
      },
      {
        icon: <Heading2Icon />,
        keywords: ['subtitle', 'h2'],
        label: 'Heading 2',
        value: KEYS.h2,
      },
      {
        icon: <Heading3Icon />,
        keywords: ['subtitle', 'h3'],
        label: 'Heading 3',
        value: KEYS.h3,
      },
      {
        icon: <ListIcon />,
        keywords: ['unordered', 'ul', '-'],
        label: 'Bulleted list',
        value: KEYS.ul,
      },
      {
        icon: <ListOrdered />,
        keywords: ['ordered', 'ol', '1'],
        label: 'Numbered list',
        value: KEYS.ol,
      },
      {
        icon: <Square />,
        keywords: ['checklist', 'task', 'checkbox', '[]'],
        label: 'To-do list',
        value: KEYS.listTodo,
      },
      {
        icon: <ChevronRightIcon />,
        keywords: ['collapsible', 'expandable'],
        label: 'Toggle',
        value: KEYS.toggle,
      },
      {
        icon: <Code2 />,
        keywords: ['```'],
        label: 'Code Block',
        value: KEYS.codeBlock,
      },
      {
        icon: <Table />,
        label: 'Table',
        value: KEYS.table,
      },
      {
        icon: <Quote />,
        keywords: ['citation', 'blockquote', 'quote', '>'],
        label: 'Blockquote',
        value: KEYS.blockquote,
      },
      {
        description: 'Insert a highlighted block.',
        icon: <LightbulbIcon />,
        keywords: ['note'],
        label: 'Callout',
        value: KEYS.callout,
      },
    ].map((item) => ({
      ...item,
      onSelect: (editor, value) => {
        insertBlock(editor, value, { upsert: true });
      },
    })),
  },
  {
    group: 'Tools',
    items: (
      [
        {
          tool: 'emoji',
          icon: <SmileIcon />,
          keywords: ['emoji', 'smile'],
          label: 'Emoji',
        },
        {
          tool: 'image',
          icon: <ImageIcon />,
          keywords: ['image', 'picture', 'photo'],
          label: 'Image',
        },
        {
          tool: 'video',
          icon: <FilmIcon />,
          keywords: ['video', 'movie'],
          label: 'Video',
        },
        {
          tool: 'audio',
          icon: <AudioLinesIcon />,
          keywords: ['audio', 'music', 'sound'],
          label: 'Audio',
        },
        {
          tool: 'file',
          icon: <FileUpIcon />,
          keywords: ['file', 'attachment', 'upload'],
          label: 'File',
        },
      ] as {
        tool: NotesCommandTool;
        icon: React.ReactNode;
        keywords: string[];
        label: string;
      }[]
    ).map(({ tool, ...item }) => ({
      ...item,
      value: `action_tool_${tool}`,
      focusEditor: true,
      onSelect: () => openNotesCommandTool(tool),
    })),
  },
  {
    group: 'Advanced blocks',
    items: [
      {
        icon: <TableOfContentsIcon />,
        keywords: ['toc'],
        label: 'Table of contents',
        value: KEYS.toc,
      },
      {
        icon: <Columns3Icon />,
        label: '3 columns',
        value: 'action_three_columns',
      },
      {
        focusEditor: false,
        icon: <RadicalIcon />,
        label: 'Equation',
        value: KEYS.equation,
      },
      {
        icon: <PenToolIcon />,
        keywords: ['excalidraw'],
        label: 'Excalidraw',
        value: KEYS.excalidraw,
      },
      {
        icon: <Code2 />,
        keywords: [
          'code-drawing',
          'diagram',
          'plantuml',
          'graphviz',
          'flowchart',
          'mermaid',
        ],
        label: 'Code Drawing',
        value: KEYS.codeDrawing,
      },
    ].map((item) => ({
      ...item,
      onSelect: (editor, value) => {
        insertBlock(editor, value, { upsert: true });
      },
    })),
  },
  {
    group: 'Inline',
    items: [
      {
        focusEditor: true,
        icon: <CalendarIcon />,
        keywords: ['time'],
        label: 'Date',
        value: KEYS.date,
      },
      {
        focusEditor: false,
        icon: <RadicalIcon />,
        label: 'Inline Equation',
        value: KEYS.inlineEquation,
      },
    ].map((item) => ({
      ...item,
      onSelect: (editor, value) => {
        insertInlineElement(editor, value);
      },
    })),
  },
];

export function SlashInputElement(
  props: PlateElementProps<TComboboxInputElement>
) {
  const { editor, element } = props;
  const { t } = useI18n();
  const enabledSlashCommands = useNotesSlashCommands();
  const visibleGroups = (() => {
    const byId = new Map<
      NotesSlashCommandId,
      { group: string; item: Group['items'][number] }
    >();
    for (const entry of groups) {
      for (const item of entry.items) {
        const id = slashCommandIdForValue(item.value);
        if (id) byId.set(id, { group: entry.group, item });
      }
    }
    const ordered = enabledSlashCommands
      .map((id) => byId.get(id))
      .filter((entry): entry is { group: string; item: Group['items'][number] } => Boolean(entry));
    const groupOrder: string[] = [];
    for (const entry of ordered) {
      if (!groupOrder.includes(entry.group)) groupOrder.push(entry.group);
    }
    return groupOrder.map((group) => ({
      group,
      items: ordered
        .filter((entry) => entry.group === group)
        .map((entry) => entry.item),
    }));
  })();

  return (
    <PlateElement {...props} as="span">
      <InlineCombobox element={element} trigger="/">
        <InlineComboboxInput />

        <InlineComboboxContent>
          <InlineComboboxEmpty>{t('notes.editor.slash.noResults')}</InlineComboboxEmpty>

          {visibleGroups.map(({ group, items }) => (
            <InlineComboboxGroup key={group}>
              <InlineComboboxGroupLabel>{translateSlashGroup(t, group)}</InlineComboboxGroupLabel>

              {items.map(
                ({ focusEditor, icon, keywords, label, value, onSelect }) => (
                  <InlineComboboxItem
                    focusEditor={focusEditor}
                    group={group}
                    key={value}
                    keywords={keywords}
                    label={label}
                    onClick={() => onSelect(editor, value)}
                    value={value}
                  >
                    <div className="mr-2 text-muted-foreground">{icon}</div>
                    {label ? translateEditorLabel(t, label) : value}
                  </InlineComboboxItem>
                )
              )}
            </InlineComboboxGroup>
          ))}
        </InlineComboboxContent>
      </InlineCombobox>

      {props.children}
    </PlateElement>
  );
}
