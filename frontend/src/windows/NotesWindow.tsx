import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from "react";
import type { Value } from "platejs";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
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
  Maximize2,
  Minus,
  Minimize2,
  MoreHorizontal,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Star,
  TriangleAlert,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import {
  notesAPI,
  normalizeNoteStyle,
  type NoteContent,
  type NotesApi,
  type NoteStyle,
  type NoteSummary,
} from "@/lib/notes/api";
import { PlatePretextBlockLayout } from "@/lib/notes/platePretextLayout";
import { serializeNoteValueSnapshot } from "@/components/notes/plateMarkdown";
import { NotesPlateEditor, type NotesPlateEditorHandle } from "@/components/notes/NotesPlateEditor";
import { useI18n } from "@/lib/i18n";
import { addCrashBreadcrumb } from "@/lib/crashLog";
import type { NotesAiSkill } from "@/lib/notes/aiSkills";
import type { NotesSelectionToolbarId } from "@/lib/notes/selectionToolbar";
import type { NotesSlashCommandId } from "@/lib/notes/slashCommands";
import type { NotesListDefaults } from "@/lib/notes/listDefaults";
import { NOTES_FONT_SIZE_PX } from "@/lib/notes/notesFontSizeContext";
import { cn } from "@/lib/utils";

type SaveState = "idle" | "saving" | "saved" | "error";
type DropTarget = { kind: "note"; id: string } | { kind: "folder"; folder: string };
type PendingSaveEntry = {
  value: Value;
  markdown?: string;
  task: Promise<boolean> | null;
  failed: boolean;
};
type PendingSave = { id: string; entry: PendingSaveEntry };

const DEFAULT_NOTE_CONTENT = "";

function dragWindow() {
  const api = (window as unknown as { __TAURI__?: { window?: { getCurrentWindow?: () => { startDragging?: () => Promise<void>; minimize?: () => Promise<void>; toggleMaximize?: () => Promise<void>; isMaximized?: () => Promise<boolean> } } } }).__TAURI__?.window?.getCurrentWindow?.();
  return api;
}

function resolveNoteStyle(
  style: NoteStyle | undefined | null,
  defaults: NoteStyle
): NoteStyle {
  if (!style) return defaults;
  const explicit =
    style.customStyle === true ||
    style.font !== "default" ||
    (style.fontSize !== undefined && style.fontSize !== "md") ||
    style.smallFont ||
    style.fullWidth ||
    style.toc;
  return explicit ? normalizeNoteStyle(style) : defaults;
}

