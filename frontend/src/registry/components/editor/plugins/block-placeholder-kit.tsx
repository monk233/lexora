// @ts-nocheck
'use client';

import { KEYS } from 'platejs';
import { BlockPlaceholderPlugin } from 'platejs/react';

export const BlockPlaceholderKit = [
  BlockPlaceholderPlugin.configure({
    options: {
      className:
        'before:absolute before:cursor-text before:text-muted-foreground/80 before:content-[attr(placeholder)]',
      placeholders: {
        [KEYS.p]: 'Type something...',
      },
      // Slate's own placeholder is shown for a pristine document with a
      // single empty text node. BlockPlaceholder's "pristine" check only
      // recognizes bare paragraphs, so an empty first task item would get
      // both placeholders overlapping. Skip the block shadow whenever the
      // editor-wide placeholder is active.
      query: ({ path, editor }) => {
        if (path.length !== 1) return false;
        const children = editor.children;
        const singleEmptyText =
          children.length === 1 &&
          Array.from(editor.api.nodes({ at: [], match: (node) => 'text' in node })).length === 1 &&
          editor.api.string([]).replace(/[\u200b\ufeff]/g, '') === '';
        return !singleEmptyText;
      },
    },
  }),
];
