// @ts-nocheck
'use client';

import type { DropdownMenuProps } from '@radix-ui/react-dropdown-menu';
import {
  AudioLinesIcon,
  FileUpIcon,
  FilmIcon,
  ImageIcon,
  Link2,
  UploadCloud,
  X,
} from 'lucide-react';
import { isUrl, KEYS } from 'platejs';
import { useEditorRef } from 'platejs/react';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useFilePicker } from 'use-file-picker';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/registry/ui/dropdown-menu';
import { insertMediaFiles } from '@/components/notes/plateMediaInsert';
import { useI18n } from '@/lib/i18n';

import {
  ToolbarSplitButton,
  ToolbarSplitButtonPrimary,
  ToolbarSplitButtonSecondary,
} from './toolbar';

const MEDIA_CONFIG: Record<
  string,
  {
    accept: string[];
    icon: React.ReactNode;
    title: string;
    tooltip: string;
  }
> = {
  [KEYS.audio]: {
    accept: ['audio/*'],
    icon: <AudioLinesIcon className="size-4" />,
    title: 'Insert Audio',
    tooltip: 'Audio',
  },
  [KEYS.file]: {
    accept: ['*'],
    icon: <FileUpIcon className="size-4" />,
    title: 'Insert File',
    tooltip: 'File',
  },
  [KEYS.img]: {
    accept: ['image/*'],
    icon: <ImageIcon className="size-4" />,
    title: 'Insert Image',
    tooltip: 'Image',
  },
  [KEYS.video]: {
    accept: ['video/*'],
    icon: <FilmIcon className="size-4" />,
    title: 'Insert Video',
    tooltip: 'Video',
  },
};

export function MediaToolbarButton({
  nodeType,
  ...props
}: DropdownMenuProps & { nodeType: string }) {
  const currentConfig = MEDIA_CONFIG[nodeType];
  const { t } = useI18n();
  const label = t(
    nodeType === KEYS.video
      ? 'notes.editor.toolbar.video'
      : nodeType === KEYS.audio
        ? 'notes.editor.toolbar.audio'
        : nodeType === KEYS.file
          ? 'notes.editor.toolbar.file'
          : 'notes.editor.toolbar.image'
  );

  const editor = useEditorRef();
  const [open, setOpen] = React.useState(false);
  const [dialogOpen, setDialogOpen] = React.useState(false);

  const { openFilePicker } = useFilePicker({
    accept: currentConfig.accept,
    multiple: true,
    onFilesSelected: ({ plainFiles: updatedFiles }) => {
      void insertMediaFiles(editor, updatedFiles);
    },
  });

  return (
    <>
      <ToolbarSplitButton
        tooltip={label}
        onClick={() => {
          openFilePicker();
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
          }
        }}
        pressed={open}
      >
        <ToolbarSplitButtonPrimary aria-label={label}>
          {currentConfig.icon}
        </ToolbarSplitButtonPrimary>

        <DropdownMenu
          modal={false}
          onOpenChange={setOpen}
          open={open}
          {...props}
        >
          <DropdownMenuTrigger asChild>
            <ToolbarSplitButtonSecondary />
          </DropdownMenuTrigger>

          <DropdownMenuContent
            align="start"
            alignOffset={-32}
            className="ignore-click-outside/toolbar"
            onClick={(e) => e.stopPropagation()}
          >
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={() => openFilePicker()}>
                {currentConfig.icon}
                {t('notes.editor.media.uploadLocal')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialogOpen(true)}>
                <Link2 />
                {t('notes.editor.media.insertUrl')}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </ToolbarSplitButton>

      {dialogOpen
        ? createPortal(
            <MediaUrlDialogContent
              currentConfig={currentConfig}
              label={label}
              nodeType={nodeType}
              onClose={() => setDialogOpen(false)}
              onUpload={() => {
                setDialogOpen(false);
                openFilePicker();
              }}
            />,
            document.body
          )
        : null}    </>
  );
}

function MediaUrlDialogContent({
  currentConfig,
  label,
  nodeType,
  onClose,
  onUpload,
}: {
  currentConfig: (typeof MEDIA_CONFIG)[string];
  label: string;
  nodeType: string;
  onClose: () => void;
  onUpload: () => void;
}) {
  const editor = useEditorRef();
  const { t } = useI18n();
  const [url, setUrl] = React.useState("");
  const [error, setError] = React.useState("");

  const embedMedia = React.useCallback(() => {
    if (!isUrl(url)) {
      const message = t("notes.editor.media.invalidUrl");
      setError(message);
      toast.error(message);
      return;
    }

    onClose();
    editor.tf.insertNodes({
      children: [{ text: "" }],
      name: nodeType === KEYS.file ? url.split("/").pop() : undefined,
      type: nodeType,
      url,
    });
  }, [url, editor, nodeType, onClose, t]);

  return (
    <div
      className="nt-media-modal"
      data-testid="notes-media-url-dialog"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("notes.editor.media.insertTitle", { type: label })}
        className="nt-media-dialog"
      >
        <div className="nt-media-dialog-head">
          <div className="nt-media-dialog-title-wrap">
            <span className="nt-media-dialog-icon" aria-hidden="true">
              {currentConfig.icon}
            </span>
            <div className="nt-media-dialog-title">
              {t("notes.editor.media.insertTitle", { type: label })}
            </div>
          </div>
          <button
            type="button"
            className="nt-media-close"
            aria-label={t("notes.editor.media.cancel")}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <button
          type="button"
          className="nt-media-upload"
          data-testid="notes-media-url-upload"
          onClick={onUpload}
        >
          <span className="nt-media-upload-icon" aria-hidden="true">
            <UploadCloud size={18} />
          </span>
          <span className="nt-media-upload-main">
            {t("notes.editor.media.uploadLocal")}
          </span>
        </button>

        <div className="nt-media-divider" aria-hidden="true" />
        <div className="nt-media-link-label">
          {t("notes.editor.media.insertUrl")}
        </div>
        <div className="nt-media-link-row">
          <div className="nt-media-input-wrap">
            <Link2 className="nt-media-input-icon" size={14} aria-hidden="true" />
            <input
              autoFocus
              className="nt-media-input"
              data-testid="notes-media-url-input"
              type="url"
              value={url}
              placeholder="https://"
              onChange={(event) => {
                setUrl(event.target.value);
                if (error) setError("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  embedMedia();
                }
              }}
            />
          </div>
        </div>
        {error ? (
          <div className="nt-media-error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="nt-media-footer">
          <button
            type="button"
            className="nt-media-cancel"
            onClick={onClose}
          >
            {t("notes.editor.media.cancel")}
          </button>
          <button
            type="button"
            className="nt-media-accept"
            data-testid="notes-media-url-accept"
            onClick={embedMedia}
          >
            {t("notes.editor.media.accept")}
          </button>
        </div>
      </div>
    </div>
  );
}
