// @ts-nocheck
'use client';

/**
 * Lexora replacement for Plate's granular `applyAISuggestions` diff.
 *
 * `diffToSuggestions` computes a character/word-level diff and interleaves
 * removed (red) and inserted (green) fragments inside the sentence. For note
 * rewriting we instead keep the user's selected text untouched in place as a
 * single red "remove" suggestion, and append the complete AI rewrite after it
 * as one green "insert" suggestion. Both marks share the same suggestion id,
 * so Accept / Discard / undo keep working with Plate's SuggestionPlugin.
 */

import {
  AIChatPlugin,
  acceptAISuggestions,
  applyAISuggestions,
} from '@platejs/ai/react';
import { BlockSelectionPlugin } from '@platejs/selection/react';
import {
  BaseSuggestionPlugin,
  getSuggestionKey,
  getTransientSuggestionKey,
} from '@platejs/suggestion';
import { KEYS, NodeApi, RangeApi, TextApi } from 'platejs';

const editState = new WeakMap<
  any,
  {
    id: string;
    removeData: any;
    insertData: any;
    userId: string;
    content: string;
    multiBlock: boolean;
    startBlockIndex: number;
    endBlockIndex: number;
  }
>();

function greenEntries(editor: any, key: string) {
  return Array.from(
    editor.api.nodes({
      at: [],
      match: (node: any) =>
        TextApi.isText(node) &&
        node[key]?.type === 'insert' &&
        node[getTransientSuggestionKey()] === true,
    })
  ) as any[];
}

function updateGreenText(editor: any, key: string, content: string) {
  const entries = greenEntries(editor, key);
  if (!entries.length) return;
  // Keep exactly one green text node; normalization may have split it.
  const [firstNode, firstPath] = entries[0];
  for (let index = entries.length - 1; index >= 1; index--) {
    editor.tf.removeNodes({ at: entries[index][1] });
  }
  // Replace the whole leaf: setting only {text} through tf.setNodes does not
  // reliably notify Plate's renderer for an inline text leaf, leaving the
  // green suggestion stuck at the first streamed chunk.
  editor.tf.replaceNodes(
    { ...firstNode, text: content },
    { at: firstPath }
  );
}

