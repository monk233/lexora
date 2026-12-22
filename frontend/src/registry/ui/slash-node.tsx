// @ts-nocheck
'use client';

import * as React from 'react';

import type { PlateEditor, PlateElementProps } from 'platejs/react';

import { AIChatPlugin } from '@platejs/ai/react';
import {
  CalendarIcon,
  ChevronRightIcon,
  Code2,
  Columns3Icon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  LightbulbIcon,
  ListIcon,
  ListOrdered,
  PenToolIcon,
  PilcrowIcon,
  Quote,
  RadicalIcon,
  SparklesIcon,
  Square,
  SuperscriptIcon,
  Table,
  TableOfContentsIcon,
} from 'lucide-react';
import { type TComboboxInputElement, KEYS } from 'platejs';
import { PlateElement } from 'platejs/react';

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
import { Image as ImageIcon, Film, Music, Paperclip, Minus } from 'lucide-react';
import { openMediaPicker } from '@/components/notes/plateMediaInsert';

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

const isEnglish = typeof document !== 'undefined' && (document.documentElement.lang || '').toLowerCase().startsWith('en');
const tr = (zh: string, en: string) => (isEnglish ? en : zh);

const groups: Group[] = [
  {
    group: 'AI',
    items: [
      {
        icon: <SparklesIcon />,
        keywords: ['ai', '写作', '续写', '改写', 'translate', 'gpt'],
        label: tr('AI 写作…', 'AI writing…'),
        value: 'np-ai',
        focusEditor: false,
        onSelect: () => {
          window.dispatchEvent(new CustomEvent('nt-notes-ai-open'));
        },
      },
    ],
  },
  {
    group: tr('基础块', 'Basic blocks'),
    items: [
      { icon: <PilcrowIcon />, keywords: ['text', 'p', '正文', 'paragraph'], label: tr('正文', 'Text'), value: KEYS.p },
      { icon: <Heading1Icon />, keywords: ['h1', '标题', 'title'], label: tr('一级标题', 'Heading 1'), value: KEYS.h1 },
      { icon: <Heading2Icon />, keywords: ['h2', '标题', 'subtitle'], label: tr('二级标题', 'Heading 2'), value: KEYS.h2 },
      { icon: <Heading3Icon />, keywords: ['h3', '标题'], label: tr('三级标题', 'Heading 3'), value: KEYS.h3 },
      { icon: <ListIcon />, keywords: ['ul', '无序', 'unordered', '-'], label: tr('无序列表', 'Bulleted list'), value: KEYS.ul },
      { icon: <ListOrdered />, keywords: ['ol', '有序', 'ordered', '1'], label: tr('有序列表', 'Numbered list'), value: KEYS.ol },
      { icon: <Square />, keywords: ['todo', 'task', '待办', 'checklist', '[]'], label: tr('待办列表', 'To-do list'), value: KEYS.listTodo },
      { icon: <ChevronRightIcon />, keywords: ['toggle', '折叠', 'collapsible'], label: tr('折叠块', 'Toggle'), value: KEYS.toggle },
      { icon: <Quote />, keywords: ['quote', '引用', '>'], label: tr('引用', 'Quote'), value: KEYS.blockquote },
      { icon: <Code2 />, keywords: ['code', '代码', '```'], label: tr('代码块', 'Code block'), value: KEYS.codeBlock },
      { icon: <Table />, keywords: ['table', '表格'], label: tr('表格', 'Table'), value: KEYS.table },
      { icon: <Minus />, keywords: ['hr', 'divider', '分割线', '---'], label: tr('分割线', 'Divider'), value: KEYS.hr },
    ].map((item) => ({
      ...item,
      onSelect: (editor, value) => insertBlock(editor, value, { upsert: true }),
    })),
  },
  {
    group: tr('媒体', 'Media'),
    items: [
      { icon: <ImageIcon />, keywords: ['image', 'img', '图片', 'photo'], label: tr('图片', 'Image'), value: 'np-image', focusEditor: false, onSelect: (editor) => openMediaPicker(editor, 'img') },
      { icon: <Film />, keywords: ['video', '视频'], label: tr('视频', 'Video'), value: 'np-video', focusEditor: false, onSelect: (editor) => openMediaPicker(editor, 'video') },
      { icon: <Music />, keywords: ['audio', '音频', '音乐'], label: tr('音频', 'Audio'), value: 'np-audio', focusEditor: false, onSelect: (editor) => openMediaPicker(editor, 'audio') },
      { icon: <Paperclip />, keywords: ['file', '附件', '文件', 'pdf'], label: tr('文件', 'File'), value: 'np-file', focusEditor: false, onSelect: (editor) => openMediaPicker(editor, 'file') },
    ],
  },
];

export function SlashInputElement(
  props: PlateElementProps<TComboboxInputElement>
) {
  const { editor, element } = props;

  return (
    <PlateElement {...props} as="span">
      <InlineCombobox element={element} trigger="/">
        <InlineComboboxInput />

        <InlineComboboxContent>
          <InlineComboboxEmpty>{tr('没有匹配项', 'No results')}</InlineComboboxEmpty>

          {groups.map(({ group, items }) => (
            <InlineComboboxGroup key={group}>
              <InlineComboboxGroupLabel>{group}</InlineComboboxGroupLabel>

              {items.map(
                ({ focusEditor, icon, keywords, label, value, onSelect }) => (
                  <InlineComboboxItem
                    key={value}
                    value={value}
                    onClick={() => onSelect(editor, value)}
                    label={label}
                    focusEditor={focusEditor}
                    group={group}
                    keywords={keywords}
                  >
                    <div className="mr-2 text-muted-foreground">{icon}</div>
                    {label ?? value}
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
