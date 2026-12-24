// @ts-nocheck
'use client';

import type { DropdownMenuProps } from '@radix-ui/react-dropdown-menu';
import { DropdownMenuItemIndicator } from '@radix-ui/react-dropdown-menu';
import {
  CheckIcon,
  ChevronRightIcon,
  Code2,
  Columns3Icon,
  FileCodeIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  Heading4Icon,
  Heading5Icon,
  Heading6Icon,
  ListIcon,
  ListOrderedIcon,
  PilcrowIcon,
  QuoteIcon,
  SearchIcon,
  SquareIcon,
} from 'lucide-react';
import type { TElement } from 'platejs';
import { KEYS } from 'platejs';
import { useEditorRef, useSelectionFragmentProp } from 'platejs/react';
import * as React from 'react';
import { getBlockType, setBlockType } from '@/registry/components/editor/transforms';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/registry/ui/dropdown-menu';

import { ToolbarButton, ToolbarMenuGroup } from './toolbar';
import { useI18n } from '@/lib/i18n';
import { translateEditorLabel } from '@/lib/notes/editorI18n';

let toolbarPointerDown = false;
if (typeof window !== 'undefined') {
  const markDown = () => {
    toolbarPointerDown = true;
  };
  const markUp = () => {
    toolbarPointerDown = false;
  };
  window.addEventListener('pointerdown', markDown, true);
  window.addEventListener('pointerup', markUp, true);
  window.addEventListener('pointercancel', markUp, true);
}

function hasVisibleToolbarPopup() {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="popover-content"], [data-radix-popper-content-wrapper], [role="alertdialog"]'
    )
  ).some((el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.visibility !== 'hidden' &&
      style.display !== 'none'
    );
  });
}

function restoreEditorFocusAfterTurnInto(editor: any) {
  const attempt = () => {
    if (hasVisibleToolbarPopup()) return;
    if (toolbarPointerDown) {
      let released = false;
      const waitRelease = () => {
        if (released) return;
        released = true;
        window.removeEventListener('pointerup', waitRelease, true);
        window.removeEventListener('pointercancel', waitRelease, true);
        // Let the pointerup's click event mount any newly selected toolbar
        // popup before deciding whether focus should return to the editor.
        window.setTimeout(attempt, 160);
      };
      window.addEventListener('pointerup', waitRelease, true);
      window.addEventListener('pointercancel', waitRelease, true);
      return;
    }
    editor.tf.focus();
  };
  window.setTimeout(attempt, 70);
}

export const turnIntoItems = [
  {
    icon: <PilcrowIcon />,
    keywords: ['paragraph'],
    label: 'Text',
    value: KEYS.p,
  },
  {
    icon: <Heading1Icon />,
    keywords: ['title', 'h1'],
    label: 'Heading 1',
    value: 'h1',
  },
  {
    icon: <Heading2Icon />,
    keywords: ['subtitle', 'h2'],
    label: 'Heading 2',
    value: 'h2',
  },
  {
    icon: <Heading3Icon />,
    keywords: ['subtitle', 'h3'],
    label: 'Heading 3',
    value: 'h3',
  },
  {
    icon: <Heading4Icon />,
    keywords: ['subtitle', 'h4'],
    label: 'Heading 4',
    value: 'h4',
  },
  {
    icon: <Heading5Icon />,
    keywords: ['subtitle', 'h5'],
    label: 'Heading 5',
    value: 'h5',
  },
  {
    icon: <Heading6Icon />,
    keywords: ['subtitle', 'h6'],
    label: 'Heading 6',
    value: 'h6',
  },
  {
    icon: <ListIcon />,
    keywords: ['unordered', 'ul', '-'],
    label: 'Bulleted list',
    value: KEYS.ul,
  },
  {
    icon: <ListOrderedIcon />,
    keywords: ['ordered', 'ol', '1'],
    label: 'Numbered list',
    value: KEYS.ol,
  },
  {
    icon: <SquareIcon />,
    keywords: ['checklist', 'task', 'checkbox', '[]'],
    label: 'To-do list',
    value: KEYS.listTodo,
  },
  {
    icon: <ChevronRightIcon />,
    keywords: ['collapsible', 'expandable'],
    label: 'Toggle list',
    value: KEYS.toggle,
  },
  {
    icon: <FileCodeIcon />,
    keywords: ['```'],
    label: 'Code',
    value: KEYS.codeBlock,
  },
  {
    icon: <Code2 />,
    keywords: [
      'code-drawing',
      'diagram',
      'plantuml',
      'graphviz',
      'flowchart',
      'mermaid',
    ],
    label: 'Code Drawing',
    value: KEYS.codeDrawing,
  },
  {
    icon: <QuoteIcon />,
    keywords: ['citation', 'blockquote', '>'],
    label: 'Quote',
    value: KEYS.blockquote,
  },
  {
    icon: <Columns3Icon />,
    label: '3 columns',
    value: 'action_three_columns',
  },
];

