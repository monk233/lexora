// @ts-nocheck
'use client';

import { MessageSquareTextIcon } from 'lucide-react';
import { useEditorRef } from 'platejs/react';

import { commentPlugin } from '@/registry/components/editor/plugins/comment-kit';
import { useI18n } from '@/lib/i18n';
import { translateEditorLabel } from '@/lib/notes/editorI18n';

import { ToolbarButton } from './toolbar';

export function CommentToolbarButton() {
  const editor = useEditorRef();
  const { t } = useI18n();

  return (
    <ToolbarButton
      data-plate-prevent-overlay
      onClick={() => {
        editor.getTransforms(commentPlugin).comment.setDraft();
      }}
      tooltip={translateEditorLabel(t, 'Comment')}
    >
      <MessageSquareTextIcon />
    </ToolbarButton>
  );
}
