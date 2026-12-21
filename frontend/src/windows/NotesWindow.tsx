import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from "react";
import { BlockNoteView } from "@blocknote/mantine";
import { useCreateBlockNote } from "@blocknote/react";
import { zh as blockNoteZh, en as blockNoteEn } from "@blocknote/core/locales";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  LoaderCircle,
  Lock,
  LockOpen,
  Minus,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";

import { notesAPI, type NoteContent, type NotesApi, type NoteSummary } from "@/lib/notes/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type SaveState = "idle" | "saving" | "saved" | "error";
type DropTarget = { kind: "note"; id: string } | { kind: "folder"; folder: string };

const DEFAULT_NOTE_CONTENT = "";

function dragWindow() {
  const api = (window as unknown as { __TAURI__?: { window?: { getCurrentWindow?: () => { startDragging?: () => Promise<void>; minimize?: () => Promise<void> } } } }).__TAURI__?.window?.getCurrentWindow?.();
  return api;
}

export function NotesWindow({ api = notesAPI }: { api?: NotesApi }) {
  const { t, locale } = useI18n();
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [folders, setFolders] = useState<{ path: string; name: string }[]>([]);
  const [activeNote, setActiveNote] = useState<NoteContent | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "favorites">("all");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [folderDraftOpen, setFolderDraftOpen] = useState(false);
  const [folderDraft, setFolderDraft] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [locked, setLocked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editorLoading, setEditorLoading] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [toast, setToast] = useState<string | null>(null);
  const [dragNote, setDragNote] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"
  );

  const activeIdRef = useRef<string | null>(null);
  const activeNoteRef = useRef<NoteContent | null>(null);
  const latestMarkdownRef = useRef(DEFAULT_NOTE_CONTENT);
  const suppressChangeRef = useRef(false);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const flushRef = useRef<() => Promise<boolean>>(async () => true);
  const notesRef = useRef(notes);
  const foldersRef = useRef(folders);
  notesRef.current = notes;
  foldersRef.current = folders;

  const dictionary = locale === "zh" ? blockNoteZh : blockNoteEn;
  const editor = useCreateBlockNote({ dictionary }, [locale]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const applyListing = useCallback((listing: { notes: NoteSummary[]; folders: { path: string; name: string }[] }) => {
    setNotes(listing.notes);
    setFolders(listing.folders);
    notesRef.current = listing.notes;
    foldersRef.current = listing.folders;
  }, []);

  const loadEditor = useCallback(
    (markdown: string) => {
      suppressChangeRef.current = true;
      try {
        const blocks = editor.tryParseMarkdownToBlocks(markdown || "");
        const next = blocks.length ? blocks : [{ type: "paragraph" as const, content: "" }];
        editor.replaceBlocks(editor.document, next);
      } catch (error) {
        console.warn("[notes] markdown parse failed", error);
        editor.replaceBlocks(editor.document, [{ type: "paragraph", content: markdown || "" }]);
      } finally {
        suppressChangeRef.current = false;
        dirtyRef.current = false;
      }
    },
    [editor]
  );

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushRef.current();
    }, 550);
  }, []);

  const flushSave = useCallback(async (): Promise<boolean> => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!dirtyRef.current) return true;
    const id = activeIdRef.current;
    if (!id) return true;
    dirtyRef.current = false;
    setSaveState("saving");
    try {
      const result = await api.save(id, latestMarkdownRef.current);
      if (!result.ok) {
        dirtyRef.current = true;
        setSaveState("error");
        showToast(result.error || "Save failed");
        return false;
      }
      if (activeIdRef.current === id) setSaveState("saved");
      return true;
    } catch (error) {
      dirtyRef.current = true;
      setSaveState("error");
      showToast(String(error));
      return false;
    }
  }, [api, showToast]);
  flushRef.current = flushSave;

  const handleEditorChange = useCallback(() => {
    if (suppressChangeRef.current || !activeIdRef.current) return;
    latestMarkdownRef.current = editor.blocksToMarkdownLossy(editor.document);
    dirtyRef.current = true;
    setSaveState("saving");
    scheduleSave();
  }, [editor, scheduleSave]);

  const openNote = useCallback(
    async (id: string) => {
      if (id === activeIdRef.current) return;
      await flushRef.current();
      setEditorLoading(true);
      const result = await api.read(id);
      setEditorLoading(false);
      if (!result.ok || !result.note) {
        showToast(result.error || "Cannot read note");
        return;
      }
      const note = result.note;
      activeIdRef.current = note.id;
      activeNoteRef.current = note;
      latestMarkdownRef.current = note.content;
      setActiveId(note.id);
      setActiveNote(note);
      setTitleDraft(note.title);
      setLocked(false);
      setSaveState("idle");
      setEditorLoading(true);
      loadEditor(note.content);
      setEditorLoading(false);
    },
    [api, loadEditor, showToast]
  );

  const refreshListing = useCallback(async (): Promise<boolean> => {
    const result = await api.list();
    if (!result.ok) {
      showToast(result.error || "Cannot load notes");
      return false;
    }
    applyListing(result);
    return true;
  }, [api, applyListing, showToast]);

  useEffect(() => {
    let canceled = false;
    void (async () => {
      setLoading(true);
      const result = await api.list();
      if (canceled) return;
      setLoading(false);
      if (!result.ok) {
        showToast(result.error || "Cannot load notes");
        return;
      }
      applyListing(result);
      if (result.notes.length > 0) {
        const first = result.notes[0];
        const read = await api.read(first.id);
        if (canceled) return;
        if (read.ok && read.note) {
          activeIdRef.current = read.note.id;
          activeNoteRef.current = read.note;
          latestMarkdownRef.current = read.note.content;
          setActiveId(read.note.id);
          setActiveNote(read.note);
          setTitleDraft(read.note.title);
          setEditorLoading(true);
          loadEditor(read.note.content);
          setEditorLoading(false);
        }
      }
      setLoading(false);
    })();
    return () => {
      canceled = true;
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, [api, applyListing, loadEditor, showToast]);

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setTheme(root.dataset.theme === "dark" ? "dark" : "light");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme", "data-taste-mode"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (activeNoteRef.current) loadEditor(latestMarkdownRef.current);
  }, [editor, loadEditor]);

  useEffect(() => {
    const refresh = () => {
      void refreshListing();
    };
    const unlistenRefresh = subscribeNotesEvent("notes-refresh", refresh);
    const unlistenShow = subscribeNotesEvent("notes-show", refresh);
    return () => {
      unlistenRefresh();
      unlistenShow();
    };
  }, [refreshListing]);

  const newNote = async (folder?: string) => {
    await flushSave();
    const result = await api.create(folder);
    if (!result.ok || !result.note) {
      showToast(result.error || "Cannot create note");
      return;
    }
    if (result.listing) applyListing(result.listing);
    const note = result.note;
    activeIdRef.current = note.id;
    activeNoteRef.current = note;
    latestMarkdownRef.current = note.content;
    setActiveId(note.id);
    setActiveNote(note);
    setTitleDraft(note.title);
    setLocked(false);
    setSaveState("saved");
    setEditorLoading(true);
    loadEditor(note.content);
    setEditorLoading(false);
  };

  const createFolder = async () => {
    const name = folderDraft.trim();
    if (!name) {
      setFolderDraftOpen(false);
      return;
    }
    const result = await api.createFolder(name);
    if (!result.ok) {
      showToast(result.error || "Cannot create folder");
      return;
    }
    if (result.listing) applyListing(result.listing);
    setFolderDraft("");
    setFolderDraftOpen(false);
  };

  const commitTitle = async () => {
    const current = activeNoteRef.current;
    if (!current) return;
    const next = titleDraft.trim();
    if (!next || next === current.title) {
      setTitleDraft(current.title);
      return;
    }
    await flushSave();
    const result = await api.rename(current.id, next);
    if (!result.ok || !result.id) {
      showToast(result.error || "Cannot rename note");
      setTitleDraft(current.title);
      return;
    }
    const newId = result.id;
    const newTitle = result.title || next;
    const updated = { ...current, id: newId, title: newTitle };
    activeIdRef.current = newId;
    activeNoteRef.current = updated;
    setActiveId(newId);
    setActiveNote(updated);
    setTitleDraft(newTitle);
    if (result.listing) applyListing(result.listing);
    else await refreshListing();
    setSaveState("saved");
  };

  const toggleFavorite = async (id: string, next: boolean) => {
    const result = await api.favorite(id, next);
    if (!result.ok) {
      showToast(result.error || "Cannot update favorite");
      return;
    }
    if (result.listing) applyListing(result.listing);
    else setNotes((prev) => prev.map((note) => (note.id === id ? { ...note, favorite: next } : note)));
    if (activeNoteRef.current?.id === id) {
      const updated = { ...activeNoteRef.current, favorite: next };
      activeNoteRef.current = updated;
      setActiveNote(updated);
    }
  };

  const deleteNote = async (id: string) => {
    if (!window.confirm(t("notes.deleteNoteConfirm"))) return;
    if (id === activeIdRef.current) await flushSave();
    const result = await api.remove(id);
    if (!result.ok) {
      showToast(result.error || "Cannot delete note");
      return;
    }
    if (result.listing) applyListing(result.listing);
    if (id === activeIdRef.current) {
      activeIdRef.current = null;
      activeNoteRef.current = null;
      setActiveId(null);
      setActiveNote(null);
      setTitleDraft("");
    }
  };

  const deleteFolder = async (path: string) => {
    if (!window.confirm(t("notes.deleteFolderConfirm"))) return;
    const result = await api.deleteFolder(path);
    if (!result.ok) {
      showToast(result.error || "Cannot delete folder");
      return;
    }
    if (result.listing) applyListing(result.listing);
  };

  const afterMoveOrReorder = async (
    draggedId: string,
    targetFolder: string,
    desiredNotes: string[]
  ): Promise<void> => {
    const source = notesRef.current.find((n) => n.id === draggedId);
    if (!source) return;
    let movedId = draggedId;
    let listing = notesRef.current;
    if (source.folder !== targetFolder) {
      const moved = await api.move(draggedId, targetFolder || null);
      if (!moved.ok) {
        showToast(moved.error || "Cannot move note");
        return;
      }
      movedId = moved.id || draggedId;
      if (moved.listing) {
        listing = moved.listing.notes;
        applyListing(moved.listing);
      }
      if (movedId !== draggedId) {
        const idx = desiredNotes.indexOf(draggedId);
        if (idx >= 0) desiredNotes[idx] = movedId;
        if (activeIdRef.current === draggedId) {
          activeIdRef.current = movedId;
          setActiveId(movedId);
          if (activeNoteRef.current) {
            const updated = { ...activeNoteRef.current, id: movedId };
            activeNoteRef.current = updated;
            setActiveNote(updated);
          }
        }
      }
    }
    const result = await api.reorder(desiredNotes, foldersRef.current.map((f) => f.path));
    if (!result.ok) {
      showToast(result.error || "Cannot reorder notes");
      return;
    }
    if (result.listing) applyListing(result.listing);
    else if (listing.length) setNotes(listing);
    setSaveState("saved");
  };

  const dropOnNote = async (event: DragEvent<HTMLElement>, target: NoteSummary) => {
    event.preventDefault();
    event.stopPropagation();
    const dragged = dragNote || event.dataTransfer.getData("text/plain");
    setDragNote(null);
    setDropTarget(null);
    if (!dragged || dragged === target.id) return;
    const source = notesRef.current.find((n) => n.id === dragged);
    if (!source) return;
    const desired = notesRef.current.map((n) => n.id).filter((id) => id !== dragged);
    const targetIndex = desired.indexOf(target.id);
    desired.splice(targetIndex < 0 ? desired.length : targetIndex, 0, dragged);
    await afterMoveOrReorder(dragged, target.folder, desired);
  };

  const dropOnFolder = async (event: DragEvent<HTMLElement>, folder: string) => {
    event.preventDefault();
    event.stopPropagation();
    const dragged = dragNote || event.dataTransfer.getData("text/plain");
    setDragNote(null);
    setDropTarget(null);
    if (!dragged) return;
    const source = notesRef.current.find((n) => n.id === dragged);
    if (!source) return;
    const desired = notesRef.current.map((n) => n.id).filter((id) => id !== dragged);
    const firstInFolder = desired.findIndex((id) => notesRef.current.find((n) => n.id === id)?.folder === folder);
    desired.splice(firstInFolder < 0 ? desired.length : firstInFolder, 0, dragged);
    await afterMoveOrReorder(dragged, folder, desired);
  };

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notes.filter((note) => {
      if (filter === "favorites" && !note.favorite) return false;
      if (!q) return true;
      return (
        note.title.toLowerCase().includes(q) ||
        note.excerpt.toLowerCase().includes(q) ||
        note.searchText.toLowerCase().includes(q)
      );
    });
  }, [notes, query, filter]);

  const favoriteNotes = filteredNotes.filter((n) => n.favorite);
  const unpinned = filteredNotes.filter((n) => !n.favorite);
  const rootNotes = unpinned.filter((n) => !n.folder);
  const searching = query.trim().length > 0;
  const folderNoteMap = useMemo(() => {
    const map = new Map<string, NoteSummary[]>();
    for (const note of unpinned) {
      if (!note.folder) continue;
      const list = map.get(note.folder) ?? [];
      list.push(note);
      map.set(note.folder, list);
    }
    return map;
  }, [unpinned]);

  const startDrag = (event: DragEvent<HTMLElement>, id: string) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", id);
    setDragNote(id);
  };

  const endDrag = () => {
    setDragNote(null);
    setDropTarget(null);
  };

  const renderNoteRow = (note: NoteSummary) => {
    const active = note.id === activeId;
    const drop = dropTarget?.kind === "note" && dropTarget.id === note.id;
    return (
      <li
        key={note.id}
        className={cn("nt-note-row", active && "is-active", dragNote === note.id && "is-dragging", drop && "is-drop-target")}
        draggable
        onDragStart={(event) => startDrag(event, note.id)}
        onDragEnd={endDrag}
        onDragOver={(event) => {
          if (!dragNote) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDropTarget({ kind: "note", id: note.id });
        }}
        onDrop={(event) => void dropOnNote(event, note)}
        data-testid={`notes-row-${note.id}`}
      >
        <button
          type="button"
          className="nt-note-open"
          onClick={() => void openNote(note.id)}
          title={note.title}
          data-testid="notes-item"
          aria-current={active ? "true" : undefined}
        >
          <FileText size={14} strokeWidth={1.7} aria-hidden="true" />
          <span className="nt-note-copy">
            <span className="nt-note-title">{note.title}</span>
            <span className="nt-note-excerpt">{note.excerpt || t("notes.emptyExcerpt")}</span>
          </span>
        </button>
        <div className="nt-note-tools">
          <button
            type="button"
            className={cn("nt-row-icon", note.favorite && "is-starred")}
            aria-label={note.favorite ? t("notes.unstar") : t("notes.star")}
            aria-pressed={note.favorite}
            data-testid="notes-star"
            onClick={(event) => {
              event.stopPropagation();
              void toggleFavorite(note.id, !note.favorite);
            }}
          >
            <Star size={13} fill={note.favorite ? "currentColor" : "none"} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="nt-row-icon nt-row-delete"
            aria-label={t("notes.deleteNote")}
            data-testid="notes-delete"
            onClick={(event) => {
              event.stopPropagation();
              void deleteNote(note.id);
            }}
          >
            <Trash2 size={13} aria-hidden="true" />
          </button>
        </div>
      </li>
    );
  };

  const onTitleBarMouseDown = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, textarea, a, [contenteditable], [role='button']")) return;
    void dragWindow()?.startDragging?.().catch(() => undefined);
  };

  const folderDropProps = (folder: string) => ({
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!dragNote) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setDropTarget({ kind: "folder", folder });
    },
    onDrop: (event: DragEvent<HTMLElement>) => void dropOnFolder(event, folder),
  });

  const rootDropActive = dropTarget?.kind === "folder" && dropTarget.folder === "";

  return (
    <div className={cn("nt-shell", !sidebarOpen && "is-sidebar-closed")} data-testid="notes-window">
      <header className="nt-titlebar" data-tauri-drag-region onMouseDown={onTitleBarMouseDown}>
        <div className="nt-titlebar-brand">
          <span className="nt-brand-mark" aria-hidden="true">
            <NotebookPen size={15} strokeWidth={1.9} />
          </span>
          <span className="nt-brand-name">Lexora</span>
          <span className="nt-brand-sep" aria-hidden="true">/</span>
          <span className="nt-brand-module">{t("notes.title")}</span>
        </div>
        <div className="nt-titlebar-spacer" data-tauri-drag-region />
        <div className="nt-titlebar-actions">
          {activeNote ? (
            <button
              type="button"
              className={cn("nt-title-icon", activeNote.favorite && "is-starred")}
              aria-label={activeNote.favorite ? t("notes.unstar") : t("notes.star")}
              aria-pressed={activeNote.favorite}
              data-testid="notes-active-star"
              onClick={() => void toggleFavorite(activeNote.id, !activeNote.favorite)}
            >
              <Star size={15} fill={activeNote.favorite ? "currentColor" : "none"} aria-hidden="true" />
            </button>
          ) : null}
          {activeNote ? (
            <button
              type="button"
              className={cn("nt-title-icon", locked && "is-active")}
              aria-label={locked ? t("notes.edit") : t("notes.lock")}
              aria-pressed={locked}
              data-testid="notes-lock"
              onClick={() => {
                if (!locked) void flushSave();
                setLocked((value) => !value);
              }}
            >
              {locked ? <LockOpen size={15} aria-hidden="true" /> : <Lock size={15} aria-hidden="true" />}
            </button>
          ) : null}
          <span className="nt-title-divider" aria-hidden="true" />
          <button
            type="button"
            className="nt-title-icon"
            aria-label={t("notes.minimize")}
            data-testid="notes-minimize"
            onClick={() => void dragWindow()?.minimize?.().catch(() => undefined)}
          >
            <Minus size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="nt-title-icon nt-close"
            aria-label={t("notes.close")}
            data-testid="notes-close"
            onClick={() => void api.hide()}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="nt-workspace">
        <aside className="nt-sidebar" aria-label={t("notes.sidebarLabel")} data-testid="notes-sidebar">
          <div className="nt-sidebar-inner">
            <div className="nt-sidebar-head">
              <button
                type="button"
                className="nt-sidebar-toggle"
                aria-label={t("notes.collapseSidebar")}
                data-testid="notes-sidebar-collapse"
                onClick={() => setSidebarOpen(false)}
              >
                <PanelLeftClose size={16} aria-hidden="true" />
              </button>
              <div className="nt-sidebar-heading">
                <span className="nt-sidebar-eyebrow">Lexora Notes</span>
                <h1>{t("notes.title")}</h1>
              </div>
            </div>

            <div className="nt-actions-row">
              <button type="button" className="nt-new-note" onClick={() => void newNote()} data-testid="notes-new">
                <FilePlus2 size={15} strokeWidth={1.8} aria-hidden="true" />
                <span>{t("notes.newNote")}</span>
              </button>
              <button
                type="button"
                className="nt-square-btn"
                aria-label={t("notes.newFolder")}
                title={t("notes.newFolder")}
                data-testid="notes-new-folder"
                onClick={() => setFolderDraftOpen((open) => !open)}
              >
                <FolderPlus size={15} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>

            {folderDraftOpen ? (
              <form
                className="nt-folder-draft"
                onSubmit={(event) => {
                  event.preventDefault();
                  void createFolder();
                }}
              >
                <Folder size={14} aria-hidden="true" />
                <input
                  autoFocus
                  value={folderDraft}
                  onChange={(event) => setFolderDraft(event.target.value)}
                  placeholder={t("notes.folderPlaceholder")}
                  aria-label={t("notes.folderPlaceholder")}
                  data-testid="notes-folder-input"
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setFolderDraftOpen(false);
                      setFolderDraft("");
                    }
                  }}
                />
                <button type="submit" aria-label={t("notes.create")}>
                  <Check size={14} aria-hidden="true" />
                </button>
              </form>
            ) : null}

            <label className="nt-search">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("notes.searchPlaceholder")}
                aria-label={t("notes.searchLabel")}
                data-testid="notes-search"
              />
              {query ? (
                <button type="button" aria-label={t("notes.clearSearch")} onClick={() => setQuery("")}>
                  <X size={12} aria-hidden="true" />
                </button>
              ) : null}
            </label>

            <div className="nt-filter-tabs" role="tablist" aria-label={t("notes.filterLabel")}>
              <button
                type="button"
                role="tab"
                aria-selected={filter === "all"}
                className={filter === "all" ? "is-active" : ""}
                onClick={() => setFilter("all")}
                data-testid="notes-filter-all"
              >
                {t("notes.allNotes")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === "favorites"}
                className={filter === "favorites" ? "is-active" : ""}
                onClick={() => setFilter("favorites")}
                data-testid="notes-filter-favorites"
              >
                <Star size={11} aria-hidden="true" />
                {t("notes.favorites")}
              </button>
            </div>

            <div className="nt-note-scroll" data-testid="notes-list">
              {loading ? (
                <div className="nt-list-loading">
                  <LoaderCircle size={15} className="nt-spin" aria-hidden="true" />
                  {t("notes.loading")}
                </div>
              ) : filteredNotes.length === 0 && notes.length > 0 ? (
                <div className="nt-list-empty">{t("notes.searchEmpty")}</div>
              ) : notes.length === 0 ? (
                <div className="nt-list-empty nt-list-empty-soft">{t("notes.listEmpty")}</div>
              ) : null}

              {filter === "all" && favoriteNotes.length > 0 ? (
                <section className="nt-section" data-testid="notes-favorites-section">
                  <div className="nt-section-label">
                    <Star size={12} aria-hidden="true" />
                    <span>{t("notes.favorites")}</span>
                    <span className="nt-count">{favoriteNotes.length}</span>
                  </div>
                  <ul className="nt-note-list">{favoriteNotes.map(renderNoteRow)}</ul>
                </section>
              ) : null}

              {filter === "all" ? (
                <section className="nt-section" data-testid="notes-root-section">
                  <div
                    className={cn("nt-section-label", rootDropActive && "is-drop-target")}
                    {...folderDropProps("")}
                  >
                    <FileText size={12} aria-hidden="true" />
                    <span>{t("notes.noFolder")}</span>
                    <span className="nt-count">{rootNotes.length}</span>
                    <button
                      type="button"
                      className="nt-section-add"
                      aria-label={t("notes.newNoteRoot")}
                      onClick={() => void newNote()}
                    >
                      +
                    </button>
                  </div>
                  <ul
                    className={cn("nt-note-list nt-root-drop", rootDropActive && "is-drop-target", rootNotes.length === 0 && "is-empty")}
                    {...folderDropProps("")}
                    data-testid="notes-root-drop"
                  >
                    {rootNotes.length ? rootNotes.map(renderNoteRow) : <li className="nt-drop-hint">{t("notes.dropRootHint")}</li>}
                  </ul>
                </section>
              ) : null}

              {filter === "all"
                ? folders
                    .filter((folder) => !searching || folderNoteMap.has(folder.path))
                    .map((folder) => {
                      const list = folderNoteMap.get(folder.path) ?? [];
                      const isCollapsed = collapsed.has(folder.path);
                      const drop = dropTarget?.kind === "folder" && dropTarget.folder === folder.path;
                      return (
                        <section className="nt-section nt-folder" key={folder.path} data-testid={`notes-folder-${folder.path}`}>
                          <div
                            className={cn("nt-section-label nt-folder-label", drop && "is-drop-target")}
                            {...folderDropProps(folder.path)}
                          >
                            <button
                              type="button"
                              className="nt-folder-toggle"
                              aria-expanded={!isCollapsed}
                              onClick={() =>
                                setCollapsed((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(folder.path)) next.delete(folder.path);
                                  else next.add(folder.path);
                                  return next;
                                })
                              }
                            >
                              {isCollapsed ? <ChevronRight size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
                              {isCollapsed ? <Folder size={13} strokeWidth={1.7} aria-hidden="true" /> : <FolderOpen size={13} strokeWidth={1.7} aria-hidden="true" />}
                              <span>{folder.name}</span>
                              <span className="nt-count">{list.length}</span>
                            </button>
                            <button
                              type="button"
                              className="nt-section-add nt-folder-add"
                              aria-label={t("notes.newNoteInFolder", { name: folder.name })}
                              onClick={() => void newNote(folder.path)}
                            >
                              +
                            </button>
                            <button
                              type="button"
                              className="nt-folder-delete"
                              aria-label={t("notes.deleteFolder")}
                              onClick={() => void deleteFolder(folder.path)}
                            >
                              <Trash2 size={11} aria-hidden="true" />
                            </button>
                          </div>
                          {!isCollapsed ? (
                            <ul className={cn("nt-note-list nt-folder-drop", drop && "is-drop-target", list.length === 0 && "is-empty")} {...folderDropProps(folder.path)}>
                              {list.length ? list.map(renderNoteRow) : <li className="nt-drop-hint">{t("notes.dropFolderHint")}</li>}
                            </ul>
                          ) : null}
                        </section>
                      );
                    })
                : null}

              {filter === "favorites" && favoriteNotes.length === 0 ? (
                <div className="nt-list-empty">{t("notes.noFavorites")}</div>
              ) : null}
            </div>

            <div className="nt-sidebar-foot">
              <span>{t("notes.count", { count: notes.length })}</span>
              <span className="nt-foot-dot" aria-hidden="true" />
              <span>{t("notes.local")}</span>
            </div>
          </div>
        </aside>

        <main className="nt-main" data-testid="notes-main">
          {!sidebarOpen ? (
            <button
              type="button"
              className="nt-sidebar-expand"
              aria-label={t("notes.expandSidebar")}
              data-testid="notes-sidebar-expand"
              onClick={() => setSidebarOpen(true)}
            >
              <PanelLeftOpen size={16} aria-hidden="true" />
            </button>
          ) : null}

          {activeNote ? (
            <>
              <div className="nt-doc-head">
                <input
                  className="nt-title-input"
                  value={titleDraft}
                  onChange={(event) => setTitleDraft(event.target.value)}
                  onBlur={() => void commitTitle()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    } else if (event.key === "Escape") {
                      setTitleDraft(activeNote.title);
                      event.currentTarget.blur();
                    }
                  }}
                  aria-label={t("notes.renameLabel")}
                  data-testid="notes-title"
                  spellCheck={false}
                />
                <div className="nt-doc-meta">
                  <span className="nt-doc-path">
                    {activeNote.folder ? `${activeNote.folder} / ` : `${t("notes.noFolder")} / `}
                    <span>{t("notes.markdown")}</span>
                  </span>
                  <span className="nt-doc-meta-sep" aria-hidden="true">·</span>
                  <span className={cn("nt-save-state", `is-${saveState}`)} data-testid="notes-save-state" role="status">
                    {saveState === "saving" ? (
                      <><LoaderCircle size={11} className="nt-spin" aria-hidden="true" /> {t("notes.saving")}</>
                    ) : saveState === "error" ? (
                      t("notes.saveError")
                    ) : saveState === "saved" || saveState === "idle" ? (
                      <><Check size={11} aria-hidden="true" /> {t("notes.saved")}</>
                    ) : null}
                  </span>
                  {locked ? (
                    <span className="nt-locked-pill" data-testid="notes-locked-pill">
                      <Lock size={10} aria-hidden="true" /> {t("notes.lockedBadge")}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className={cn("nt-editor-wrap", locked && "is-locked")} data-testid="notes-editor-wrap">
                {editorLoading ? (
                  <div className="nt-editor-loading">
                    <LoaderCircle size={16} className="nt-spin" aria-hidden="true" />
                  </div>
                ) : null}
                <BlockNoteView
                  editor={editor}
                  theme={theme}
                  editable={!locked}
                  onChange={handleEditorChange}
                  className={cn("nt-editor", locked && "is-locked")}
                  data-testid="notes-editor"
                />
                {locked ? (
                  <button
                    type="button"
                    className="nt-unlock-hint"
                    onClick={() => setLocked(false)}
                    data-testid="notes-unlock"
                  >
                    <LockOpen size={13} aria-hidden="true" />
                    {t("notes.unlockHint")}
                  </button>
                ) : null}
              </div>
            </>
          ) : (
            <div className="nt-empty" data-testid="notes-empty">
              <span className="nt-empty-mark" aria-hidden="true">
                <NotebookPen size={25} strokeWidth={1.45} />
              </span>
              {loading ? (
                <p className="nt-empty-desc">{t("notes.loading")}</p>
              ) : notes.length === 0 ? (
                <>
                  <h2>{t("notes.emptyTitle")}</h2>
                  <p className="nt-empty-desc">{t("notes.emptyDesc")}</p>
                  <button type="button" className="nt-empty-action" onClick={() => void newNote()} data-testid="notes-empty-new">
                    <FilePlus2 size={15} aria-hidden="true" />
                    {t("notes.newNote")}
                  </button>
                </>
              ) : (
                <>
                  <h2>{t("notes.selectTitle")}</h2>
                  <p className="nt-empty-desc">{t("notes.selectDesc")}</p>
                </>
              )}
            </div>
          )}
        </main>
      </div>

      {toast ? (
        <div className="nt-toast" role="status" data-testid="notes-toast">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

function subscribeNotesEvent(eventName: string, handler: () => void): () => void {
  const api = (window as unknown as {
    __TAURI__?: { event?: { listen?: (event: string, cb: () => void, options?: { target?: { kind: string; label: string } }) => Promise<() => void> } };
  }).__TAURI__?.event;
  if (!api?.listen) return () => undefined;
  let disposed = false;
  let unlisten: (() => void) | undefined;
  void api
    .listen(eventName, handler, { target: { kind: "WebviewWindow", label: "notes" } })
    .then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    })
    .catch(() => undefined);
  return () => {
    disposed = true;
    unlisten?.();
  };
}
