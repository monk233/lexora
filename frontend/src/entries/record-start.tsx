import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/settings.css";
import "../styles/record.css";
import "../styles/taste.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { RecordStartWindow } from "@/windows/RecordStartWindow";

/* Transparent floating pre-recording capsule; reuses the settings primitives
 * and Taste tokens so every theme's palette, type and shape follow automatically. */
document.documentElement.dataset.window = "record-start";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<RecordStartWindow />);