export function applyLexoraEditSuggestions(
  editor: any,
  content: string,
  { isFirst = false }: { isFirst?: boolean } = {}
) {
  let chatSelection = editor.getOption(AIChatPlugin, 'chatSelection');
  if (!chatSelection) {
    try {
      // Block-selection AI commands store no text range; reconstruct the
      // range covering all selected blocks so multi-paragraph rewrites still
      // keep the whole original red and append the AI result after it.
      const selectedBlocks = editor
        .getApi(BlockSelectionPlugin)
        .blockSelection.getNodes();
      if (selectedBlocks?.length) {
        chatSelection = editor.api.nodesRange(selectedBlocks);
      }
    } catch {
      chatSelection = null;
    }
  }
  if (!chatSelection) {
    applyAISuggestions(editor, content);
    return;
  }

  let state = editState.get(editor);
  if (isFirst || !state) {
    const id = `lexora-edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const createdAt = Date.now();
    const userId =
      editor.getOptions(BaseSuggestionPlugin)?.currentUserId ?? 'lexora-ai';
    const removeData = { id, createdAt, type: 'remove', userId };
    const insertData = { id, createdAt, type: 'insert', userId };
    const range = {
      anchor: { ...chatSelection.anchor },
      focus: { ...chatSelection.focus },
    };
    // Multi-paragraph selections may be dragged backwards; append green at
    // the document-order END of the selected range, never at its anchor.
    const [rangeStart, rangeEnd] = RangeApi.edges(chatSelection);
    const suggestionKey = getSuggestionKey(id);
    state = {
      id,
      removeData,
      insertData,
      userId,
      content,
      multiBlock: rangeStart.path[0] !== rangeEnd.path[0],
      startBlockIndex: rangeStart.path[0],
      endBlockIndex: rangeEnd.path[0],
    };
    editState.set(editor, state);

    editor.tf.withoutSaving(() => {
      editor.tf.withoutNormalizing(() => {
        // 1. Mark the complete original selection red, in place.
        editor.tf.setNodes(
          {
            [KEYS.suggestion]: true,
            [suggestionKey]: removeData,
            [getTransientSuggestionKey()]: true,
          },
          {
            at: range,
            marks: true,
            match: (node: any) => TextApi.isText(node),
          }
        );

        // 2. Append the complete AI rewrite immediately AFTER the red
        //    original as a green insertion suggestion.
        editor.tf.insertNodes(
          [
            {
              text: content,
              [KEYS.suggestion]: true,
              [suggestionKey]: insertData,
              [getTransientSuggestionKey()]: true,
            },
          ],
          { at: rangeEnd, select: false }
        );
      });
    });
    return;
  }

  state.content = content;
  const suggestionKey = getSuggestionKey(state.id);
  editor.tf.withoutSaving(() => {
    editor.tf.withoutNormalizing(() => {
      updateGreenText(editor, suggestionKey, content);
    });
  });
}

/** Accept the custom red-original/green-rewrite suggestion. For multi-block
 * selections also turns embedded newlines in the green rewrite into real
 * paragraphs and removes empty paragraphs left behind by deleted red text. */
export function acceptLexoraEditSuggestions(editor: any): boolean {
  const state = editState.get(editor);
  if (!state) return false;
  const suggestionKey = getSuggestionKey(state.id);
  const hasMarks = editor.api.some({
    at: [],
    mode: 'all',
    match: (node: any) =>
      TextApi.isText(node) && node[suggestionKey]?.id === state.id,
  });
  if (!hasMarks) {
    editState.delete(editor);
    return false;
  }
  const { content, multiBlock, startBlockIndex, endBlockIndex } = state;
  acceptAISuggestions(editor);
  editor.tf.withoutSaving(() => {
    editor.tf.withoutNormalizing(() => {
      if (
        !multiBlock ||
        typeof startBlockIndex !== 'number' ||
        typeof endBlockIndex !== 'number'
      ) {
        return;
      }
      const blockEntry = editor.api.node([endBlockIndex]);
      if (blockEntry) {
        const blockText = NodeApi.string(blockEntry[0]);
        const suffix = blockText.startsWith(content)
          ? blockText.slice(content.length)
          : '';
        const lines = content
          .replace(/\r/g, '')
          .split('\n')
          .filter((line, index, all) => line.length > 0 || index === all.length - 1);
        if (!lines.length) lines.push('');
        if (suffix) lines[lines.length - 1] += suffix;
        editor.tf.replaceNodes(
          {
            ...(blockEntry[0] as any),
            children: [{ text: lines[0] }],
          },
          { at: [endBlockIndex] }
        );
        for (let index = 1; index < lines.length; index++) {
          editor.tf.insertNodes(
            {
              type: editor.getType(KEYS.p),
              children: [{ text: lines[index] }],
            },
            { at: [endBlockIndex + index] }
          );
        }
      }
      // Remove fully selected paragraphs before the green block; their red
      // originals were deleted and would otherwise remain as empty blocks.
      for (let index = endBlockIndex - 1; index >= startBlockIndex; index--) {
        const entry = editor.api.node([index]);
        if (entry && NodeApi.string(entry[0]).length === 0) {
          editor.tf.removeNodes({ at: [index] });
        }
      }
    });
  });
  editState.delete(editor);
  editor.getApi(AIChatPlugin).aiChat.hide();
  return true;
}

/** Revert only Lexora's custom full-selection suggestions (red original +
 * green rewrite) without touching user history. Used by Discard, Try again
 * and Insert below before they run Plate's own AI cleanup. */
export function discardLexoraEditSuggestions(editor: any): boolean {
  const state = editState.get(editor);
  if (!state) return false;
  const suggestionKey = getSuggestionKey(state.id);
  const entries = Array.from(
    editor.api.nodes({
      at: [],
      mode: 'all',
      match: (node: any) =>
        TextApi.isText(node) && node[suggestionKey]?.id === state.id,
    })
  ) as any[];
  if (!entries.length) {
    editState.delete(editor);
    return false;
  }
  editor.tf.withoutSaving(() => {
    editor.tf.withoutNormalizing(() => {
      // Remove green inserted nodes from the end first (paths of red originals
      // come before the green insertion and stay stable).
      const greenEntries = entries
        .filter(([node]) => node[suggestionKey]?.type === 'insert')
        .sort((a, b) => {
          const pa = a[1] as number[];
          const pb = b[1] as number[];
          for (let index = 0; index < Math.max(pa.length, pb.length); index++) {
            const diff = (pb[index] ?? 0) - (pa[index] ?? 0);
            if (diff !== 0) return diff;
          }
          return 0;
        });
      for (const [, path] of greenEntries) {
        if (editor.api.node(path)) editor.tf.removeNodes({ at: path });
      }
      // Unmark the red original text, restoring it in place.
      const redEntries = Array.from(
        editor.api.nodes({
          at: [],
          mode: 'all',
          match: (node: any) =>
            TextApi.isText(node) && node[suggestionKey]?.id === state.id,
        })
      ) as any[];
      for (const [, path] of redEntries) {
        if (!editor.api.node(path)) continue;
        editor.tf.unsetNodes(
          [KEYS.suggestion, suggestionKey, getTransientSuggestionKey()],
          { at: path }
        );
      }
    });
  });
  editState.delete(editor);
  return true;
}
