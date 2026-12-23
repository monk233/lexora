// @ts-nocheck
'use client';

import {
  BulletedListRules,
  isOrderedList,
  OrderedListRules,
  TaskListRules,
  toggleList,
} from '@platejs/list';
import { ListPlugin } from '@platejs/list/react';
import { createRuleFactory, KEYS } from 'platejs';

import { IndentKit } from '@/registry/components/editor/plugins/indent-kit';
import { BlockList } from '@/registry/ui/block-list';

const isListInputBlocked = (editor) =>
  editor.api.some({ match: { type: [editor.getType(KEYS.codeBlock)] } });

const createOrderedStyleRule = (variant, pattern, listStyleType) =>
  createRuleFactory({
    type: 'blockStart',
    variant,
    enabled: ({ editor }) => !isListInputBlocked(editor),
    trigger: ' ',
    match: () => pattern,
    apply: ({ editor }, match) => {
      editor.tf.delete({ at: match.range });
      toggleList(editor, { listStyleType });
      return true;
    },
  })();

const customOrderedRules = [
  createOrderedStyleRule('lowerRomanDot', /^[ivxlcdm]+\.$/, 'lower-roman'),
  createOrderedStyleRule('upperRomanDot', /^[IVXLCDM]+\.$/, 'upper-roman'),
  createOrderedStyleRule('lowerAlphaDot', /^[a-z]\.$/, 'lower-alpha'),
  createOrderedStyleRule('upperAlphaDot', /^[A-Z]\.$/, 'upper-alpha'),
];

export const ListKit = [
  ...IndentKit,
  ListPlugin.configure({
    inputRules: [
      BulletedListRules.markdown({ variant: '-' }),
      BulletedListRules.markdown({ variant: '*' }),
      OrderedListRules.markdown({ variant: '.' }),
      OrderedListRules.markdown({ variant: ')' }),
      ...customOrderedRules,
      TaskListRules.markdown({ checked: false }),
      TaskListRules.markdown({ checked: true }),
    ],
    inject: {
      nodeProps: {
        nodeKey: KEYS.listType,
        query: ({ nodeProps }) => {
          const element = nodeProps.element;

          return !!element?.listStyleType && !isOrderedList(element);
        },
        transformProps: ({ props }) => ({
          ...props,
          role: 'listitem',
          style: {
            ...props.style,
            display: 'list-item',
          },
        }),
      },
      targetPlugins: [
        ...KEYS.heading,
        KEYS.p,
        KEYS.blockquote,
        KEYS.codeBlock,
        KEYS.toggle,
        KEYS.img,
      ],
    },
    render: {
      belowNodes: BlockList,
    },
  }),
];
