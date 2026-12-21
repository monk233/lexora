import "@blocknote/mantine/style.css";
import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/taste.css";
import "../styles/notes.css";

import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { I18nProvider, normalizeLocale, type Locale } from "@/lib/i18n";
import { invokeSafe } from "@/lib/tauri";
import { initSystemTheme } from "@/lib/theme";
import { NotesWindow } from "@/windows/NotesWindow";

document.documentElement.dataset.window = "notes";
initSystemTheme();

function NotesRoot() {
  const [locale, setLocale] = useState<Locale>(() =>
    normalizeLocale(navigator.language || "zh")
  );
  useEffect(() => {
    let alive = true;
    const sync = async () => {
      const state = await invokeSafe<{ locale?: string }>("get_state");
      if (alive && state.locale) setLocale(normalizeLocale(state.locale));
    };
    void sync();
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
      unlisten?.();
    };
  }, []);
  return (
    <I18nProvider locale={locale}>
      <NotesWindow />
    </I18nProvider>
  );
}

createRoot(document.getElementById("root")!).render(<NotesRoot />);
