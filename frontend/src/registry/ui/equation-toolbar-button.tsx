// @ts-nocheck
'use client';

import { insertInlineEquation } from '@platejs/math';
import { RadicalIcon } from 'lucide-react';
import { useEditorRef } from 'platejs/react';
import type * as React from 'react';

import { ToolbarButton } from './toolbar';
import { useI18n } from '@/lib/i18n';
import { translateEditorLabel } from '@/lib/notes/editorI18n';

export function InlineEquationToolbarButton(
  props: React.ComponentProps<typeof ToolbarButton>
) {
  const editor = useEditorRef();
  const { t } = useI18n();

  return (
    <ToolbarButton
      {...props}
      onClick={() => {
        insertInlineEquation(editor);
      }}
      tooltip={translateEditorLabel(t, 'Inline equation')}
    >
      <RadicalIcon />
    </ToolbarButton>
  );
}