function formatNoteTime(ms: number | undefined, locale: string): string {
  if (!ms) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

export function NotesWindow({
  api = notesAPI,
  aiSkills,
  defaultStyle,
  selectionToolbar,
  slashCommands,
  listDefaults,
}: {
  api?: NotesApi;
  aiSkills?: NotesAiSkill[];
  defaultStyle?: NoteStyle;
  selectionToolbar?: NotesSelectionToolbarId[];
  slashCommands?: NotesSlashCommandId[];
  listDefaults?: Partial<NotesListDefaults> | null;
}) {
  const { t, locale } = useI18n();
  const defaultStyleResolved = useMemo(
    () => normalizeNoteStyle(defaultStyle),
    [defaultStyle]
  );
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [folders, setFolders] = useState<{ path: string; name: string }[]>([]);
  const [activeNote, setActiveNote] = useState<NoteContent | null>(null);
  const activeStyle = activeNote
    ? resolveNoteStyle(activeNote.style, defaultStyleResolved)
    : defaultStyleResolved;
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
  const [fileDragActive, setFileDragActive] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [toast, setToast] = useState<string | null>(null);
  const [dragNote, setDragNote] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [sortBy, setSortBy] = useState<"manual" | "created" | "updated">("manual");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [menuNoteId, setMenuNoteId] = useState<string | null>(null);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [headings, setHeadings] = useState<{ id: string; text: string; level: number }[]>([]);
  const [confirmTarget, setConfirmTarget] = useState<
    | { kind: "note"; id: string; title: string }
    | { kind: "folder"; path: string; name: string }
    | null
  >(null);
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light"
  );

  const activeIdRef = useRef<string | null>(null);
  const activeNoteRef = useRef<NoteContent | null>(null);
  const latestMarkdownRef = useRef(DEFAULT_NOTE_CONTENT);
  const dirtyRef = useRef(false);
  // Background save pipeline: one queued snapshot per note, with writes for
  // the same note chained so an older snapshot can never land after a newer
  // one. A note stays here until its newest snapshot is confirmed on disk.
  const pendingSavesRef = useRef<Map<string, PendingSaveEntry>>(new Map());
  const saveChainRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const openSeqRef = useRef(0);
  const editorRef = useRef<NotesPlateEditorHandle | null>(null);
  const editorWrapRef = useRef<HTMLDivElement | null>(null);
  const layoutRef = useRef<PlatePretextBlockLayout | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const flushRef = useRef<() => Promise<boolean>>(async () => true);
  const notesRef = useRef(notes);
  const foldersRef = useRef(folders);
  const defaultStyleRef = useRef(defaultStyleResolved);
  notesRef.current = notes;
  foldersRef.current = folders;
  defaultStyleRef.current = defaultStyleResolved;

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

  const updateHeadings = useCallback(() => {
    const elements = Array.from(document.querySelectorAll<HTMLElement>(".nt-editor .slate-h1, .nt-editor .slate-h2, .nt-editor .slate-h3"));
    const next = elements.map((element, index) => {
      return { id: `nt-h-${index}`, text: element.textContent || "", level: Number(element.tagName.slice(1)) };
    });
    setHeadings(next);
  }, []);

  const loadEditor = useCallback(
    (markdown: string) => {
      // Repair legacy changelog-style "+- " artifacts into real Markdown
      // list items so imported notes keep their intended outline.
      const normalized = (markdown || "").replace(/^\+-\s+/gm, "- ");
      latestMarkdownRef.current = normalized;
      try {
        editorRef.current?.setMarkdown(normalized);
      } catch (error) {
        console.warn("[notes] markdown parse failed", error);
      } finally {
        dirtyRef.current = false;
      }
      if (resolveNoteStyle(activeNoteRef.current?.style, defaultStyleRef.current).toc) {
        // On the first note the Plate editor mounts after loadEditor(); give
        // React one frame to commit headings before building the TOC index.
        window.requestAnimationFrame(() => {
          updateHeadings();
          window.requestAnimationFrame(updateHeadings);
        });
      }
    },
    [updateHeadings]
  );

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushRef.current();
    }, 550);
  }, []);

  /**
   * Serialize and write one captured value in the background. The snapshot is
   * captured synchronously; Markdown generation and the Tauri/disk write run
   * on this task, chained after any previous write for the same note. With
   * deferForSwitch the task first waits until the newly opened note has
   * painted, so leaving a note never blocks the switch.
   */
  const startPendingSave = useCallback(
    (id: string, entry: PendingSaveEntry, deferForSwitch = false): Promise<boolean> => {
      if (entry.task) return entry.task;
      const previous = saveChainRef.current.get(id);
      const task = (async (): Promise<boolean> => {
        if (previous) {
          try {
            await previous;
          } catch {
            /* the previous task resolves false on failure; keep the queue moving */
          }
        }
        if (deferForSwitch) {
          // Wait until the new note has actually painted. Two animation
          // frames guarantee a render opportunity has passed; the timeout is
          // a fallback for throttled/hidden windows where rAF may not fire.
          await new Promise<void>((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              resolve();
            };
            if (typeof window.requestAnimationFrame === "function") {
              window.requestAnimationFrame(() => window.requestAnimationFrame(finish));
              window.setTimeout(finish, 80);
            } else {
              window.setTimeout(finish, 0);
            }
          });
        }
        const fail = (error: unknown): false => {
          if (pendingSavesRef.current.get(id) === entry) {
            entry.failed = true;
            if (activeIdRef.current === id) {
              dirtyRef.current = true;
              setSaveState("error");
            }
            showToast(error instanceof Error ? error.message : String(error));
          }
          return false;
        };
        try {
          entry.markdown = serializeNoteValueSnapshot(entry.value);
        } catch (error) {
          return fail(error);
        }
        try {
          const result = await api.save(id, entry.markdown);
          if (!result.ok) {
            return fail(new Error(result.error || "Save failed"));
          }
          const now = result.updatedAt ?? Date.now();
          if (pendingSavesRef.current.get(id) === entry) {
            pendingSavesRef.current.delete(id);
            // Newer keystrokes may not have been captured yet (dirtyRef); the
            // note is not fully saved in that case even though this snapshot is.
            if (activeIdRef.current === id && !dirtyRef.current) setSaveState("saved");
          }
          notesRef.current = notesRef.current.map((note) => (note.id === id ? { ...note, updatedAt: now } : note));
          setNotes((prev) => prev.map((note) => (note.id === id ? { ...note, updatedAt: now } : note)));
          if (activeNoteRef.current?.id === id) {
            const updated = { ...activeNoteRef.current, updatedAt: now };
            activeNoteRef.current = updated;
            setActiveNote(updated);
          }
          return true;
        } catch (error) {
          return fail(error);
        }
      })();
      entry.task = task;
      saveChainRef.current.set(id, task);
      void task.then(() => {
        if (saveChainRef.current.get(id) === task) saveChainRef.current.delete(id);
      });
      return task;
    },
    [api, showToast]
  );

  /** Cheap synchronous snapshot of the active note's edited value. */
  const capturePendingSave = useCallback((): PendingSave | null => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!dirtyRef.current) return null;
    const id = activeIdRef.current;
    const currentEditor = editorRef.current;
    if (!id || !currentEditor) return null;
    let value: Value;
    try {
      value = currentEditor.getSaveValue();
    } catch (error) {
      showToast(String(error));
      return null;
    }
    dirtyRef.current = false;
    const entry: PendingSaveEntry = { value, task: null, failed: false };
    pendingSavesRef.current.set(id, entry);
    setSaveState("saving");
    return { id, entry };
  }, [showToast]);

  const flushSave = useCallback(async (): Promise<boolean> => {
    const pending = capturePendingSave();
    if (pending) return startPendingSave(pending.id, pending.entry);
    const id = activeIdRef.current;
    if (!id) return true;
    // No new edits, but an earlier snapshot may still be writing: await it for
    // callers that need ordering (rename / delete / lock / close).
    const tail = saveChainRef.current.get(id);
    return tail ? tail : true;
  }, [capturePendingSave, startPendingSave]);
  flushRef.current = flushSave;

  const handleEditorChange = useCallback(() => {
    if (!activeIdRef.current) return;
    dirtyRef.current = true;
    setSaveState("saving");
    scheduleSave();
    // Re-estimate off-screen block heights once typing pauses (never per keystroke).
    layoutRef.current?.requestSoon(180);
      if (resolveNoteStyle(activeNoteRef.current?.style, defaultStyleRef.current).toc) {
        window.requestAnimationFrame(updateHeadings);
      }
  }, [scheduleSave, updateHeadings]);

  useEffect(() => {
    if (!activeId) return;
    if (activeStyle.toc) {
      window.requestAnimationFrame(updateHeadings);
    } else {
      setHeadings([]);
    }
  }, [activeId, activeStyle.toc, updateHeadings]);

  const openNote = useCallback(
    async (id: string) => {
      if (id === activeIdRef.current) return;
      const seq = ++openSeqRef.current;
      // Capture the note being left now (cheap value reference) and show the
      // target's header/shell immediately. Its content is read and rendered
      // afterwards with the loading state inside the target note; the old
      // note's serialization/write also runs later in the background.
      const leaving = capturePendingSave();
      const previousNote = activeNoteRef.current;
      const previousMarkdown = latestMarkdownRef.current;
      const summary = notesRef.current.find((note) => note.id === id);
      const pendingHere = pendingSavesRef.current.get(id);
      if (editorWrapRef.current) editorWrapRef.current.scrollTop = 0;

      if (summary) {
        const optimistic: NoteContent = { ...summary, content: pendingHere?.markdown ?? "" };
        activeIdRef.current = id;
        activeNoteRef.current = optimistic;
        latestMarkdownRef.current = optimistic.content;
        setActiveId(id);
        setActiveNote(optimistic);
        setTitleDraft(summary.title);
        setMenuNoteId(null);
        setAppearanceOpen(false);
        setLocked(false);
        setSaveState(pendingHere ? "saving" : "idle");
      }
      setEditorLoading(true);

      // This note is still in memory from an unfinished background save: show
      // its snapshot at once, skip the stale file read and let the queue retry.
      if (summary && pendingHere && editorRef.current) {
        editorRef.current.setValue(pendingHere.value);
        setEditorLoading(false);
        if (pendingHere.failed) {
          pendingHere.failed = false;
          pendingHere.task = null;
          delete pendingHere.markdown;
        }
        void startPendingSave(id, pendingHere, true);
        if (leaving) void startPendingSave(leaving.id, leaving.entry, true);
        return;
      }

      const revertToPrevious = () => {
        setEditorLoading(false);
        if (previousNote) {
          activeIdRef.current = previousNote.id;
          activeNoteRef.current = previousNote;
          latestMarkdownRef.current = previousMarkdown;
          setActiveId(previousNote.id);
          setActiveNote(previousNote);
          setTitleDraft(previousNote.title);
          setSaveState(pendingSavesRef.current.has(previousNote.id) ? "saving" : "idle");
        } else if (summary) {
          activeIdRef.current = null;
          activeNoteRef.current = null;
          latestMarkdownRef.current = "";
          setActiveId(null);
          setActiveNote(null);
          setTitleDraft("");
          setSaveState("idle");
        }
      };

      let result: Awaited<ReturnType<NotesApi["read"]>>;
      try {
        result = await api.read(id);
      } catch (error) {
        if (seq === openSeqRef.current) {
          revertToPrevious();
          showToast(String(error));
        }
        if (leaving) void startPendingSave(leaving.id, leaving.entry, true);
        return;
      }
      if (seq !== openSeqRef.current) {
        // A newer switch superseded this read. The leaving snapshot still has
        // to be persisted (the newer switch may not have captured it again).
        if (leaving) void startPendingSave(leaving.id, leaving.entry, true);
        return;
      }
      if (!result.ok || !result.note) {
        revertToPrevious();
        if (leaving) void startPendingSave(leaving.id, leaving.entry, true);
        showToast(result.error || "Cannot read note");
        return;
      }
      const note = result.note;
      const pendingTarget = pendingSavesRef.current.get(note.id);
      activeIdRef.current = note.id;
      activeNoteRef.current = note;
      latestMarkdownRef.current = note.content;
      setActiveId(note.id);
      setActiveNote(note);
      setTitleDraft(note.title);
      setMenuNoteId(null);
      setAppearanceOpen(false);
      setLocked(false);
      setSaveState(pendingTarget ? "saving" : "idle");
      setEditorLoading(true);
      if (pendingTarget && editorRef.current) {
        // This note was left while its save was still pending. Load the latest
        // in-memory snapshot directly instead of the stale file on disk.
        editorRef.current.setValue(pendingTarget.value);
      } else {
        loadEditor(pendingTarget?.markdown ?? note.content);
      }
      setEditorLoading(false);
      if (leaving) void startPendingSave(leaving.id, leaving.entry, true);
      if (pendingTarget) {
        if (pendingTarget.failed) {
          pendingTarget.failed = false;
          pendingTarget.task = null;
          delete pendingTarget.markdown;
        }
        void startPendingSave(note.id, pendingTarget, true);
      }
    },
    [api, capturePendingSave, loadEditor, showToast, startPendingSave]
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

  // Pretext height estimates + content-visibility keep re-wrapping large notes
  // cheap: only blocks near the viewport are laid out by the browser.
  const hasActiveNote = activeNote !== null;
  useEffect(() => {
    const wrap = editorWrapRef.current;
    if (!wrap) {
      layoutRef.current = null;
      return;
    }
    const controller = new PlatePretextBlockLayout(wrap);
    layoutRef.current = controller;
    return () => {
      controller.dispose();
      if (layoutRef.current === controller) layoutRef.current = null;
    };
  }, [hasActiveNote]);

  useEffect(() => {
    layoutRef.current?.requestNow();
  }, [
    activeId,
    editorLoading,
    theme,
    activeStyle.font,
    activeStyle.fontSize,
    activeStyle.fullWidth,
    activeStyle.toc,
  ]);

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
    const seq = ++openSeqRef.current;
    const leaving = capturePendingSave();
    let result: Awaited<ReturnType<NotesApi["create"]>>;
    try {
      result = await api.create(folder);
    } catch (error) {
      if (leaving) void startPendingSave(leaving.id, leaving.entry, true);
      showToast(String(error));
      return;
    }
    if (leaving) void startPendingSave(leaving.id, leaving.entry, true);
    if (!result.ok || !result.note) {
      showToast(result.error || "Cannot create note");
      return;
    }
    if (result.listing) applyListing(result.listing);
    if (seq !== openSeqRef.current) return;
    const note = result.note;
    activeIdRef.current = note.id;
    activeNoteRef.current = note;
    latestMarkdownRef.current = note.content;
    setActiveId(note.id);
    setActiveNote(note);
    setTitleDraft(note.title);
    setMenuNoteId(null);
    setAppearanceOpen(false);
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
    if (id === activeIdRef.current) await flushSave();
    const result = await api.remove(id);
    if (!result.ok) {
      showToast(result.error || "Cannot delete note");
      return;
    }
    pendingSavesRef.current.delete(id);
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
    const result = await api.deleteFolder(path);
    if (!result.ok) {
      showToast(result.error || "Cannot delete folder");
      return;
    }
    if (result.listing) applyListing(result.listing);
  };

  const updateStyle = async (patch: Partial<NoteStyle>) => {
    const current = activeNoteRef.current;
    if (!current) return;
    const wasToc = Boolean(resolveNoteStyle(current.style, defaultStyleResolved).toc);
  const next: NoteStyle = normalizeNoteStyle({
    ...resolveNoteStyle(current.style, defaultStyleResolved),
    ...patch,
    customStyle: true,
  });
    const optimistic = { ...current, style: next };
    activeNoteRef.current = optimistic;
    setActiveNote(optimistic);
    const result = await api.setStyle(current.id, next);
    if (!result.ok) {
      activeNoteRef.current = current;
      setActiveNote(current);
      showToast(result.error || "Cannot update layout");
      return;
    }
    if (result.listing) applyListing(result.listing);
    if (next.toc && !wasToc) window.requestAnimationFrame(updateHeadings);
  };

  const executeConfirmedDelete = async () => {
    const target = confirmTarget;
    if (!target) return;
    setConfirmTarget(null);
    if (target.kind === "note") await deleteNote(target.id);
    else await deleteFolder(target.path);
  };

  useEffect(() => {
    if (!menuNoteId) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest(".nt-note-menu") || target.closest(".nt-note-more")) return;
      setMenuNoteId(null);
      setAppearanceOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuNoteId(null);
        setAppearanceOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuNoteId]);

  useEffect(() => {
    if (!confirmTarget) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConfirmTarget(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [confirmTarget]);

  useEffect(() => {
    if (!sortMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if ((event.target as HTMLElement).closest(".nt-sort-picker")) return;
      setSortMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSortMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [sortMenuOpen]);

  useEffect(() => {
    void dragWindow()?.isMaximized?.().then((value) => setMaximized(Boolean(value))).catch(() => undefined);
  }, []);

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

  const sortedNotes = useMemo(() => {
    if (sortBy === "manual") return notes;
    const direction = sortDir === "asc" ? 1 : -1;
    const field = sortBy === "created" ? "createdAt" : "updatedAt";
    return [...notes].sort((a, b) => {
      const left = Number(a[field] || 0);
      const right = Number(b[field] || 0);
      return (left - right) * direction || a.title.localeCompare(b.title);
    });
  }, [notes, sortBy, sortDir]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortedNotes.filter((note) => {
      if (filter === "favorites" && !note.favorite) return false;
      if (!q) return true;
      return (
        note.title.toLowerCase().includes(q) ||
        note.excerpt.toLowerCase().includes(q) ||
        note.searchText.toLowerCase().includes(q)
      );
    });
  }, [sortedNotes, query, filter]);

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
        </div>
      </li>
    );
  };

  const onTitleBarMouseDown = (event: ReactMouseEvent<HTMLElement>) => {
    // The second mousedown of a double click must not start a drag; Tauri's
    // built-in drag-region script is not used here (the titlebar has no
    // data-tauri-drag-region attribute), so React owns both gestures and a
    // double click toggles maximize exactly once.
    if (event.button !== 0 || event.detail > 1) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, textarea, a, [contenteditable], [role='button']")) return;
    event.preventDefault();
    void dragWindow()?.startDragging?.().catch(() => undefined);
  };

  const toggleMaximize = async () => {
    const win = dragWindow();
    try {
      await win?.toggleMaximize?.();
      const value = await win?.isMaximized?.();
      setMaximized(Boolean(value));
    } catch {
      /* ignore */
    }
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

  const hasDraggedFiles = (event: DragEvent<HTMLElement>) =>
    Array.from(event.dataTransfer?.types || []).includes("Files");
  const onNotesDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    setFileDragActive(true);
  };
  const onNotesDragOver = (event: DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    if (!fileDragActive) setFileDragActive(true);
  };
  const onNotesDragLeave = (event: DragEvent<HTMLElement>) => {
    const related = event.relatedTarget as Node | null;
    if (related && event.currentTarget.contains(related)) return;
    setFileDragActive(false);
  };
  const onNotesDrop = (event: DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setFileDragActive(false);
    const files = Array.from(event.dataTransfer?.files || []);
    if (!files.length || !activeIdRef.current) return;
    addCrashBreadcrumb("notes.drop.files", { count: files.length });
    void editorRef.current?.insertFiles(files);
  };

  return (
    <div
      className={cn("nt-shell", !sidebarOpen && "is-sidebar-closed", maximized && "is-maximized")}
      data-testid="notes-window"
      onContextMenu={(event) => event.preventDefault()}
    >
      <header
        className="nt-titlebar"
        onMouseDown={onTitleBarMouseDown}
        onDoubleClick={(event) => {
          if ((event.target as HTMLElement).closest("button, input, textarea")) return;
          void toggleMaximize();
        }}
      >
        <div className="nt-titlebar-brand">
          <span className="nt-brand-mark" aria-hidden="true">
            <NotebookPen size={15} strokeWidth={1.9} />
          </span>
          <span className="nt-brand-name">Lexora</span>
          <span className="nt-brand-sep" aria-hidden="true">/</span>
          <span className="nt-brand-module">{t("notes.title")}</span>
        </div>
        <div className="nt-titlebar-spacer" />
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
            className="nt-title-icon"
            aria-label={maximized ? t("notes.restore") : t("notes.maximize")}
            aria-pressed={maximized}
            data-testid="notes-maximize"
            onClick={() => void toggleMaximize()}
          >
            {maximized ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="nt-title-icon nt-close"
            aria-label={t("notes.close")}
            data-testid="notes-close"
            onClick={() => {
              // Keep pending snapshots writing even though the window is hidden.
              void api.hide();
              void flushSave();
            }}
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

            <div className="nt-sort-row">
              <ArrowUpDown size={12} aria-hidden="true" />
              <div className="nt-sort-picker">
                <button
                  type="button"
                  className="nt-sort-select"
                  aria-label={t("notes.sortLabel")}
                  aria-haspopup="listbox"
                  aria-expanded={sortMenuOpen}
                  data-testid="notes-sort-key"
                  onClick={() => setSortMenuOpen((open) => !open)}
                >
                  <span>
                    {sortBy === "manual"
                      ? t("notes.sortManual")
                      : sortBy === "updated"
                        ? t("notes.sortUpdated")
                        : t("notes.sortCreated")}
                  </span>
                  <ChevronDown size={13} aria-hidden="true" />
                </button>
                {sortMenuOpen ? (
                  <div className="nt-sort-menu" role="listbox" aria-label={t("notes.sortLabel")} data-testid="notes-sort-menu">
                    {(
                      [
                        ["manual", "notes.sortManual"],
                        ["updated", "notes.sortUpdated"],
                        ["created", "notes.sortCreated"],
                      ] as const
                    ).map(([value, labelKey]) => (
                      <button
                        key={value}
                        type="button"
                        role="option"
                        aria-selected={sortBy === value}
                        className={cn("nt-sort-option", sortBy === value && "is-active")}
                        data-testid={`notes-sort-option-${value}`}
                        onClick={() => {
                          setSortBy(value);
                          setSortMenuOpen(false);
                        }}
                      >
                        <span>{t(labelKey)}</span>
                        {sortBy === value ? <Check size={12} aria-hidden="true" /> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                className="nt-sort-dir"
                aria-label={sortDir === "asc" ? t("notes.sortAsc") : t("notes.sortDesc")}
                disabled={sortBy === "manual"}
                onClick={() => setSortDir((dir) => (dir === "asc" ? "desc" : "asc"))}
                data-testid="notes-sort-dir"
              >
                {sortDir === "asc" ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />}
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

              {filter === "favorites" && favoriteNotes.length > 0 ? (
                <section className="nt-section" data-testid="notes-favorites-section">
                  <div className="nt-section-label">
                    <Star size={12} aria-hidden="true" />
                    <span>{t("notes.favorites")}</span>
                    <span className="nt-count">{favoriteNotes.length}</span>
                  </div>
                  <ul className="nt-note-list">{favoriteNotes.map(renderNoteRow)}</ul>
                </section>
              ) : null}

              {filter === "all"
                ? folders
                    .filter((folder) => !searching || folderNoteMap.has(folder.path))
                    .map((folder) => {
                      const list = folderNoteMap.get(folder.path) ?? [];
                      const folderTotal = notes.filter((note) => note.folder === folder.path).length;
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
                            {folderTotal === 0 ? (
                              <button
                                type="button"
                                className="nt-folder-delete"
                                aria-label={t("notes.deleteFolder")}
                                data-testid="notes-folder-delete"
                                onClick={() => setConfirmTarget({ kind: "folder", path: folder.path, name: folder.name })}
                              >
                                <Trash2 size={11} aria-hidden="true" />
                              </button>
                            ) : null}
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

        <main
          className={cn("nt-main", activeStyle.fullWidth && "is-fullwidth")}
          data-testid="notes-main"
          onContextMenu={(event) => event.preventDefault()}
          onDragEnter={onNotesDragEnter}
          onDragOver={onNotesDragOver}
          onDragLeave={onNotesDragLeave}
          onDrop={onNotesDrop}
          onDragEnd={() => setFileDragActive(false)}
        >
          {activeNote ? (
            <>
              <button
                type="button"
                className="nt-title-icon nt-doc-more"
                aria-label={t("notes.moreActions")}
                aria-haspopup="menu"
                aria-expanded={menuNoteId === activeNote.id}
                data-testid="notes-more"
                onClick={(event) => {
                  event.stopPropagation();
                  setAppearanceOpen(false);
                  setMenuNoteId((current) => (current === activeNote.id ? null : activeNote.id));
                }}
              >
                <MoreHorizontal size={17} aria-hidden="true" />
              </button>
              {menuNoteId === activeNote.id ? (
                <div className="nt-note-menu nt-doc-menu" role="menu" onPointerDown={(event) => event.stopPropagation()} data-testid="notes-note-menu">
                  <button
                    type="button"
                    className="nt-menu-item"
                    role="menuitem"
                    aria-expanded={appearanceOpen}
                    data-testid="notes-menu-appearance"
                    onClick={() => setAppearanceOpen((open) => !open)}
                  >
                    <span>{t("notes.appearanceAndLayout")}</span>
                    {appearanceOpen ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
                  </button>
                  {appearanceOpen ? (
                    <div className="nt-appearance" data-testid="notes-appearance">
                      <div className="nt-appearance-label">{t("notes.fontStyle")}</div>
                      <div className="nt-font-options" role="group" aria-label={t("notes.fontStyle")}>
                        {(["default", "sans", "serif", "kai", "mono"] as const).map((font) => (
                          <button
                            key={font}
                            type="button"
                            className={cn("nt-font-option", "is-" + font, activeStyle.font === font && "is-active")}
                            aria-pressed={activeStyle.font === font}
                            data-testid={"notes-font-" + font}
                            onClick={() => void updateStyle({ font })}
                          >
                            <span className="nt-font-sample">Ag</span>
                            <span>{t("notes.font." + font)}</span>
                          </button>
                        ))}
                      </div>
                      <div className="nt-appearance-label">{t("notes.fontSize")}</div>
                      <div
                        className="nt-font-options nt-font-size-options"
                        role="group"
                        aria-label={t("notes.fontSize")}
                      >
                        {(["sm", "md", "lg", "xl"] as const).map((size) => (
                          <button
                            key={size}
                            type="button"
                            className={cn(
                              "nt-font-option nt-font-size-option",
                              activeStyle.fontSize === size && "is-active"
                            )}
                            aria-pressed={activeStyle.fontSize === size}
                            data-testid={"notes-font-size-" + size}
                            onClick={() => void updateStyle({ fontSize: size })}
                          >
                            <span>{t("notes.fontSize." + size)}</span>
                          </button>
                        ))}
                      </div>
                      <div className="nt-appearance-label">{t("notes.appearanceLabel")}</div>
                      {([
                        ["fullWidth", "notes.fullWidth", "notes.fullWidthDesc"],
                        ["toc", "notes.toc", "notes.tocDesc"],
                      ] as const).map(([key, labelKey, descKey]) => (
                        <div className="nt-switch-row" key={key}>
                          <span>
                            <span className="nt-switch-label">{t(labelKey)}</span>
                            <span className="nt-switch-desc">{t(descKey)}</span>
                          </span>
                          <button
                            type="button"
                            role="switch"
                            className="nt-switch"
                            aria-checked={Boolean(activeStyle[key])}
                            aria-label={t(labelKey)}
                            data-testid={"notes-style-" + key}
                            onClick={() => void updateStyle({ [key]: !activeStyle[key] })}
                          >
                            <span />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div className="nt-menu-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className="nt-menu-item is-danger"
                    role="menuitem"
                    data-testid="notes-menu-delete"
                    onClick={() => {
                      setMenuNoteId(null);
                      setAppearanceOpen(false);
                      setConfirmTarget({ kind: "note", id: activeNote.id, title: activeNote.title });
                    }}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    <span>{t("notes.delete")}</span>
                  </button>
                </div>
              ) : null}
            </>
          ) : null}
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
                <div className="nt-doc-times" data-testid="notes-times">
                  <span>{t("notes.createdAt", { time: formatNoteTime(activeNote.createdAt, locale) })}</span>
                  <span className="nt-doc-meta-sep" aria-hidden="true">·</span>
                  <span>{t("notes.updatedAt", { time: formatNoteTime(activeNote.updatedAt, locale) })}</span>
                </div>
              </div>

              <div
                ref={editorWrapRef}
                className={cn(
                  "nt-editor-wrap",
                  locked && "is-locked",
                  activeStyle.font === "serif" && "is-serif",
                  activeStyle.font === "mono" && "is-mono",
                  activeStyle.font === "sans" && "is-sans",
                  activeStyle.font === "kai" && "is-kai",
                  activeStyle.fontSize === "sm" && "is-small",
                  `is-font-${activeStyle.fontSize}`,
                  activeStyle.fullWidth && "is-fullwidth",
                  activeStyle.toc && "has-toc"
                )}
                data-testid="notes-editor-wrap"
                onKeyDownCapture={
                  editorLoading
                    ? (event) => {
                        // The opaque loading layer hides the previous note's
                        // DOM while the target note loads; swallow keys so they
                        // cannot edit that hidden document.
                        event.preventDefault();
                        event.stopPropagation();
                      }
                    : undefined
                }
              >
                {editorLoading ? (
                  <div className="nt-editor-loading" data-testid="notes-editor-loading" role="status">
                    <LoaderCircle size={16} className="nt-spin" aria-hidden="true" />
                    <span>{t("notes.loading")}</span>
                  </div>
                ) : null}
                <NotesPlateEditor
                  ref={editorRef}
                  initialMarkdown={latestMarkdownRef.current}
                  locale={locale === "en" ? "en" : "zh"}
                  aiSkills={aiSkills}
                  selectionToolbar={selectionToolbar}
                  slashCommands={slashCommands}
                  listDefaults={listDefaults}
                  baseFontSize={NOTES_FONT_SIZE_PX[activeStyle.fontSize]}
                  theme={theme}
                  editable={!locked}
                  onChange={handleEditorChange}
                />
              </div>
              {activeStyle.toc && headings.length > 0 ? (
                <aside className="nt-toc" aria-label={t("notes.toc")} data-testid="notes-toc">
                  <div className="nt-toc-title">{t("notes.toc")}</div>
                  <nav>
                    {headings.map((heading) => (
                      <button
                        key={heading.id}
                        type="button"
                        className={cn("nt-toc-item", "is-level-" + heading.level)}
                        onClick={() => {
                          const allHeadings = document.querySelectorAll<HTMLElement>(".nt-editor .slate-h1, .nt-editor .slate-h2, .nt-editor .slate-h3");
                          const targetIndex = Number(heading.id.split("-").pop());
                          const element = Number.isFinite(targetIndex) ? allHeadings[targetIndex] : null;
                          const scroller = document.querySelector<HTMLElement>(".nt-editor-wrap");
                          if (element && scroller) {
                            const top = element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 20;
                            scroller.scrollTop = Math.max(0, top);
                          }
                        }}
                      >
                        {heading.text || "—"}
                      </button>
                    ))}
                  </nav>
                </aside>
              ) : null}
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
          {fileDragActive ? (
            <div className="nt-drop-overlay" data-testid="notes-drop-overlay" aria-hidden="true">
              <div className="nt-drop-card">
                <Upload size={26} strokeWidth={1.8} aria-hidden="true" />
                <strong>{t("notes.editor.dropTitle")}</strong>
                <span>{t("notes.editor.dropDesc")}</span>
              </div>
            </div>
          ) : null}
        </main>
      </div>

      {confirmTarget ? (
        <div
          className="nt-modal-backdrop"
          data-testid="notes-confirm-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setConfirmTarget(null);
          }}
        >
          <div className="nt-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="nt-confirm-title" data-testid="notes-confirm-dialog">
            <span className="nt-confirm-icon" aria-hidden="true">
              <TriangleAlert size={20} strokeWidth={1.7} />
            </span>
            <h2 id="nt-confirm-title">
              {confirmTarget.kind === "note" ? t("notes.confirmDeleteNoteTitle") : t("notes.confirmDeleteFolderTitle")}
            </h2>
            <p>
              {confirmTarget.kind === "note"
                ? t("notes.confirmDeleteNoteMessage", { name: confirmTarget.title })
                : t("notes.confirmDeleteFolderMessage", { name: confirmTarget.name })}
            </p>
            <div className="nt-confirm-actions">
              <button type="button" className="nt-confirm-cancel" onClick={() => setConfirmTarget(null)} data-testid="notes-confirm-cancel">
                {t("notes.cancel")}
              </button>
              <button type="button" className="nt-confirm-delete" onClick={() => void executeConfirmedDelete()} data-testid="notes-confirm-delete">
                {t("notes.delete")}
              </button>
            </div>
          </div>
        </div>
      ) : null}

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
