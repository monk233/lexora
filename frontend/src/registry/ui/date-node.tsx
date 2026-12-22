// @ts-nocheck
'use client';

import {
  formatDateValue,
  getDateDisplayLabel,
  parseCanonicalDateValue,
} from '@platejs/date';
import type { TDateElement } from 'platejs';
import type { PlateElementProps } from 'platejs/react';
import { PlateElement, useReadOnly } from 'platejs/react';

import { Calendar } from '@/registry/ui/calendar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/registry/ui/popover';
import { inlineSuggestionVariants } from '@/registry/lib/suggestion';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n';
import { enUS, zhCN } from 'date-fns/locale';

export function DateElement(props: PlateElementProps<TDateElement>) {
  const { editor, element } = props;
  const readOnly = useReadOnly();
  const { t, locale } = useI18n();

  const displayLabel = (() => {
    if (!element.date && !element.rawDate) return t('notes.editor.date.pick');
    const raw = getDateDisplayLabel(element);
    if (raw === 'Today') return t('notes.editor.date.today');
    if (raw === 'Yesterday') return t('notes.editor.date.yesterday');
    if (raw === 'Tomorrow') return t('notes.editor.date.tomorrow');
    if (element.date) {
      const parsed = new Date(`${element.date}T12:00:00`);
      if (!Number.isNaN(parsed.getTime())) {
        return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        }).format(parsed);
      }
    }
    return raw;
  })();

  const trigger = (
    <span
      className={cn(
        'w-fit cursor-pointer rounded-sm bg-muted px-1 text-muted-foreground',
        inlineSuggestionVariants()
      )}
      contentEditable={false}
      draggable
    >
      {displayLabel}
    </span>
  );

  return (
    <PlateElement
      {...props}
      attributes={{
        ...props.attributes,
        contentEditable: false,
      }}
      className="inline-block"
    >
      {readOnly ? (
        trigger
      ) : (
        <Popover>
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          <PopoverContent className="w-auto p-0">
            <Calendar
              autoFocus
              locale={locale === 'zh' ? zhCN : enUS}
              mode="single"
              onSelect={(date) => {
                if (!date) return;

                editor.tf.setNodes(
                  { date: formatDateValue(date), rawDate: undefined },
                  { at: element }
                );
              }}
              selected={parseCanonicalDateValue(element.date ?? '')}
            />
          </PopoverContent>
        </Popover>
      )}
      {props.children}
    </PlateElement>
  );
}
