// @ts-nocheck
'use client';

import { BaseAIPlugin, withAIBatch } from '@platejs/ai';
import {
  AIChatPlugin,
  AIPlugin,
  getInsertPreviewStart,
  useChatChunk,
} from '@platejs/ai/react';
import cloneDeep from 'lodash/cloneDeep.js';
import { ElementApi, getPluginType, KEYS, PathApi } from 'platejs';
import { usePluginOption } from 'platejs/react';

import { AILoadingBar, AIMenu } from '@/registry/ui/ai-menu';
import { AIAnchorElement, AILeaf } from '@/registry/ui/ai-node';
import { addCrashBreadcrumb, reportFrontendCrash } from '@/lib/crashLog';
import {
  normalizeContinueWritePreview,
  streamInsertChunkSafe,
} from './streamInsertChunkSafe';
import { applyLexoraEditSuggestions } from './applyLexoraEditSuggestions';
import { useNotesAiSkillRun } from '@/lib/notes/aiSkillRun';

import { useChat } from '../use-chat';
import { CursorOverlayKit } from './cursor-overlay-kit';

export const aiChatPlugin = AIChatPlugin.extend({
  options: {
    toolName: 'generate',
    chatOptions: {
      api: '/api/ai/command',
      body: {},
    },
  },
  render: {
    afterContainer: AILoadingBar,
    afterEditable: AIMenu,
    node: AIAnchorElement,
  },
  shortcuts: { show: { keys: 'mod+j' } },
  useHooks: ({ editor, getOption }) => {
    useChat();
    const activeSkillRun = useNotesAiSkillRun();

    const mode = usePluginOption(AIChatPlugin, 'mode');
    const toolName = usePluginOption(AIChatPlugin, 'toolName');
    useChatChunk({
      onChunk: ({ chunk, isFirst, nodes, text: content }) => {
        try {
        if (isFirst && mode === 'insert') {
          const { startBlock, startInEmptyParagraph } =
            getInsertPreviewStart(editor);

          editor.getTransforms(BaseAIPlugin).ai.beginPreview({
            originalBlocks:
              startInEmptyParagraph &&
              startBlock &&
              ElementApi.isElement(startBlock)
                ? [cloneDeep(startBlock)]
                : [],
          });

          editor.tf.withoutSaving(() => {
            const focusPath = editor.selection?.focus?.path ?? editor.api.block()?.[1] ?? [0];
            const blockPath = focusPath.slice(0, 1);
            const anchorPath = blockPath.length ? PathApi.next(blockPath) : [0];
            editor.tf.insertNodes(
              {
                children: [{ text: '' }],
                type: getPluginType(editor, KEYS.aiChat),
              },
              {
                at: anchorPath,
              }
            );
          });
          editor.setOption(AIChatPlugin, 'streaming', true);
        }

        if (mode === 'insert' && nodes.length > 0) {
          editor.tf.withoutSaving(() => {
            if (!getOption('streaming')) return;

            editor.tf.withScrolling(() => {
              try {
                const blockPath = editor.getOption(AIChatPlugin, '_blockPath') as
                  | number[]
                  | null;
                if (blockPath && !editor.api.node(blockPath)) {
                  // The preview block was removed / the document changed
                  // (note switch, undo, user edit) while the model streamed.
                  // Re-anchor the stream at the live cursor instead of letting
                  // Plate throw on the stale path in the next chunk.
                  addCrashBreadcrumb('ai.stream.staleBlockPath', {
                    blockPath: JSON.stringify(blockPath),
                    chunkChars: String(chunk || '').length,
                  });
                  editor.setOption(AIChatPlugin, '_blockPath', null);
                  editor.setOption(AIChatPlugin, '_blockChunks', '');
                  if (!editor.selection) {
                    const blocks = editor.api.blocks();
                    const lastBlock = blocks?.at(-1);
                    if (lastBlock) editor.tf.select(lastBlock[1]);
                  }
                }
                streamInsertChunkSafe(editor, chunk, {
                  textProps: {
                    [getPluginType(editor, KEYS.ai)]: true,
                  },
                });
              } catch (error) {
                addCrashBreadcrumb('ai.stream.insertError', {
                  message: String((error as Error)?.message || error).slice(0, 500),
                });
                reportFrontendCrash('ai.stream.insertError', error, {
                  context: 'streamInsertChunk',
                  chunkChars: String(chunk || '').length,
                });
              }
            });
          });
        }

        if (toolName === 'edit' && mode === 'chat') {
          withAIBatch(
            editor,
            () => {
              applyLexoraEditSuggestions(editor, content, { isFirst });
            },
            {
              split: isFirst,
            }
          );
        }
        } catch (error) {
          addCrashBreadcrumb('ai.stream.chunkError', {
            message: String((error as Error)?.message || error).slice(0, 500),
          });
          reportFrontendCrash('ai.stream.chunkError', error, {
            context: 'useChatChunk.onChunk',
            mode,
            toolName,
            isFirst,
          });
        }
      },
      onFinish: () => {
        try {
          if (mode === 'insert' && activeSkillRun === 'continueWrite') {
            normalizeContinueWritePreview(editor);
          }
          editor.getApi(AIChatPlugin).aiChat.stop();
        } catch (error) {
          reportFrontendCrash('ai.stream.finishError', error, {
            context: 'useChatChunk.onFinish',
          });
        }
      },
    });
  },
});

export const AIKit = [
  ...CursorOverlayKit,
  AIPlugin.withComponent(AILeaf),
  aiChatPlugin,
];
