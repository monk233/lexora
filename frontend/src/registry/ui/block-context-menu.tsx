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
import { setBlockType } from '@/registry/components/editor/transforms';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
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
  const [imageMenu, setImageMenu] = React.useState(false);
  const isTouch = useIsTouchDevice();
  const readOnly = useEditorReadOnly();
  const openId = usePluginOption(BlockMenuPlugin, 'openId');
  const isOpen = openId === BLOCK_CONTEXT_MENU_ID;

  const handleTurnInto = React.useCallback(
    (type: string) => {
      editor
        .getApi(BlockSelectionPlugin)
        .blockSelection.getNodes()
        .forEach(([, path]) => {
          setBlockType(editor, type, { at: path });
        });
    },
    [editor]
  );

  const handleAlign = React.useCallback(
    (align: 'center' | 'left' | 'right') => {
      editor
        .getTransforms(BlockSelectionPlugin)
        .blockSelection.setNodes({ align });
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
        if (!open) {
          api.blockMenu.hide();
        }
      }}
    >
      <ContextMenuTrigger
        asChild
        onContextMenu={(event) => {
          const dataset = (event.target as HTMLElement).dataset;
          const disabled =
            dataset?.slateEditor === 'true' ||
            readOnly ||
            dataset?.plateOpenContextMenu === 'false';

          if (disabled) return event.preventDefault();
          setImageMenu(Boolean((event.target as HTMLElement).closest('.slate-img')));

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
          className={imageMenu ? "w-auto min-w-[168px]" : "w-64"}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            editor.getApi(BlockSelectionPlugin).blockSelection.focus();

            if (value === 'askAI') {
              editor.getApi(AIChatPlugin).aiChat.show();
            }

            setValue(null);
          }}
        >
          {imageMenu ? (
            <ContextMenuGroup>
              <ContextMenuItem
                onClick={() => {
                  setValue('askAI');
                }}
              >
                {translateEditorLabel(t, 'Ask AI')}
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => {
                  editor
                    .getTransforms(BlockSelectionPlugin)
                    .blockSelection.removeNodes();
                  editor.tf.focus();
                }}
              >
                {t('notes.editor.blockMenu.delete')}
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => {
                  editor
                    .getTransforms(BlockSelectionPlugin)
                    .blockSelection.duplicate();
                }}
              >
                {t('notes.editor.code.copy')}
              </ContextMenuItem>
              <ContextMenuSub>
                <ContextMenuSubTrigger>{t('notes.editor.blockMenu.align')}</ContextMenuSubTrigger>
                <ContextMenuSubContent className="w-48">
                  <ContextMenuItem onClick={() => handleAlign('left')}>
                    {t('notes.editor.blockMenu.alignLeft')}
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => handleAlign('center')}>
                    {t('notes.editor.blockMenu.alignCenter')}
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => handleAlign('right')}>
                    {t('notes.editor.blockMenu.alignRight')}
                  </ContextMenuItem>
                </ContextMenuSubContent>
              </ContextMenuSub>
            </ContextMenuGroup>
          ) : (
            <>
              <ContextMenuGroup>
                <ContextMenuItem
                  onClick={() => {
                    setValue('askAI');
                  }}
                >
                  {translateEditorLabel(t, 'Ask AI')}
                </ContextMenuItem>
                <ContextMenuItem
                  onClick={() => {
                    editor
                      .getTransforms(BlockSelectionPlugin)
                      .blockSelection.removeNodes();
                    editor.tf.focus();
                  }}
                >
                  {t('notes.editor.blockMenu.delete')}
                </ContextMenuItem>
                <ContextMenuItem
                  onClick={() => {
                    editor
                      .getTransforms(BlockSelectionPlugin)
                      .blockSelection.duplicate();
                  }}
                >
                  {t('notes.editor.blockMenu.duplicate')}
                </ContextMenuItem>
                <ContextMenuSub>
                  <ContextMenuSubTrigger>{translateEditorLabel(t, 'Turn into')}</ContextMenuSubTrigger>
                  <ContextMenuSubContent className="w-48">
                    <ContextMenuItem onClick={() => handleTurnInto(KEYS.p)}>
                      {t('notes.editor.blockMenu.paragraph')}
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => handleTurnInto(KEYS.h1)}>
                      {translateEditorLabel(t, 'Heading 1')}
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => handleTurnInto(KEYS.h2)}>
                      {translateEditorLabel(t, 'Heading 2')}
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => handleTurnInto(KEYS.h3)}>
                      {translateEditorLabel(t, 'Heading 3')}
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => handleTurnInto(KEYS.blockquote)}>
                      {translateEditorLabel(t, 'Blockquote')}
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => handleTurnInto(KEYS.codeDrawing)}>
                      {translateEditorLabel(t, 'Code Drawing')}
                    </ContextMenuItem>
                  </ContextMenuSubContent>
                </ContextMenuSub>
              </ContextMenuGroup>

              <ContextMenuGroup>
                <ContextMenuItem
                  onClick={() =>
                    editor
                      .getTransforms(BlockSelectionPlugin)
                      .blockSelection.setIndent(1)
                  }
                >
                  {t('notes.editor.blockMenu.indent')}
                </ContextMenuItem>
                <ContextMenuItem
                  onClick={() =>
                    editor
                      .getTransforms(BlockSelectionPlugin)
                      .blockSelection.setIndent(-1)
                  }
                >
                  {t('notes.editor.blockMenu.outdent')}
                </ContextMenuItem>
                <ContextMenuSub>
                  <ContextMenuSubTrigger>{t('notes.editor.blockMenu.align')}</ContextMenuSubTrigger>
                  <ContextMenuSubContent className="w-48">
                    <ContextMenuItem onClick={() => handleAlign('left')}>
                      {t('notes.editor.blockMenu.alignLeft')}
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => handleAlign('center')}>
                      {t('notes.editor.blockMenu.alignCenter')}
                    </ContextMenuItem>
                    <ContextMenuItem onClick={() => handleAlign('right')}>
                      {t('notes.editor.blockMenu.alignRight')}
                    </ContextMenuItem>
                  </ContextMenuSubContent>
                </ContextMenuSub>
              </ContextMenuGroup>
            </>
          )}
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}
