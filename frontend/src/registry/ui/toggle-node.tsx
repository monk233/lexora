// @ts-nocheck
'use client';

import { useEffect, useState } from 'react';

import { useToggleButton, useToggleButtonState } from '@platejs/toggle/react';
import { ChevronRight } from 'lucide-react';
import type { PlateElementProps } from 'platejs/react';
import { PlateElement, useEditorRef } from 'platejs/react';

import { Button } from '@/registry/ui/button';

/**
 * Official Plate toggle element. Native toggles use TogglePlugin's openIds /
 * indentation visibility. Legacy BlockNote `<details>` toggles (converted with
 * a `level` prop and nested children) keep a local open state + persisted
 * `open` field so their historical markup still collapses.
 */
export function ToggleElement(props: PlateElementProps) {
  const element = props.element;
  const editor = useEditorRef();
  const state = useToggleButtonState(element.id as string);
  const { buttonProps, open: pluginOpen } = useToggleButton(state);
  const legacy = typeof element.level === 'number';
  const [legacyOpen, setLegacyOpen] = useState(element.open !== false);

  useEffect(() => {
    setLegacyOpen(element.open !== false);
  }, [element.id, element.open]);

  const open = legacy ? legacyOpen : pluginOpen;

  const toggle = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (legacy) {
      const next = !legacyOpen;
      setLegacyOpen(next);
      try {
        const path = editor.api.findPath(element);
        if (path) editor.tf.setNodes({ open: next }, { at: path });
      } catch {
        /* local state still toggles */
      }
      return;
    }
    buttonProps?.onClick?.(event);
  };

  const children = legacy ? (
    <div
      className="nt-toggle-children"
      style={legacyOpen ? undefined : { display: 'none' }}
    >
      {props.children}
    </div>
  ) : (
    props.children
  );

  return (
    <PlateElement {...props} className="pl-6">
      <Button
        aria-expanded={open}
        className="absolute top-0 -left-0.5 size-6 cursor-pointer select-none items-center justify-center rounded-md p-px text-muted-foreground transition-colors hover:bg-accent [&_svg]:size-4"
        contentEditable={false}
        size="icon"
        variant="ghost"
        {...buttonProps}
        onClick={toggle}
      >
        <ChevronRight
          className={
            open
              ? 'rotate-90 transition-transform duration-75'
              : 'rotate-0 transition-transform duration-75'
          }
        />
      </Button>
      {children}
    </PlateElement>
  );
}
