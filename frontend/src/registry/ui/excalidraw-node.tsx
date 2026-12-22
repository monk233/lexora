// @ts-nocheck
'use client';

import '@excalidraw/excalidraw/index.css';

import type { TExcalidrawElement } from '@platejs/excalidraw';
import type { PlateElementProps } from 'platejs/react';
import { PlateElement, useEditorRef, useReadOnly } from 'platejs/react';
import * as React from 'react';
import { useI18n } from '@/lib/i18n';

function findPathById(
  nodes: any[],
  id: string,
  base: number[] = []
): number[] | null {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node?.id === id) return [...base, i];
    if (Array.isArray(node?.children)) {
      const found = findPathById(node.children, id, [...base, i]);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Plate Excalidraw element.
 *
 * The official `useExcalidrawElement` hook writes data back synchronously from
 * Excalidraw's `onChange`, while the canvas is still mounting; under React 18
 * that replaces the Slate element while the block wrappers still hold the old
 * object, and Slate's `useSelected` throws "Unable to find the path for Slate
 * node". Here the canvas loads once per element id, user edits are debounced,
 * and the latest node is resolved by id before writing `data` back. Initial
 * mount callbacks are ignored until the user actually interacts with the
 * canvas.
 */
export function ExcalidrawElement(
  props: PlateElementProps<TExcalidrawElement>
) {
  const { children, element } = props;
  const editor = useEditorRef();
  const readOnly = useReadOnly();
  const { locale } = useI18n();
  const [Excalidraw, setExcalidraw] = React.useState<any>(null);
  const interactedRef = React.useRef(false);
  const pendingRef = React.useRef<any>(null);
  const timerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    let active = true;
    import('@excalidraw/excalidraw').then((comp) => {
      if (active) setExcalidraw(() => (comp as any).Excalidraw);
    });
    return () => {
      active = false;
    };
  }, []);

  const initialData = React.useMemo(
    () => ({
      appState: element.data?.state ? JSON.parse(JSON.stringify(element.data.state)) : undefined,
      elements: element.data?.elements ? JSON.parse(JSON.stringify(element.data.elements)) : [],
      scrollToContent: false,
    }),
    [element.id]
  );

  const flush = React.useCallback(() => {
    timerRef.current = null;
    const data = pendingRef.current;
    if (!data) return;
    const path = findPathById(editor.children as any[], element.id as string);
    if (!path) return;
    try {
      editor.tf.setNodes({ data }, { at: path });
    } catch (error) {
      console.warn('[notes] excalidraw save failed', error);
    }
  }, [editor, element.id]);

  const handleChange = React.useCallback(
    (elements: any, state: any) => {
      if (readOnly || !interactedRef.current) return;
      pendingRef.current = {
        elements: JSON.parse(JSON.stringify(elements ?? [])),
        state: JSON.parse(JSON.stringify(state ?? {})),
      };
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(flush, 350);
    },
    [flush, readOnly]
  );

  React.useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    []
  );

  return (
    <PlateElement {...props} className="my-3">
      <div
        className="lexora-excalidraw h-[480px] w-full overflow-hidden rounded-md border bg-white"
        contentEditable={false}
        onPointerDownCapture={() => {
          interactedRef.current = true;
        }}
        style={{ height: 480 }}
      >
        {Excalidraw ? (
          <Excalidraw
            autoFocus={false}
            initialData={initialData}
            langCode={locale === 'zh' ? 'zh-CN' : 'en'}
            onChange={readOnly ? undefined : handleChange}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-muted-foreground text-sm">
            Loading Excalidraw…
          </div>
        )}
      </div>
      {children}
    </PlateElement>
  );
}
