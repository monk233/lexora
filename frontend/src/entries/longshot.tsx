import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/longshot.css";
import "../styles/taste.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { LongshotWindow } from "@/windows/LongshotWindow";

/* Transparent frameless preview: html/body/#root must never paint a background. */
document.documentElement.dataset.window = "longshot";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<LongshotWindow />);
