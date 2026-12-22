// @ts-nocheck
'use client';

import { SuggestionPlugin } from '@platejs/suggestion/react';
import { PencilLineIcon } from 'lucide-react';
import { useEditorPlugin, usePluginOption } from 'platejs/react';

import { cn } from '@/lib/utils';

import { ToolbarButton } from './toolbar';
import { useI18n } from '@/lib/i18n';
import { translateEditorLabel } from '@/lib/notes/editorI18n';

export function SuggestionToolbarButton() {
  const { setOption } = useEditorPlugin(SuggestionPlugin);
  const isSuggesting = usePluginOption(SuggestionPlugin, 'isSuggesting');
  const { t } = useI18n();

  return (
    <ToolbarButton
      aria-pressed={isSuggesting}
      className={cn(
        isSuggesting &&
          'bg-emerald-100 text-emerald-700 hover:bg-emerald-100 hover:text-emerald-700'
      )}
      onClick={() => setOption('isSuggesting', !isSuggesting)}
      onMouseDown={(e) => e.preventDefault()}
      tooltip={translateEditorLabel(t, isSuggesting ? 'Turn off suggesting' : 'Suggestion edits')}
    >
      <PencilLineIcon />
    </ToolbarButton>
  );
}
