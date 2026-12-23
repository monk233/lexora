import { useEffect, useRef, useState } from "react";
import { isUrl, KEYS } from "platejs";
import { useEditorRef } from "platejs/react";
import { useEmojiDropdownMenuState } from "@platejs/emoji/react";
import { X } from "lucide-react";

import { insertMediaFiles } from "@/components/notes/plateMediaInsert";
import { useI18n } from "@/lib/i18n";
import {
  subscribeNotesCommandTool,
  type NotesCommandTool,
} from "@/lib/notes/notesCommandBus";
import { EmojiPicker } from "@/registry/ui/emoji-toolbar-button";

const COLORS = [
  "#000000",
  "#434343",
  "#666666",
  "#999999",
  "#B7B7B7",
  "#CCCCCC",
  "#D9D9D9",
  "#EFEFEF",
  "#FFFFFF",
  "#980100",
  "#FE0000",
  "#FE9900",
  "#FEFF00",
  "#00B050",
  "#00B7C3",
  "#0070C0",
  "#7030A0",
  "#E91E8C",
];

const FONT_SIZES = [12, 14, 16, 18, 20, 24, 30, 36, 48];

const MEDIA_TOOLS = ["image", "video", "audio", "file"] as const;
type MediaTool = (typeof MEDIA_TOOLS)[number];

const MEDIA_NODE_TYPE: Record<MediaTool, string> = {
  image: KEYS.img,
  video: KEYS.video,
  audio: KEYS.audio,
  file: KEYS.file,
};

const MEDIA_ACCEPT: Record<MediaTool, string> = {
  image: "image/*",
  video: "video/*",
  audio: "audio/*",
  file: "*/*",
};

const TOOL_TITLE_KEY: Record<NotesCommandTool, string> = {
  textColor: "notes.editor.toolbar.textColor",
  backgroundColor: "notes.editor.toolbar.backgroundColor",
  fontSize: "notes.editor.toolbar.fontSize",
  emoji: "notes.editor.toolbar.emoji",
  image: "notes.editor.toolbar.image",
  video: "notes.editor.toolbar.video",
  audio: "notes.editor.toolbar.audio",
  file: "notes.editor.toolbar.file",
};

function isMediaTool(tool: NotesCommandTool | null): tool is MediaTool {
  return tool === "image" || tool === "video" || tool === "audio" || tool === "file";
}

