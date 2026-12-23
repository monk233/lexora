// @ts-nocheck
'use client';

import { AIChatPlugin } from '@platejs/ai/react';
import {
  BLOCK_CONTEXT_MENU_ID,
  BlockMenuPlugin,
  BlockSelectionPlugin,
} from '@platejs/selection/react';
import { KEYS } from 'platejs';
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
import { useIsTouchDevice } from '@/registry/hooks/use-is-touch-device';
import { useI18n } from '@/lib/i18n';
import { translateEditorLabel } from '@/lib/notes/editorI18n';

type Value = 'askAI' | null;

export function BlockContextMenu({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const { api, editor } = useEditorPlugin(BlockMenuPlugin);
  const [value, setValue] = React.useState<Value>(null);
  const [clipboard, setClipboard] = React.useState({ text: '', html: '' });
  const isTouch = useIsTouchDevice();
  const readOnly = useEditorReadOnly();
  const openId = usePluginOption(BlockMenuPlugin, 'openId');
  const isOpen = openId === BLOCK_CONTEXT_MENU_ID;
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

  const selectedBlocks = () => blockSelection.getNodes({ sort: true });
  const hasTextSelection = () => Boolean(editor.selection && editor.api.isExpanded());
  const selectedText = () => {
    if (hasTextSelection()) return editor.api.string(editor.selection);
    const blocks = selectedBlocks();
    if (blocks.length) {
      return blocks.map(([, path]) => editor.api.string(path)).join('\n');
    }
    const block = editor.api.block();
    return block ? editor.api.string(block[1]) : '';
  };

  const copySelection = React.useCallback(async () => {
    const text = selectedText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Older WebView may deny clipboard writes for a portaled menu action.
    }
    void readClipboard();
  }, [editor]);

  const deleteSelection = React.useCallback(() => {
    if (hasTextSelection()) {
      editor.tf.delete();
    } else if (selectedBlocks().length) {
      blockSelection.removeNodes();
    } else {
      const block = editor.api.block();
      if (block) editor.tf.removeNodes({ at: block[1] });
    }
    editor.tf.focus();
  }, [editor]);

  const cutSelection = React.useCallback(async () => {
    const text = selectedText();
    if (text) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Still remove the selection if clipboard write is unavailable.
      }
    }
    deleteSelection();
    void readClipboard();
  }, [editor]);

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
      const blocks = selectedBlocks();
      if (blocks.length) {
        editor
          .getTransforms(BlockSelectionPlugin)
          .blockSelection.setNodes({ align });
        return;
      }
      const block = editor.api.block();
      if (block) editor.tf.setNodes({ align }, { at: block[1] });
    },
    [editor]
  );

  if (isTouch) {
    return children;
  }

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
          setValue(null);
          void readClipboard();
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
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            editor.getApi(BlockSelectionPlugin).blockSelection.focus();
            if (value === 'askAI') {
              editor.getApi(AIChatPlugin).aiChat.show();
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
              disabled={readOnly || (!clipboard.text && !clipboard.html)}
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
