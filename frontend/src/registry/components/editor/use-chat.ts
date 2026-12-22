// @ts-nocheck
'use client';

/**
 * Lexora transport for Plate's official AIKit.
 *
 * The upstream demo streams from a Next.js `/api/ai/command` route through
 * Vercel AI SDK. Here the same AI SDK UI-message stream protocol is fed by
 * Lexora's existing Rust chat engine via `notesAiAPI` (notes_ai_send), so all
 * official AIChatPlugin behaviour (inline insert previews, selection chat
 * panel, accept/discard/replace/insert below/try again) works unchanged.
 */

import * as React from 'react';

import { useChat as useBaseChat } from '@ai-sdk/react';
import { AIChatPlugin } from '@platejs/ai/react';
import { DefaultChatTransport } from 'ai';
import { useEditorRef, usePluginOption } from 'platejs/react';

import { extractNotesAiContext } from '@/components/notes/plateMarkdown';
import { addCrashBreadcrumb } from '@/lib/crashLog';
import { notesAiAPI } from '@/lib/notes/aiApi';
import { aiChatPlugin } from '@/registry/components/editor/plugins/ai-kit';

export type ToolName = 'comment' | 'edit' | 'generate';
export type ChatMessage = any;
export type Chat = any;

function extractInput(messages: any[]): string {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const message = list[i];
    if (!message || message.role !== 'user') continue;
    if (Array.isArray(message.parts)) {
      const text = message.parts
        .filter((part: any) => part && part.type === 'text' && typeof part.text === 'string')
        .map((part: any) => part.text)
        .join('');
      if (text.trim()) return text;
    }
    if (typeof message.content === 'string' && message.content.trim()) return message.content;
  }
  return '';
}

function buildLexoraPrompt(messages: any[], ctx: any): string {
  const rawInstruction = extractInput(messages).trim() || 'Help improve or continue this note.';
  const { text: contextText, hasSelection } = extractNotesAiContext(ctx?.children, ctx?.selection);
  const toolName = ctx?.toolName || 'generate';
  const preamble = [
    "You are Lexora's note-writing assistant.",
    'Return ONLY the final content that should be written into the note, with no explanations, preface, quotes or Markdown code fences.',
    'Preserve Markdown formatting and structure whenever it helps.',
  ].join(' ');
  const sourceLabel = hasSelection
    ? 'Selected note content (the response replaces exactly this selection):'
    : 'Current note context around the cursor:';
  // Plate's built-in skill prompts use `{editor}` (and `<Document>{editor}</Document>`)
  // for the editor context. The official demo resolves those server-side; the
  // Lexora transport has to do it here, otherwise models receive the literal
  // placeholder and skills such as Continue writing / Add a summary / Explain
  // appear broken.
  const referencesEditor = /\{editor\}/.test(rawInstruction);
  const instruction = rawInstruction.replace(/\{editor\}/g, contextText.trim());
  const task =
    toolName === 'edit'
      ? `Apply this editing instruction to the content and return the complete edited replacement:\n${instruction}`
      : instruction;
  const contextBlock =
    contextText.trim() && !referencesEditor
      ? `\n\n${sourceLabel}\n${contextText}`
      : '';
  return `${preamble}\n\nTask:\n${task}${contextBlock}`;
}

function finishChunks(write: (chunk: any) => void, messageId: string, raw: (line: string) => void) {
  write({ type: 'text-end', id: messageId });
  write({ type: 'finish-step' });
  write({ type: 'finish' });
  raw('data: [DONE]\n\n');
}

