// @ts-nocheck
'use client';

import * as React from 'react';
import { createPortal } from 'react-dom';
import {
  type FloatingToolbarState,
  flip,
  offset,
  useFloatingToolbar,
  useFloatingToolbarState,
} from '@platejs/floating';
import { KEYS } from 'platejs';
import {
  useEditorId,
  useEventEditorValue,
  usePluginOption,
} from 'platejs/react';

import { cn } from '@/lib/utils';
import { useNotesSelectionToolbar } from '@/lib/notes/notesSelectionToolbarContext';

import { Toolbar } from './toolbar';

/**
 * Official FloatingToolbar visuals/buttons, with React-18-safe positioning.
 * Plate's @floating-ui/react virtual reference stays at (0,0) in this
 * webview/React 18 setup, so compute the anchor from the real DOM selection
 * range and render fixed at that point (works for above/below flip + scroll).
 */
export function FloatingToolbar({
  children,
  className,
  state,
  ...props
}: React.ComponentProps<typeof Toolbar> & {
  state?: FloatingToolbarState;
}) {
  const editorId = useEditorId();
  const focusedEditorId = useEventEditorValue('focus');
  const configuredToolbar = useNotesSelectionToolbar();
  const isFloatingLinkOpen = !!usePluginOption({ key: KEYS.link }, 'mode');
  const isAIChatOpen = usePluginOption({ key: KEYS.aiChat }, 'open');

  const floatingToolbarState = useFloatingToolbarState({
    editorId,
    focusedEditorId,
    hideToolbar: isFloatingLinkOpen || isAIChatOpen,
    ...state,
    floatingOptions: {
      middleware: [
        offset(12),
        flip({
          fallbackPlacements: [
            'top-start',
            'top-end',
            'bottom-start',
            'bottom-end',
          ],
          padding: 12,
        }),
      ],
      placement: 'top',
      ...state?.floatingOptions,
    },
  });

  const { clickOutsideRef, hidden } = useFloatingToolbar(floatingToolbarState);
  const [rect, setRect] = React.useState<{ x: number; y: number; below: boolean } | null>(null);
  const [controlFocused, setControlFocused] = React.useState(false);
  const toolbarElementRef = React.useRef<HTMLDivElement | null>(null);
  const attachToolbarRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      toolbarElementRef.current = node;
      clickOutsideRef(node);
    },
    [clickOutsideRef]
  );

  React.useEffect(() => {
    const popupSelector =
      '[data-slot="notes-toolbar-overflow"], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="popover-content"], [data-radix-popper-content-wrapper], [role="alertdialog"], [data-slot="alert-dialog-content"], .nt-media-modal';
    const activeInToolbar = () => {
      const root = toolbarElementRef.current;
      const active = document.activeElement as HTMLElement | null;
      return Boolean(root && active && (root.contains(active) || active.closest(popupSelector)));
    };
    if (hidden && !controlFocused && !activeInToolbar()) {
      setRect(null);
      return;
    }
    let raf = 0;
    const update = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        // Dropdowns / popovers opened from the toolbar live in portals. While
        // the user types in one (e.g. the Turn-into search box), focus leaves
        // the editor and the DOM selection collapses; keep the toolbar
        // mounted so its portal stays open.
        const active = document.activeElement as HTMLElement | null;
        // Focusing controls inside the toolbar itself (e.g. the font-size
        // input) must not collapse/hide the toolbar either.
        const toolbarRoot = toolbarElementRef.current;
        if (active && toolbarRoot?.contains(active)) return;
        if (active?.closest(popupSelector)) return;
        const selection = window.getSelection();
        const node = selection?.anchorNode ?? null;
        const element = node instanceof Element ? node : node?.parentElement ?? null;
        if (
          !selection ||
          selection.rangeCount === 0 ||
          selection.isCollapsed ||
          !selection.toString().trim() ||
          !element?.closest('.nt-plate-content')
        ) {
          setRect(null);
          return;
        }
        const bounds = selection.getRangeAt(0).getBoundingClientRect();
        if (!bounds.width && !bounds.height) {
          setRect(null);
          return;
        }
        // The toolbar may be as wide as 80vw (all configured tools); clamp its
        // center by half that width so neither edge can leave the viewport.
        const half = window.innerWidth * 0.4;
        const x = Math.min(Math.max(bounds.left + bounds.width / 2, half), window.innerWidth - half);
        const below = bounds.top < 110;
        setRect({ x, y: below ? bounds.bottom + 12 : bounds.top - 12, below });
      });
    };
    document.addEventListener('selectionchange', update);
    document.addEventListener('mouseup', update, true);
    document.addEventListener('keyup', update, true);
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    update();
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      document.removeEventListener('selectionchange', update);
      document.removeEventListener('mouseup', update, true);
      document.removeEventListener('keyup', update, true);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [hidden, controlFocused]);

  const toolbarRoot = toolbarElementRef.current;
  const active = document.activeElement as HTMLElement | null;
  const keepOpenForToolbarControl = Boolean(
    hidden &&
      (controlFocused ||
        (toolbarRoot &&
          active &&
          (toolbarRoot.contains(active) ||
            active.closest(
              '[data-slot="notes-toolbar-overflow"], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="popover-content"], [data-radix-popper-content-wrapper], [role="alertdialog"], [data-slot="alert-dialog-content"], .nt-media-modal'
            ))))
  );
  if ((hidden && !keepOpenForToolbarControl) || !rect || configuredToolbar.length === 0) return null;

  return createPortal(
    <div
      ref={attachToolbarRef}
      onMouseDownCapture={() => setControlFocused(true)}
      onPointerDownCapture={() => setControlFocused(true)}
      onFocusCapture={() => setControlFocused(true)}
      onBlurCapture={(event) => {
        const next = event.relatedTarget as Node | null;
        const nextElement = next as HTMLElement | null;
        if (!next || (!event.currentTarget.contains(next) && !nextElement?.closest?.('[data-slot="notes-toolbar-overflow"], [data-radix-popper-content-wrapper], [data-slot="dropdown-menu-content"], .nt-media-modal'))) {
          setControlFocused(false);
        }
      }}
    >
      <Toolbar
        {...props}
        className={cn(
          'scrollbar-hide absolute z-50 overflow-x-auto whitespace-nowrap rounded-md border bg-popover p-1 opacity-100 shadow-md print:hidden',
          'max-w-[80vw]',
          className
        )}
        style={{
          position: 'fixed',
          left: rect.x,
          top: rect.y,
          transform: rect.below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
        }}
      >
        {children}
      </Toolbar>
    </div>,
    document.body
  );
}