export function TurnIntoToolbarButton(props: DropdownMenuProps) {
  const editor = useEditorRef();
  const { t } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');

  const value = useSelectionFragmentProp({
    defaultValue: KEYS.p,
    getProp: (node) => getBlockType(node as TElement),
  });
  const selectedItem = React.useMemo(
    () =>
      turnIntoItems.find((item) => item.value === (value ?? KEYS.p)) ??
      turnIntoItems[0],
    [value]
  );
  const normalizedQuery = query.trim().toLowerCase();
  const filteredItems = React.useMemo(() => {
    if (!normalizedQuery) return turnIntoItems;
    return turnIntoItems.filter((item) =>
      [
        translateEditorLabel(t, item.label),
        item.label,
        ...(item.keywords || []),
        item.value,
      ].some((text) => String(text).toLowerCase().includes(normalizedQuery))
    );
  }, [normalizedQuery, t]);

  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
      open={open}
      {...props}
    >
      <DropdownMenuTrigger asChild>
        <ToolbarButton
          className="w-auto whitespace-nowrap !min-w-0"
          isDropdown
          pressed={open}
          tooltip={translateEditorLabel(t, 'Turn into')}
        >
          {translateEditorLabel(t, selectedItem.label)}
        </ToolbarButton>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        className="ignore-click-outside/toolbar w-auto !min-w-0 p-1"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          restoreEditorFocusAfterTurnInto(editor);
        }}
      >
        <div className="px-2 pb-1 pt-0.5 font-semibold text-muted-foreground text-xs">
          {translateEditorLabel(t, 'Turn into')}
        </div>
        <div className="px-1 pb-1">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              autoFocus
              type="search"
              size={1}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('notes.editor.turnInto.search')}
              aria-label={t('notes.editor.turnInto.search')}
              data-testid="turn-into-search"
              spellCheck={false}
              className="h-8 w-full rounded-md border border-input bg-transparent pr-2 pl-7 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  event.stopPropagation();
                  const content = (event.currentTarget as HTMLElement).closest(
                    '[data-slot="dropdown-menu-content"]'
                  );
                  content
                    ?.querySelector<HTMLElement>('[data-slot="dropdown-menu-radio-item"]')
                    ?.focus();
                  return;
                }
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.stopPropagation();
                  const first = filteredItems[0];
                  if (first) {
                    setBlockType(editor, first.value);
                    setQuery('');
                    setOpen(false);
                  }
                  return;
                }
                if (event.key === 'Escape' || event.key === 'Tab') return;
                event.stopPropagation();
              }}
            />
          </div>
        </div>
        <div
          className="overflow-y-auto"
          style={{ maxHeight: 160 }}
          data-testid="turn-into-list"
        >
          {filteredItems.length > 0 ? (
            <ToolbarMenuGroup
              className="!my-0"
              onValueChange={(type) => {
                setBlockType(editor, type);
              }}
              value={value}
            >
              {filteredItems.map(({ icon, label, value: itemValue }) => (
                <DropdownMenuRadioItem
                  className="w-auto !min-w-0 whitespace-nowrap pl-2 pr-6 *:first:[span]:hidden"
                  key={itemValue}
                  value={itemValue}
                >
                  <span className="pointer-events-none absolute right-2 flex size-3.5 items-center justify-center">
                    <DropdownMenuItemIndicator>
                      <CheckIcon />
                    </DropdownMenuItemIndicator>
                  </span>
                  {icon}
                  {translateEditorLabel(t, label)}
                </DropdownMenuRadioItem>
              ))}
            </ToolbarMenuGroup>
          ) : (
            <div className="px-2 py-4 text-center text-muted-foreground text-xs">
              {t('notes.editor.slash.noResults')}
            </div>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