async function createLexoraResponse({
  body,
  signal,
}: {
  body: any;
  signal?: AbortSignal | null;
}): Promise<Response> {
  const encoder = new TextEncoder();
  const ctx = body?.ctx || {};
  const messages = body?.messages || [];
  const prompt = buildLexoraPrompt(messages, ctx);
  addCrashBreadcrumb('ai.request.start', {
    toolName: ctx?.toolName || 'generate',
    mode: ctx?.mode || '',
    promptChars: prompt.length,
    hasSelection: !!ctx?.selection,
  });
  const requestId = `notes-ai-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const messageId = `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let off: (() => void) | undefined;
      const raw = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          closed = true;
        }
      };
      const write = (chunk: any) => {
        if (closed) return;
        raw(`data: ${JSON.stringify(chunk)}\n\n`);
      };
      const close = () => {
        if (closed) return;
        closed = true;
        off?.();
        off = undefined;
        signal?.removeEventListener?.('abort', onAbort);
        try {
          controller.close();
        } catch {
          /* stream already closed */
        }
      };
      const onAbort = () => {
        if (closed) return;
        addCrashBreadcrumb('ai.request.abort', { requestId });
        finished = true;
        void notesAiAPI.abort(requestId);
        finishChunks(write, messageId, raw);
        close();
      };
      let finished = false;
      signal?.addEventListener?.('abort', onAbort, { once: true });

      write({ type: 'start' });
      write({ type: 'start-step' });
      write({ type: 'text-start', id: messageId });

      off = notesAiAPI.onStreamEvent((payload) => {
        if (!payload || payload.requestId !== requestId || finished) return;
        if (payload.type === 'chunk') {
          if (payload.text) write({ type: 'text-delta', id: messageId, delta: payload.text });
          return;
        }
        if (payload.type === 'error') {
          addCrashBreadcrumb('ai.request.error', { message: String(payload.message || '').slice(0, 400) });
          finished = true;
          const errorText = payload.message || 'AI request failed';
          write({ type: 'error', errorText });
          write({ type: 'text-end', id: messageId });
          write({ type: 'finish-step' });
          write({ type: 'finish' });
          raw('data: [DONE]\n\n');
          close();
          return;
        }
        if (payload.type === 'done') {
          addCrashBreadcrumb('ai.request.done', { elapsedMs: payload.elapsedMs });
          finished = true;
          finishChunks(write, messageId, raw);
          close();
        }
      });

      void notesAiAPI
        .send(requestId, [{ role: 'user', content: prompt }])
        .then((result) => {
          if (!result?.ok && !finished) {
            addCrashBreadcrumb('ai.request.sendFailed', { error: String(result?.error || '').slice(0, 300) });
            finished = true;
            write({
              type: 'error',
              errorText: result?.error || 'AI request failed',
            });
            write({ type: 'text-end', id: messageId });
            write({ type: 'finish-step' });
            write({ type: 'finish' });
            raw('data: [DONE]\n\n');
            close();
          }
        })
        .catch((error) => {
          if (finished) return;
          addCrashBreadcrumb('ai.request.exception', { message: String(error?.message || error).slice(0, 400) });
          finished = true;
          write({ type: 'error', errorText: String(error?.message || error) });
          write({ type: 'text-end', id: messageId });
          write({ type: 'finish-step' });
          write({ type: 'finish' });
          raw('data: [DONE]\n\n');
          close();
        });
    },
    cancel() {
      void notesAiAPI.abort(requestId);
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    },
  });
}

export const useChat = () => {
  const editor = useEditorRef();
  const options = usePluginOption(aiChatPlugin, 'chatOptions') as any;

  const transport = React.useMemo(
    () =>
      new DefaultChatTransport({
        api: options?.api || '/lexora-notes-ai',
        fetch: (async (_input: any, init: any) => {
          const body = JSON.parse(init?.body || '{}');
          return createLexoraResponse({ body, signal: init?.signal });
        }) as any,
      }),
    [options?.api]
  );

  const baseChat = useBaseChat({
    id: 'editor',
    transport,
  });

  const chat = {
    ...baseChat,
    _abortFakeStream: () => {
      try {
        baseChat.stop?.();
      } catch {
        /* no-op */
      }
    },
  };

  React.useEffect(() => {
    editor.setOption(AIChatPlugin, 'chat', chat as any);
    // Same dependency shape as the official Plate hook: publish new chat
    // state to the AI plugin whenever messages/status/error change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.status, chat.messages, chat.error]);

  return chat;
};
