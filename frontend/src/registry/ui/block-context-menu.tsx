// @ts-nocheck
'use client';

import { AIChatPlugin } from '@platejs/ai/react';
import {
  BLOCK_CONTEXT_MENU_ID,
  BlockMenuPlugin,
  BlockSelectionPlugin,
} from '@platejs/selection/react';
import { KEYS, PathApi } from 'platejs';
import {
  useEditorPlugin,
  useEditorReadOnly,
  usePluginOption,
} from 'platejs/react';
import * as React from 'react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/registry/ui/context-menu';
import { useI18n } from '@/lib/i18n';
import { invokeSafe } from '@/lib/tauri';
import { translateEditorLabel } from '@/lib/notes/editorI18n';
import { getNotesContextMenuTarget } from '@/lib/notes/notesContextMenuTarget';
import {
  cloneClipboardValue,
  getNotesMediaClipboard,
  setNotesMediaClipboard,
} from '@/lib/notes/notesMediaClipboard';

type Value = 'askAI' | null;

function captionText(node: any): string {
  if (!Array.isArray(node?.caption)) return '';
  return node.caption
    .map((child: any) => String(child?.text ?? ''))
    .join('')
    .trim();
}

function findMediaNode(node: any): any | null {
  if (!node || typeof node !== 'object') return null;
  if ([KEYS.img, KEYS.video, KEYS.audio, KEYS.file].includes(node.type)) {
    return node;
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = findMediaNode(child);
      if (found) return found;
    }
  }
  return null;
}

function mediaClipboardText(node: any): string {
  const name = typeof node?.name === 'string' ? node.name.trim() : '';
  if (name) return name;
  const caption = captionText(node);
  if (caption) return caption;
  const url = typeof node?.url === 'string' ? node.url : '';
  if (url && !url.startsWith('data:')) return url;
  return String(node?.type || 'file');
}

function mediaFileHint(node: any): string {
  const name = typeof node?.name === 'string' ? node.name.trim() : '';
  if (name) return name;
  const caption = captionText(node);
  if (caption) return caption;
  const url = typeof node?.url === 'string' ? node.url : '';
  if (url && !url.startsWith('data:')) {
    const clean = url.split('?')[0] || url;
    return clean.split('/').pop() || '';
  }
  return '';
}

async function writeSystemClipboardText(text: string) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Older WebView may deny clipboard writes for a portaled menu action.
  }
}

