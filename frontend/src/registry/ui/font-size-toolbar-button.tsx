// @ts-nocheck
'use client';

import { toUnitLess } from '@platejs/basic-styles';
import { FontSizePlugin } from '@platejs/basic-styles/react';
import { Minus, Plus } from 'lucide-react';
import type { TElement } from 'platejs';
import { KEYS } from 'platejs';
import { useEditorPlugin, useEditorSelector } from 'platejs/react';
import * as React from 'react';

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/registry/ui/popover';
import { cn } from '@/lib/utils';

import { ToolbarButton, ToolbarTooltipContent } from './toolbar';
import { useNotesBaseFontSize } from '@/lib/notes/notesFontSizeContext';
import { useI18n } from '@/lib/i18n';
import { Tooltip, TooltipTrigger } from '@/registry/ui/tooltip';

const DEFAULT_FONT_SIZE = '16';

const HEADING_SIZE_RATIO = {
  h1: 36 / 16,
  h2: 24 / 16,
  h3: 20 / 16,
} as const;

const FONT_SIZES = [
  '8',
  '9',
  '10',
  '12',
  '14',
  '16',
  '18',
  '24',
  '30',
  '36',
  '48',
  '60',
  '72',
  '96',
] as const;

export function FontSizeToolbarButton() {
  const { t } = useI18n();
  const baseFontSize = useNotesBaseFontSize();
  const defaultFontSize = String(baseFontSize);
  const [inputValue, setInputValue] = React.useState(defaultFontSize);
  const [isFocused, setIsFocused] = React.useState(false);
  const { editor, tf } = useEditorPlugin(FontSizePlugin);

  const cursorFontSize = useEditorSelector((editor) => {
    const fontSize = editor.api.marks()?.[KEYS.fontSize];

    if (fontSize) {
      return toUnitLess(fontSize as string);
    }

    const [block] = editor.api.block<TElement>() || [];

    if (!block?.type) return defaultFontSize;

    return block.type in HEADING_SIZE_RATIO
      ? String(Math.round(baseFontSize * HEADING_SIZE_RATIO[block.type as keyof typeof HEADING_SIZE_RATIO]))
      : defaultFontSize;
  }, [baseFontSize]);

  const handleInputChange = () => {
    const newSize = toUnitLess(inputValue);

    if (
      Number.parseInt(newSize, 10) < 1 ||
      Number.parseInt(newSize, 10) > 100
    ) {
      editor.tf.focus();

      return;
    }
    if (newSize !== toUnitLess(cursorFontSize)) {
      tf.fontSize.addMark(`${newSize}px`);
    }

    editor.tf.focus();
  };

  const handleFontSizeChange = (delta: number) => {
    const newSize = Number(displayValue) + delta;
    tf.fontSize.addMark(`${newSize}px`);
    editor.tf.focus();
  };

  const displayValue = isFocused ? inputValue : cursorFontSize;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex h-7 items-center gap-1 rounded-md bg-muted/60 p-0">
      <ToolbarButton onClick={() => handleFontSizeChange(-1)}>
        <Minus />
      </ToolbarButton>

      <Popover modal={false} open={isFocused}>
        <PopoverTrigger asChild>
          <input
            className={cn(
              'h-full w-10 shrink-0 bg-transparent px-1 text-center text-sm hover:bg-muted'
            )}
            data-plate-focus="true"
            onBlur={() => {
              setIsFocused(false);
              handleInputChange();
            }}
            onChange={(e) => setInputValue(e.target.value)}
            onFocus={() => {
              setIsFocused(true);
              setInputValue(toUnitLess(cursorFontSize));
            }}
            onMouseDown={(e) => {
              // Keep the floating toolbar mounted while the input takes focus:
              // stop the document mousedown listener from collapsing it and
              // focus synchronously before the editor selection is cleared.
              e.preventDefault();
              e.stopPropagation();
              setIsFocused(true);
              setInputValue(toUnitLess(cursorFontSize));
              e.currentTarget.focus();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleInputChange();
              }
            }}
            type="text"
            value={displayValue}
          />
        </PopoverTrigger>
        <PopoverContent
          className="ignore-click-outside/toolbar w-10 px-px py-1"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {FONT_SIZES.map((size) => (
            <button
              className={cn(
                'flex h-8 w-full items-center justify-center text-sm hover:bg-accent data-[highlighted=true]:bg-accent'
              )}
              data-highlighted={size === displayValue}
              key={size}
              onClick={() => {
                tf.fontSize.addMark(`${size}px`);
                setIsFocused(false);
              }}
              type="button"
            >
              {size}
            </button>
          ))}
        </PopoverContent>
      </Popover>

          <ToolbarButton onClick={() => handleFontSizeChange(1)}>
            <Plus />
          </ToolbarButton>
        </div>
      </TooltipTrigger>
      <ToolbarTooltipContent>{t('notes.editor.toolbar.fontSize')}</ToolbarTooltipContent>
    </Tooltip>
  );
}
