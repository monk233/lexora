// @ts-nocheck
'use client';

/**
 * Lexora fork of Plate's `streamInsertChunk`.
 *
 * The upstream implementation assumes every inserted block survives Slate
 * normalization and computes `lastBlock = editor.api.node(getNextPath(path,
 * expectedCount))`. With MDX / list / table samples emitted by real models,
 * normalization can merge or drop chunks, making that path out of range; then
 * `lastBlock[1]` throws `Cannot read properties of undefined (reading '1')`.
 *
 * This version derives the inserted block count from the actual document
 * length, falls back to the last valid block, and resets stale `_blockPath`
 * instead of throwing. The caller still wraps it in try/catch + crash logging.
 */

import { AI_PREVIEW_KEY, hasAIPreview } from '@platejs/ai';
import {
  AIChatPlugin,
  getCurrentBlockPath,
  getInsertPreviewStart,
  isSameNode,
  nodesWithProps,
  streamDeserializeInlineMd,
  streamDeserializeMd,
  streamSerializeMd,
} from '@platejs/ai/react';
import { KEYS, NodeApi, PathApi } from 'platejs';

function getNextPath(path: number[], length: number): number[] {
  let result = path;
  for (let i = 0; i < length; i++) result = PathApi.next(result);
  return result;
}

function withPreviewElementProps(editor: any, options: any) {
  if (!hasAIPreview(editor)) return options;
  return {
    ...options,
    elementProps: {
      ...options.elementProps,
      [AI_PREVIEW_KEY]: true,
    },
  };
}

function pathOfLastChild(editor: any): { entry: any; path: number[] } | null {
  if (!editor.children?.length) return null;
  for (let i = editor.children.length - 1; i >= 0; i--) {
    const entry = editor.api.node([i]);
    if (entry) return { entry, path: [i] };
  }
  return null;
}

export function streamInsertChunkSafe(
  editor: any,
  chunk: string,
  options: any = {}
) {
  const insertOptions = withPreviewElementProps(editor, options);
  const { _blockChunks, _blockPath } = editor.getOptions(AIChatPlugin);

  if (_blockPath === null) {
    const blocks = streamDeserializeMd(editor, chunk);
    if (!blocks.length) return;
    const { path, startInEmptyParagraph } = getInsertPreviewStart(editor);
    let insertAt = path;
    if (!insertAt || (insertAt[0] >= editor.children.length && editor.children.length > 0)) {
      insertAt = [Math.max(0, editor.children.length - 1)];
    }
    if (startInEmptyParagraph && path) editor.tf.removeNodes({ at: path });
    if (insertAt[0] >= editor.children.length && editor.children.length > 0) {
      insertAt = [editor.children.length - 1];
    }

    editor.tf.insertNodes(nodesWithProps(editor, [blocks[0]], insertOptions), {
      at: insertAt,
      nextBlock: !startInEmptyParagraph,
      select: true,
    });
    const firstPath = getCurrentBlockPath(editor) ?? insertAt;
    editor.setOption(AIChatPlugin, '_blockPath', firstPath);
    editor.setOption(AIChatPlugin, '_blockChunks', chunk);

    if (blocks.length > 1) {
      const nextBlocks = blocks.slice(1);
      const before = editor.children.length;
      editor.tf.insertNodes(nodesWithProps(editor, nextBlocks, insertOptions), {
        at: firstPath,
        nextBlock: true,
        select: true,
      });
      const added = Math.max(0, editor.children.length - before);
      let lastPath = getNextPath(firstPath, added);
      let lastEntry: any = editor.api.node(lastPath);
      if (!lastEntry) {
        const fallback = pathOfLastChild(editor);
        if (fallback) {
          lastPath = fallback.path;
          lastEntry = fallback.entry;
        }
      }
      if (lastEntry) {
        editor.setOption(AIChatPlugin, '_blockPath', lastEntry[1]);
        editor.setOption(
          AIChatPlugin,
          '_blockChunks',
          streamSerializeMd(editor, { value: [lastEntry[0]] }, chunk)
        );
      } else {
        editor.setOption(AIChatPlugin, '_blockPath', null);
        editor.setOption(AIChatPlugin, '_blockChunks', '');
      }
    }
    return;
  }

  // _blockPath !== null: verify the block still exists before using it.
  const existing = editor.api.node(_blockPath);
  if (!existing) {
    editor.setOption(AIChatPlugin, '_blockPath', null);
    editor.setOption(AIChatPlugin, '_blockChunks', '');
    return streamInsertChunkSafe(editor, chunk, options);
  }

  const tempBlockChunks = _blockChunks + chunk;
  const tempBlocks = streamDeserializeMd(editor, tempBlockChunks);
  if (tempBlocks.length === 0) {
    console.warn(`unsupport md nodes: ${JSON.stringify(tempBlockChunks)}`);
    return;
  }

  if (tempBlocks.length === 1) {
    const currentBlock = existing[0];
    if (isSameNode(editor, currentBlock, tempBlocks[0])) {
      const chunkNodes = streamDeserializeInlineMd(editor, chunk);
      editor.tf.insertNodes(nodesWithProps(editor, chunkNodes, insertOptions), {
        at: editor.api.end(_blockPath),
        select: true,
      });
      const updated = editor.api.node(_blockPath)?.[0];
      if (updated) {
        const serializedBlock = streamSerializeMd(
          editor,
          { value: [updated] },
          tempBlockChunks
        );
        const blockText = NodeApi.string(tempBlocks[0]);
        if (serializedBlock === tempBlockChunks && blockText === serializedBlock) {
          editor.setOption(AIChatPlugin, '_blockChunks', tempBlockChunks);
        } else {
          editor.tf.replaceNodes(
            nodesWithProps(editor, [tempBlocks[0]], insertOptions),
            { at: _blockPath, select: true }
          );
          const serializedBlock2 = streamSerializeMd(
            editor,
            { value: [tempBlocks[0]] },
            tempBlockChunks
          );
          const specialType =
            tempBlocks[0].type === editor.getType(KEYS.codeBlock) ||
            tempBlocks[0].type === editor.getType(KEYS.table) ||
            tempBlocks[0].type === editor.getType(KEYS.equation);
          editor.setOption(
            AIChatPlugin,
            '_blockChunks',
            specialType ? tempBlockChunks : serializedBlock2
          );
        }
      }
    } else {
      const serializedBlock = streamSerializeMd(
        editor,
        { value: [tempBlocks[0]] },
        tempBlockChunks
      );
      editor.tf.replaceNodes(
        nodesWithProps(editor, [tempBlocks[0]], insertOptions),
        { at: _blockPath, select: true }
      );
      editor.setOption(AIChatPlugin, '_blockChunks', serializedBlock);
    }
    return;
  }

  editor.tf.replaceNodes(
    nodesWithProps(editor, [tempBlocks[0]], insertOptions),
    { at: _blockPath, select: true }
  );
  const before = editor.children.length;
  editor.tf.insertNodes(
    nodesWithProps(editor, tempBlocks.slice(1), insertOptions),
    { at: PathApi.next(_blockPath), select: true }
  );
  const added = Math.max(0, editor.children.length - before);
  let lastPath = getNextPath(_blockPath, added);
  let lastEntry: any = editor.api.node(lastPath);
  if (!lastEntry) {
    const fallback = pathOfLastChild(editor);
    if (fallback) {
      lastPath = fallback.path;
      lastEntry = fallback.entry;
    }
  }
  if (lastEntry) {
    editor.setOption(AIChatPlugin, '_blockPath', lastEntry[1]);
    editor.setOption(
      AIChatPlugin,
      '_blockChunks',
      streamSerializeMd(editor, { value: [lastEntry[0]] }, tempBlockChunks)
    );
  } else {
    editor.setOption(AIChatPlugin, '_blockPath', null);
    editor.setOption(AIChatPlugin, '_blockChunks', '');
  }
}

