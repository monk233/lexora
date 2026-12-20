import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/settings.css";
import "../styles/record.css";
import "../styles/taste.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { SettingsWindow } from "@/windows/SettingsWindow";

/* Settings is a normal framed window: the paper surface is painted by
 * settings.css through the Lexora tokens. Follow the OS scheme until the
 * saved app.theme arrives from get_state. */
initSystemTheme();

createRoot(document.getElementById("root")!).render(<SettingsWindow />);