export function NotesSlashTools() {
  const editor = useEditorRef();
  const { t } = useI18n();
  const [tool, setTool] = useState<NotesCommandTool | null>(null);
  const [mediaUrl, setMediaUrl] = useState("");
  const [mediaError, setMediaError] = useState("");
  const [emojiAnchor, setEmojiAnchor] = useState<{ left: number; top: number } | null>(null);
  const selectionRef = useRef<unknown>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(
    () =>
      subscribeNotesCommandTool((next) => {
        selectionRef.current = editor.selection;
        setMediaUrl("");
        setMediaError("");
        if (next === "emoji") {
          let rect: DOMRect | null = null;
          try {
            const selection = editor.selection;
            if (selection) {
              const domRange = editor.api.toDOMRange(selection as never);
              rect = domRange?.getBoundingClientRect() ?? null;
            }
          } catch {
            rect = null;
          }
          if (!rect || (!rect.width && !rect.height && !rect.top && !rect.left)) {
            const domSelection = window.getSelection();
            if (domSelection?.rangeCount) {
              const rangeRect = domSelection.getRangeAt(0).getBoundingClientRect();
              if (rangeRect.width || rangeRect.height || rangeRect.top || rangeRect.left) rect = rangeRect;
            }
          }
          if (!rect) {
            const editorRect = document.querySelector(".nt-plate-content")?.getBoundingClientRect();
            rect = new DOMRect(editorRect?.left ?? 200, editorRect?.top ?? 120, 1, 24);
          }
          const width = 320;
          const height = 368;
          const left = Math.min(Math.max(rect.left, 8), Math.max(8, window.innerWidth - width - 8));
          let top = rect.bottom + 8;
          if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 8);
          setEmojiAnchor({ left, top });
        } else {
          setEmojiAnchor(null);
        }
        setTool(next);
      }),
    [editor]
  );

  useEffect(() => {
    if (!tool) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setTool(null);
      restoreSelection();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  useEffect(() => {
    if (!isMediaTool(tool)) return;
    const focusUrl = () => {
      const input = urlInputRef.current;
      if (!input || document.activeElement === input) return;
      input.focus();
      input.select();
    };
    focusUrl();
    const timers = [
      window.setTimeout(focusUrl, 60),
      window.setTimeout(focusUrl, 180),
    ];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [tool]);

  const restoreSelection = () => {
    const selection = selectionRef.current;
    if (selection) editor.tf.select(selection as never);
    editor.tf.focus();
  };

  const close = () => {
    setTool(null);
    restoreSelection();
  };

  const applyMarks = (marks: Record<string, string>) => {
    restoreSelection();
    editor.tf.addMarks(marks);
    setTool(null);
  };

  const clearMark = (key: string) => {
    restoreSelection();
    editor.tf.removeMarks(key);
    setTool(null);
  };

  const uploadFiles = (files: FileList | null) => {
    if (!files?.length) return;
    restoreSelection();
    void insertMediaFiles(editor, Array.from(files));
    setTool(null);
  };

  const insertUrl = () => {
    if (!isMediaTool(tool)) return;
    const url = mediaUrl.trim();
    if (!isUrl(url)) {
      setMediaError(t("notes.editor.media.invalidUrl"));
      return;
    }
    restoreSelection();
    editor.tf.insertNodes({
      children: [{ text: "" }],
      type: MEDIA_NODE_TYPE[tool],
      url,
      ...(tool === "file" ? { name: url.split("/").pop() || url } : {}),
    });
    setTool(null);
  };

  if (!tool) return null;

  const title = t(TOOL_TITLE_KEY[tool]);
  const media = isMediaTool(tool);

  if (media) {
    return (
      <div
        className="nt-slash-media-backdrop"
        data-testid="notes-slash-media-dialog"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 1100,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "rgba(0,0,0,0.28)",
        }}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) close();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className="nt-slash-media-card"
          style={{
            width: 420,
            maxWidth: "calc(100vw - 32px)",
            borderRadius: 14,
            border: "1px solid var(--lx-border, #ddd)",
            background: "var(--lx-surface, #fff)",
            color: "var(--lx-ink, #111)",
            boxShadow: "0 18px 50px rgba(0,0,0,0.24)",
            padding: 18,
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>
              {t("notes.editor.media.insertTitle", { type: title })}
            </div>
            <button
              type="button"
              aria-label={t("notes.editor.media.cancel")}
              onClick={close}
              style={{ display: "inline-flex", padding: 4, border: 0, background: "transparent", cursor: "pointer" }}
            >
              <X size={16} />
            </button>
          </div>

          <button
            type="button"
            data-testid="notes-slash-media-upload"
            onClick={() => fileInputRef.current?.click()}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              height: 38,
              borderRadius: 9,
              border: "1px solid var(--lx-border, #ddd)",
              background: "color-mix(in srgb, var(--lx-ink, #111) 5%, transparent)",
              color: "inherit",
              cursor: "pointer",
              fontSize: 13,
            }}
          >
            {t("notes.editor.media.uploadLocal")}
          </button>
          <input
            ref={fileInputRef}
            data-testid="notes-slash-media-file-input"
            type="file"
            accept={MEDIA_ACCEPT[tool]}
            multiple
            style={{ display: "none" }}
            onChange={(event) => {
              uploadFiles(event.target.files);
              event.target.value = "";
            }}
          />

          <div style={{ fontSize: 12, color: "var(--lx-ink-muted, #777)" }}>
            {t("notes.editor.media.insertUrl")}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <input
              ref={urlInputRef}
              data-testid="notes-slash-media-url"
              type="url"
              autoFocus
              value={mediaUrl}
              placeholder="https://"
              onChange={(event) => {
                setMediaUrl(event.target.value);
                if (mediaError) setMediaError("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  insertUrl();
                }
              }}
              style={{
                flex: 1,
                minWidth: 0,
                height: 36,
                padding: "0 10px",
                borderRadius: 9,
                border: "1px solid var(--lx-border, #ddd)",
                background: "var(--lx-surface, #fff)",
                color: "inherit",
                fontSize: 13,
                outline: "none",
              }}
            />
            <button
              type="button"
              data-testid="notes-slash-media-accept"
              onClick={insertUrl}
              style={{
                height: 36,
                padding: "0 14px",
                borderRadius: 9,
                border: 0,
                background: "var(--lx-accent, #d1150a)",
                color: "#fff",
                cursor: "pointer",
                fontSize: 13,
              }}
            >
              {t("notes.editor.media.accept")}
            </button>
          </div>
          {mediaError ? (
            <div role="alert" style={{ fontSize: 12, color: "#c62828" }}>
              {mediaError}
            </div>
          ) : null}
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button
              type="button"
              data-testid="notes-slash-media-cancel"
              onClick={close}
              style={{
                height: 32,
                padding: "0 12px",
                borderRadius: 8,
                border: "1px solid var(--lx-border, #ddd)",
                background: "transparent",
                color: "inherit",
                cursor: "pointer",
                fontSize: 13,
              }}
            >
              {t("notes.editor.media.cancel")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (tool === "emoji") {
    return (
      <>
        <div
          style={{ position: "fixed", inset: 0, zIndex: 1099 }}
          onMouseDown={close}
          aria-hidden="true"
        />
        <div
          data-testid="notes-slash-emoji-panel"
          style={{
            position: "fixed",
            left: emojiAnchor?.left ?? Math.max(8, (window.innerWidth - 320) / 2),
            top: emojiAnchor?.top ?? 96,
            zIndex: 1100,
          }}
        >
          <SlashEmojiPicker onClose={close} />
        </div>
      </>
    );
  }

  return (
    <>
      <div
        style={{ position: "fixed", inset: 0, zIndex: 1099 }}
        onMouseDown={close}
        aria-hidden="true"
      />
      <div
        className="nt-slash-tool"
        data-testid="notes-slash-tool"
        data-tool={tool}
        style={{
          position: "fixed",
          left: "50%",
          top: 96,
          transform: "translateX(-50%)",
          zIndex: 1100,
          minWidth: 220,
          maxWidth: "min(440px, calc(100vw - 24px))",
          maxHeight: "70vh",
          overflow: "auto",
          borderRadius: 14,
          border: "1px solid var(--lx-border, #ddd)",
          background: "var(--lx-surface, #fff)",
          color: "var(--lx-ink, #111)",
          boxShadow: "0 18px 50px rgba(0,0,0,0.22)",
          padding: 14,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{title}</div>
          <button
            type="button"
            aria-label={t("notes.editor.media.cancel")}
            onClick={close}
            style={{ display: "inline-flex", padding: 3, border: 0, background: "transparent", color: "inherit", cursor: "pointer" }}
          >
            <X size={15} />
          </button>
        </div>

        {tool === "textColor" || tool === "backgroundColor" ? (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 7, maxWidth: 300 }}>
              {COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  title={color}
                  aria-label={color}
                  data-testid={`notes-slash-color-${color.slice(1)}`}
                  onClick={() =>
                    applyMarks(
                      tool === "textColor" ? { [KEYS.color]: color } : { [KEYS.backgroundColor]: color }
                    )
                  }
                  style={{
                    width: 24,
                    height: 24,
                    padding: 0,
                    borderRadius: 999,
                    border: "1px solid color-mix(in srgb, var(--lx-ink, #111) 22%, transparent)",
                    background: color,
                    cursor: "pointer",
                  }}
                />
              ))}
            </div>
            <button
              type="button"
              data-testid="notes-slash-color-clear"
              onClick={() => clearMark(tool === "textColor" ? KEYS.color : KEYS.backgroundColor)}
              style={{
                marginTop: 10,
                height: 30,
                padding: "0 12px",
                borderRadius: 8,
                border: "1px solid var(--lx-border, #ddd)",
                background: "transparent",
                color: "inherit",
                cursor: "pointer",
                fontSize: 12,
              }}
            >
              {t("notes.font.default")}
            </button>
          </>
        ) : null}

        {tool === "fontSize" ? (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {FONT_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  data-testid={`notes-slash-font-size-${size}`}
                  onClick={() => applyMarks({ [KEYS.fontSize]: `${size}px` })}
                  style={{
                    minWidth: 46,
                    height: 32,
                    padding: "0 10px",
                    borderRadius: 8,
                    border: "1px solid var(--lx-border, #ddd)",
                    background: "transparent",
                    color: "inherit",
                    cursor: "pointer",
                    fontSize: 13,
                  }}
                >
                  {size}
                </button>
              ))}
            </div>
            <button
              type="button"
              data-testid="notes-slash-font-size-clear"
              onClick={() => clearMark(KEYS.fontSize)}
              style={{
                marginTop: 10,
                height: 30,
                padding: "0 12px",
                borderRadius: 8,
                border: "1px solid var(--lx-border, #ddd)",
                background: "transparent",
                color: "inherit",
                cursor: "pointer",
                fontSize: 12,
              }}
            >
              {t("notes.font.default")}
            </button>
          </>
        ) : null}

      </div>
    </>
  );
}

function SlashEmojiPicker({ onClose }: { onClose: () => void }) {
  const { emojiPickerState, isOpen, setIsOpen } = useEmojiDropdownMenuState();
  const started = useRef(false);

  useEffect(() => {
    if (isOpen) return;
    if (!started.current) {
      started.current = true;
      setIsOpen(true);
      return;
    }
    onClose();
  }, [isOpen, onClose, setIsOpen]);

  return (
    <EmojiPicker
      {...emojiPickerState}
      isOpen={isOpen}
      setIsOpen={(open) => {
        setIsOpen(open);
        if (!open) onClose();
      }}
    />
  );
}