export function BlockContextMenu({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const { api, editor } = useEditorPlugin(BlockMenuPlugin);
  const [value, setValue] = React.useState<Value>(null);
  const [clipboard, setClipboard] = React.useState({ text: '', html: '' });
  const readOnly = useEditorReadOnly();
  const openId = usePluginOption(BlockMenuPlugin, 'openId');
  const isOpen = openId === BLOCK_CONTEXT_MENU_ID;
  const contextBlockRef = React.useRef<string | null>(null);
  const blockSelection = editor.getApi(BlockSelectionPlugin).blockSelection;

  const readClipboard = React.useCallback(async () => {
    let text = '';
    let html = '';
    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          if (item.types.includes('text/html')) {
            html = await (await item.getType('text/html')).text();
          }
          if (item.types.includes('text/plain')) {
            text = await (await item.getType('text/plain')).text();
          }
        }
      }
      if (!text && !html && navigator.clipboard?.readText) {
        text = await navigator.clipboard.readText();
      }
    } catch {
      try {
        if (navigator.clipboard?.readText) {
          text = await navigator.clipboard.readText();
        }
      } catch {
        // Clipboard permission denied — keep both paste actions disabled.
      }
    }
    setClipboard({ text: text || '', html: html || '' });
  }, []);

  const hasTextSelection = () =>
    Boolean(editor.selection && editor.api.isExpanded());
  const selectedBlocks = () => blockSelection.getNodes({ sort: true });

  // Resolve the right-clicked block without changing the editor's caret or
  // text selection. The block id is captured before the contextmenu replay.
  const getTargetEntry = React.useCallback(() => {
    const blockId = contextBlockRef.current;
    if (blockId) {
      try {
        const entry = editor.api.node({
          at: [],
          match: (node: any) => node && typeof node === 'object' && node.id === blockId,
        });
        if (entry) return entry;
      } catch {
        // Fall back to the current caret block below.
      }
    }
    const selected = selectedBlocks();
    if (selected.length) return selected[selected.length - 1];
    const current = editor.api.block();
    return current ?? null;
  }, [editor]);

  const getPayload = React.useCallback(() => {
    if (hasTextSelection()) {
      return {
        kind: 'text' as const,
        text: editor.api.string(editor.selection),
        path: null,
        media: null,
      };
    }
    const entry = getTargetEntry();
    if (entry) {
      const [node, path] = entry;
      const media = findMediaNode(node);
      if (media) {
        return {
          kind: 'media' as const,
          text: mediaClipboardText(media),
          path,
          media,
        };
      }
      return {
        kind: 'text' as const,
        text: editor.api.string(path),
        path,
        media: null,
      };
    }
    return { kind: 'none' as const, text: '', path: null, media: null };
  }, [editor, getTargetEntry]);

  const copyPayload = React.useCallback(
    async (payload: ReturnType<typeof getPayload>) => {
      if (payload.kind === 'none') return false;
      if (payload.kind === 'media' && payload.media) {
        const media = cloneClipboardValue(payload.media);
        const plainText = payload.text;
        setNotesMediaClipboard({ node: media, plainText });
        const url = typeof payload.media.url === 'string' ? payload.media.url : '';
        let copiedToSystem = false;
        if (url) {
          try {
            const result = await invokeSafe('notes_copy_media_to_clipboard', {
              name: mediaFileHint(payload.media) || null,
              url,
              text: plainText,
            });
            copiedToSystem = result?.ok === true;
          } catch {
            copiedToSystem = false;
          }
        }
        if (!copiedToSystem) await writeSystemClipboardText(plainText);
        return true;
      }
      setNotesMediaClipboard(null);
      await writeSystemClipboardText(payload.text);
      return true;
    },
    []
  );

  const removePayload = React.useCallback(
    (payload: ReturnType<typeof getPayload>) => {
      if (hasTextSelection()) {
        editor.tf.delete();
      } else if (payload.path) {
        editor.tf.removeNodes({ at: payload.path });
      } else if (selectedBlocks().length) {
        blockSelection.removeNodes();
      } else {
        const block = editor.api.block();
        if (block) editor.tf.removeNodes({ at: block[1] });
      }
      editor.tf.focus();
    },
    [editor]
  );

  const copySelection = React.useCallback(async () => {
    const payload = getPayload();
    if (!payload.text && payload.kind !== 'media') return;
    await copyPayload(payload);
    void readClipboard();
  }, [copyPayload, getPayload, readClipboard]);

  const cutSelection = React.useCallback(async () => {
    const payload = getPayload();
    if (payload.kind !== 'none') {
      await copyPayload(payload);
      removePayload(payload);
    }
    void readClipboard();
  }, [copyPayload, getPayload, readClipboard, removePayload]);

  const deleteSelection = React.useCallback(() => {
    const payload = getPayload();
    removePayload(payload);
  }, [getPayload, removePayload]);

  const collapseBlockSelectionForPaste = React.useCallback(() => {
    if (!hasTextSelection() && selectedBlocks().length) {
      const blocks = selectedBlocks();
      const lastPath = blocks[blocks.length - 1][1];
      const end = editor.api.end(lastPath);
      if (end) editor.tf.select(end);
    }
    editor.tf.focus();
  }, [editor]);

  const pasteClipboard = React.useCallback(
    (plain: boolean) => {
      const text = clipboard.text;
      const copiedMedia = getNotesMediaClipboard();
      const mediaMatches =
        copiedMedia &&
        (clipboard.text === copiedMedia.plainText ||
          (!clipboard.text && !clipboard.html));
      if (!plain && copiedMedia && mediaMatches) {
        collapseBlockSelectionForPaste();
        const cloned = cloneClipboardValue(copiedMedia.node);
        const current = editor.api.block();
        try {
          if (current && editor.api.isEmpty(current[0])) {
            const [block, path] = current;
            editor.tf.removeNodes({ at: path });
            editor.tf.insertNodes(cloned, { at: path, select: true });
          } else if (current) {
            editor.tf.insertNodes(cloned, {
              at: PathApi.next(current[1]),
              select: true,
            });
          } else {
            editor.tf.insertNodes(cloned, { select: true });
          }
        } catch {
          // Fall back to normal text paste if the media node cannot be inserted.
        }
        editor.tf.focus();
        return;
      }
      if (!text && (plain || !clipboard.html)) return;
      collapseBlockSelectionForPaste();
      if (!plain && clipboard.html) {
        try {
          const data = new DataTransfer();
          data.setData('text/html', clipboard.html);
          if (text) data.setData('text/plain', text);
          editor.tf.insertData(data);
          return;
        } catch {
          // Fall through to plain text insertion.
        }
      }
      editor.tf.insertText(text);
    },
    [clipboard, editor]
  );

  const handleAlign = React.useCallback(
    (align: 'center' | 'left' | 'right') => {
      const entry = getTargetEntry();
      if (entry) {
        editor.tf.setNodes({ align }, { at: entry[1] });
        return;
      }
      const block = editor.api.block();
      if (block) editor.tf.setNodes({ align }, { at: block[1] });
    },
    [editor, getTargetEntry]
  );

  return (
    <ContextMenu
      modal={false}
      onOpenChange={(open) => {
        if (!open) api.blockMenu.hide();
      }}
    >
      <ContextMenuTrigger
        asChild
        onContextMenu={(event) => {
          contextBlockRef.current = getNotesContextMenuTarget();
          setValue(null);
          void readClipboard();
          try {
            editor.tf.focus({ preventScroll: true });
          } catch {
            // Keep the existing focus if the editor cannot be focused here.
          }
          setTimeout(() => {
            api.blockMenu.show(BLOCK_CONTEXT_MENU_ID, {
              x: event.clientX,
              y: event.clientY,
            });
          }, 0);
        }}
      >
        <div className="w-full">{children}</div>
      </ContextMenuTrigger>
      {isOpen && (
        <ContextMenuContent
          className="w-56"
          onOpenAutoFocus={(event) => {
            // Keep focus in the editor so the user's text caret remains
            // visible while the context menu is open.
            event.preventDefault();
            try {
              editor.tf.focus({ preventScroll: true });
            } catch {
              // Keep the current focus if refocusing is unavailable.
            }
          }}
          onPointerDown={(event) => {
            // Menu actions are handled on click; preventing the default
            // pointerdown focus transfer keeps the editor caret focused.
            event.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (value === 'askAI') {
              editor.getApi(AIChatPlugin).aiChat.show();
            } else {
              try {
                editor.tf.focus({ preventScroll: true });
              } catch {
                // Keep the current focus if refocusing is unavailable.
              }
            }
            setValue(null);
          }}
        >
          <ContextMenuGroup>
            <ContextMenuItem onClick={() => setValue('askAI')}>
              {translateEditorLabel(t, 'Ask AI')}
            </ContextMenuItem>
            <ContextMenuItem disabled={readOnly} onClick={() => void cutSelection()}>
              {t('notes.editor.blockMenu.cut')}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => void copySelection()}>
              {t('notes.editor.blockMenu.copy')}
            </ContextMenuItem>
            <ContextMenuItem
              disabled={
                readOnly ||
                (!clipboard.text && !clipboard.html && !getNotesMediaClipboard())
              }
              onClick={() => pasteClipboard(false)}
            >
              {t('notes.editor.blockMenu.paste')}
            </ContextMenuItem>
            <ContextMenuItem
              disabled={readOnly || !clipboard.text.trim()}
              onClick={() => pasteClipboard(true)}
            >
              {t('notes.editor.blockMenu.pastePlain')}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuGroup>
            <ContextMenuItem disabled={readOnly} onClick={() => handleAlign('left')}>
              {t('notes.editor.blockMenu.alignLeft')}
            </ContextMenuItem>
            <ContextMenuItem disabled={readOnly} onClick={() => handleAlign('center')}>
              {t('notes.editor.blockMenu.alignCenter')}
            </ContextMenuItem>
            <ContextMenuItem disabled={readOnly} onClick={() => handleAlign('right')}>
              {t('notes.editor.blockMenu.alignRight')}
            </ContextMenuItem>
            <ContextMenuItem disabled={readOnly} onClick={deleteSelection}>
              {t('notes.editor.blockMenu.delete')}
            </ContextMenuItem>
          </ContextMenuGroup>
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}
