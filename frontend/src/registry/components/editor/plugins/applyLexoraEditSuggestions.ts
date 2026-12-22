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

import { AIChatPlugin, applyAISuggestions } from '@platejs/ai/react';
import {
  BaseSuggestionPlugin,
  getSuggestionKey,
  getTransientSuggestionKey,
} from '@platejs/suggestion';
import { KEYS, TextApi } from 'platejs';

const editState = new WeakMap<
  any,
  {
    id: string;
    removeData: any;
    insertData: any;
    userId: string;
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
  for (let index = entries.length - 1; index >= 1; index--) {
    editor.tf.removeNodes({ at: entries[index][1] });
  }
  editor.tf.setNodes({ text: content }, { at: entries[0][1] });
}

export function applyLexoraEditSuggestions(
  editor: any,
  content: string,
  { isFirst = false }: { isFirst?: boolean } = {}
) {
  const chatSelection = editor.getOption(AIChatPlugin, 'chatSelection');

  // Multi-block / block selection still uses Plate's native diff so complex
  // structural suggestions remain supported there.
  let singleBlock = !!chatSelection;
  if (singleBlock) {
    try {
      const blocks = editor.api.blocks({ at: chatSelection });
      if (!blocks || blocks.length !== 1) singleBlock = false;
    } catch {
      singleBlock = false;
    }
  }
  if (!singleBlock || !chatSelection) {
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
    const suggestionKey = getSuggestionKey(id);
    state = { id, removeData, insertData, userId };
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
          { at: range.focus, select: false }
        );
      });
    });
    return;
  }

  const suggestionKey = getSuggestionKey(state.id);
  editor.tf.withoutSaving(() => {
    editor.tf.withoutNormalizing(() => {
      updateGreenText(editor, suggestionKey, content);
    });
  });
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
