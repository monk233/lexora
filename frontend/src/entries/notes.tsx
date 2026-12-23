import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/taste.css";
import "../styles/notes.css";

import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { I18nProvider, normalizeLocale, type Locale } from "@/lib/i18n";
import { invokeSafe } from "@/lib/tauri";
import { initSystemTheme } from "@/lib/theme";
import { addCrashBreadcrumb, installCrashLogging } from "@/lib/crashLog";
import { NotesErrorBoundary } from "@/components/notes/NotesErrorBoundary";
import {
  defaultNotesAiSkills,
  normalizeNotesAiSkills,
  type NotesAiSkill,
} from "@/lib/notes/aiSkills";
import {
  DEFAULT_NOTE_STYLE,
  normalizeNoteStyle,
  type NoteStyle,
} from "@/lib/notes/api";
import {
  DEFAULT_NOTES_SELECTION_TOOLBAR,
  normalizeNotesSelectionToolbar,
  type NotesSelectionToolbarId,
} from "@/lib/notes/selectionToolbar";
import { NotesWindow } from "@/windows/NotesWindow";

document.documentElement.dataset.window = "notes";
initSystemTheme();
installCrashLogging("notes");

function NotesRoot() {
  const [locale, setLocale] = useState<Locale>(() =>
    normalizeLocale(navigator.language || "zh")
  );
  const [aiSkills, setAiSkills] = useState<NotesAiSkill[]>(() => defaultNotesAiSkills());
  const [defaultStyle, setDefaultStyle] = useState<NoteStyle>(() => ({ ...DEFAULT_NOTE_STYLE }));
  const [selectionToolbar, setSelectionToolbar] = useState<NotesSelectionToolbarId[]>(() => [
    ...DEFAULT_NOTES_SELECTION_TOOLBAR,
  ]);
  useEffect(() => {
    let alive = true;
    const sync = async () => {
      addCrashBreadcrumb("notes.sync");
      const state = await invokeSafe<{
        locale?: string;
        settings?: { notes?: { aiSkills?: unknown; defaultStyle?: unknown; selectionToolbar?: unknown } };
      }>("get_state");
      if (!alive) return;
      if (state.locale) setLocale(normalizeLocale(state.locale));
      if (state.settings?.notes?.aiSkills) {
        setAiSkills(normalizeNotesAiSkills(state.settings.notes.aiSkills));
      }
      if (state.settings?.notes?.defaultStyle) {
        setDefaultStyle(
          normalizeNoteStyle(state.settings.notes.defaultStyle as Partial<NoteStyle>)
        );
      }
      if (state.settings?.notes?.selectionToolbar !== undefined) {
        setSelectionToolbar(normalizeNotesSelectionToolbar(state.settings.notes.selectionToolbar));
      }
    };
    void sync();
    const onFocus = () => void sync();
    window.addEventListener("focus", onFocus);
    const event = window.__TAURI__?.event;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void event
      ?.listen?.("notes-show", () => void sync(), { target: { kind: "WebviewWindow", label: "notes" } })
      .then((dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      disposed = true;
      window.removeEventListener("focus", onFocus);
      unlisten?.();
    };
  }, []);
  return (
    <I18nProvider locale={locale}>
      <NotesErrorBoundary>
        <NotesWindow
          aiSkills={aiSkills}
          defaultStyle={defaultStyle}
          selectionToolbar={selectionToolbar}
        />
      </NotesErrorBoundary>
    </I18nProvider>
  );
}

createRoot(document.getElementById("root")!).render(<NotesRoot />);
