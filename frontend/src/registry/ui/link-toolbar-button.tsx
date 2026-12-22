// @ts-nocheck
'use client';

import {
  useLinkToolbarButton,
  useLinkToolbarButtonState,
} from '@platejs/link/react';
import { Link } from 'lucide-react';
import type * as React from 'react';

import { ToolbarButton } from './toolbar';
import { useI18n } from '@/lib/i18n';
import { translateEditorLabel } from '@/lib/notes/editorI18n';

export function LinkToolbarButton(
  props: React.ComponentProps<typeof ToolbarButton>
) {
  const state = useLinkToolbarButtonState();
  const { props: buttonProps } = useLinkToolbarButton(state);
  const { t } = useI18n();

  return (
    <ToolbarButton {...props} {...buttonProps} data-plate-focus tooltip={translateEditorLabel(t, 'Link')}>
      <Link />
    </ToolbarButton>
  );
}
