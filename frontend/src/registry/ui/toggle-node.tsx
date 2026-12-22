// @ts-nocheck
'use client';

import * as React from 'react';

import type { PlateElementProps } from 'platejs/react';

import { ChevronRight } from 'lucide-react';
import { TogglePlugin } from '@platejs/toggle/react';
import { PlateElement, useEditorPlugin, useEditorRef } from 'platejs/react';

import { Button } from '@/registry/ui/button';

/**
 * Lexora toggle: local visibility + persisted `open` prop on the node.
 * This keeps legacy `<details open>` blocks expandable/collapsible and makes
 * freshly inserted toggles work even without a Plate-generated element id.
 */
export function ToggleElement(props: PlateElementProps) {
  const element = props.element;
  const editor = useEditorRef();
  const { api: toggleApi } = useEditorPlugin(TogglePlugin);
  const [open, setOpen] = React.useState(element.open !== false);
  const headingLevel = typeof element.level === "number" ? element.level : 0;

  React.useEffect(() => {
    setOpen(element.open !== false);
    if (typeof element.id === 'string' && element.open !== false) {
      try {
        toggleApi.toggle.toggleIds([element.id], true);
      } catch {
        // ignore: the local state still shows the content
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [element.id, element.open]);

  const handleToggle = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const next = !open;
    setOpen(next);
    if (typeof element.id === 'string') {
      try {
        toggleApi.toggle.toggleIds([element.id], next);
      } catch {
        // ignore: local state still toggles
      }
    }
    try {
      const path = editor.api.findPath(element);
      if (path) editor.tf.setNodes({ open: next }, { at: path });
    } catch {
      // The local state still toggles even if the node path is unavailable.
    }
  };

  return (
    <PlateElement
      {...props}
      className={
        "pl-6" +
        (headingLevel
          ? ` nt-toggle-heading nt-toggle-level-${Math.min(6, Math.max(1, headingLevel))}`
          : "")
      }
    >
      <Button
        size="icon"
        variant="ghost"
        className="-left-0.5 absolute top-0 size-6 cursor-pointer select-none items-center justify-center rounded-md p-px text-muted-foreground transition-colors hover:bg-accent [&_svg]:size-4"
        contentEditable={false}
        aria-expanded={open}
        onClick={handleToggle}
      >
        <ChevronRight
          className={
            open
              ? 'rotate-90 transition-transform duration-75'
              : 'rotate-0 transition-transform duration-75'
          }
        />
      </Button>
      <div
        className="nt-toggle-children"
        style={open ? undefined : { display: 'none' }}
      >
        {props.children}
      </div>
    </PlateElement>
  );
}