/** Continue-writing models occasionally restart the same sentence: first emit
 * a truncated prefix paragraph and then the full sentence again, or emit the
 * identical paragraph twice. Before the user accepts the purple preview,
 * collapse those duplicated preview blocks. Only preview blocks are touched;
 * original note content is never modified. */
export function normalizeContinueWritePreview(editor: any) {
  try {
    const children = editor.children as any[];
    const previewIndices: number[] = [];
    children.forEach((node, index) => {
      if (node && typeof node === 'object' && node[AI_PREVIEW_KEY]) {
        previewIndices.push(index);
      }
    });
    if (!previewIndices.length) return;
    const normalizedText = (index: number) =>
      NodeApi.string(children[index])
        .replace(/\u200b/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const remove = new Set<number>();
    const kept: number[] = [];
    for (const index of previewIndices) {
      const text = normalizedText(index);
      if (!text) {
        remove.add(index);
        continue;
      }
      if (kept.length) {
        const previousIndex = kept[kept.length - 1];
        const previous = normalizedText(previousIndex);
        if (text === previous) {
          remove.add(index);
          continue;
        }
        if (previous.length >= 8 && text.startsWith(previous)) {
          // Earlier paragraph was only a truncated prefix of this fuller one.
          remove.add(previousIndex);
          kept[kept.length - 1] = index;
          continue;
        }
        if (text.length >= 8 && previous.startsWith(text)) {
          remove.add(index);
          continue;
        }
      }
      kept.push(index);
    }
    if (!remove.size) return;
    editor.tf.withoutSaving(() => {
      editor.tf.withoutNormalizing(() => {
        for (const index of Array.from(remove).sort((a, b) => b - a)) {
          if (editor.api.node([index])) editor.tf.removeNodes({ at: [index] });
        }
      });
    });
  } catch (error) {
    // Never let cleanup hide the generated preview.
    console.warn('[notes] AI preview normalize failed', error);
  }
}
