// @ts-nocheck
'use client';

import { ListStyleType, someList, toggleList } from '@platejs/list';
import {
  useIndentTodoToolBarButton,
  useIndentTodoToolBarButtonState,
} from '@platejs/list/react';
import { List, ListOrdered, ListTodoIcon } from 'lucide-react';
import { useEditorRef, useEditorSelector } from 'platejs/react';
import * as React from 'react';

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/registry/ui/popover';
import {
  ToolbarButton,
  ToolbarSplitButton,
  ToolbarSplitButtonPrimary,
  ToolbarSplitButtonSecondary,
} from './toolbar';
import { useI18n } from '@/lib/i18n';
import { useNotesListDefaults } from '@/lib/notes/notesListDefaultsContext';

const optionClass =
  'flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent focus:bg-accent';

export function BulletedListToolbarButton() {
  const editor = useEditorRef();
  const { t } = useI18n();
  const listDefaults = useNotesListDefaults();
  const [open, setOpen] = React.useState(false);
  const savedSelection = React.useRef(null);
  const captureSelection = () => {
    savedSelection.current = editor.selection;
  };
  const applyListStyle = (style) => {
    const selection = savedSelection.current ?? editor.selection;
    if (selection) editor.tf.select(selection as never);
    editor.tf.focus();
    toggleList(editor, { listStyleType: style });
  };
  const selectStyle = (style) => {
    applyListStyle(style);
    setOpen(false);
  };

  const pressed = useEditorSelector(
    (editor) =>
      someList(editor, [
        ListStyleType.Disc,
        ListStyleType.Circle,
        ListStyleType.Square,
      ]),
    []
  );

  const options = [
    [ListStyleType.Disc, 'notes.editor.listStyle.disc', 'rounded-full border border-current bg-current'],
    [ListStyleType.Circle, 'notes.editor.listStyle.circle', 'rounded-full border border-current'],
    [ListStyleType.Square, 'notes.editor.listStyle.square', 'border border-current bg-current'],
  ];

  return (
    <ToolbarSplitButton pressed={open} tooltip={t('notes.editor.label.bulletedList')}>
      <ToolbarSplitButtonPrimary
        className="data-[state=on]:bg-accent data-[state=on]:text-accent-foreground"
        aria-label={t('notes.editor.label.bulletedList')}
        data-state={pressed ? 'on' : 'off'}
        onPointerDown={captureSelection}
        onClick={() => applyListStyle(listDefaults.unordered)}
      >
        <List className="size-4" />
      </ToolbarSplitButtonPrimary>

      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) captureSelection();
          setOpen(next);
        }}
      >
        <PopoverTrigger asChild>
          <ToolbarSplitButtonSecondary
            aria-label={t('notes.editor.label.bulletedList')}
            onPointerDown={captureSelection}
          />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={6}
          className="ignore-click-outside/toolbar z-50 w-auto min-w-[140px] rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          {options.map(([style, labelKey, marker]) => (
            <button
              key={style}
              type="button"
              className={optionClass}
              data-testid={`list-style-${style}`}
              onClick={() => selectStyle(style)}
            >
              <span className="flex size-4 items-center justify-center" aria-hidden="true">
                <span className={`block size-2 ${marker}`} />
              </span>
              {t(labelKey)}
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </ToolbarSplitButton>
  );
}

export function NumberedListToolbarButton() {
  const editor = useEditorRef();
  const { t } = useI18n();
  const listDefaults = useNotesListDefaults();
  const [open, setOpen] = React.useState(false);
  const savedSelection = React.useRef(null);
  const captureSelection = () => {
    savedSelection.current = editor.selection;
  };
  const applyListStyle = (style) => {
    const selection = savedSelection.current ?? editor.selection;
    if (selection) editor.tf.select(selection as never);
    editor.tf.focus();
    toggleList(editor, { listStyleType: style });
  };
  const selectStyle = (style) => {
    applyListStyle(style);
    setOpen(false);
  };

  const pressed = useEditorSelector(
    (editor) =>
      someList(editor, [
        ListStyleType.Decimal,
        ListStyleType.LowerAlpha,
        ListStyleType.UpperAlpha,
        ListStyleType.LowerRoman,
        ListStyleType.UpperRoman,
      ]),
    []
  );

  const options = [
    [ListStyleType.Decimal, 'notes.editor.listStyle.decimal'],
    [ListStyleType.LowerAlpha, 'notes.editor.listStyle.lowerAlpha'],
    [ListStyleType.UpperAlpha, 'notes.editor.listStyle.upperAlpha'],
    [ListStyleType.LowerRoman, 'notes.editor.listStyle.lowerRoman'],
    [ListStyleType.UpperRoman, 'notes.editor.listStyle.upperRoman'],
  ];

  return (
    <ToolbarSplitButton pressed={open} tooltip={t('notes.editor.label.numberedList')}>
      <ToolbarSplitButtonPrimary
        className="data-[state=on]:bg-accent data-[state=on]:text-accent-foreground"
        aria-label={t('notes.editor.label.numberedList')}
        data-state={pressed ? 'on' : 'off'}
        onPointerDown={captureSelection}
        onClick={() => applyListStyle(listDefaults.ordered)}
      >
        <ListOrdered className="size-4" />
      </ToolbarSplitButtonPrimary>

      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) captureSelection();
          setOpen(next);
        }}
      >
        <PopoverTrigger asChild>
          <ToolbarSplitButtonSecondary
            aria-label={t('notes.editor.label.numberedList')}
            onPointerDown={captureSelection}
          />
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={6}
          className="ignore-click-outside/toolbar z-50 w-auto min-w-[190px] rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          {options.map(([style, labelKey]) => (
            <button
              key={style}
              type="button"
              className={optionClass}
              data-testid={`list-style-${style}`}
              onClick={() => selectStyle(style)}
            >
              {t(labelKey)}
            </button>
          ))}
        </PopoverContent>
      </Popover>
    </ToolbarSplitButton>
  );
}

export function TodoListToolbarButton(
  props: React.ComponentProps<typeof ToolbarButton>
) {
  const { t } = useI18n();
  const state = useIndentTodoToolBarButtonState({ nodeType: 'todo' });
  const { props: buttonProps } = useIndentTodoToolBarButton(state);

  return (
    <ToolbarButton {...props} {...buttonProps} tooltip={t('notes.editor.label.todoList')}>
      <ListTodoIcon />
    </ToolbarButton>
  );
}
