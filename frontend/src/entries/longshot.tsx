import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/longshot.css";
import "../styles/industrial.css";

import { createRoot } from "react-dom/client";

import { longshotQueryTheme } from "@/lib/longshot/model";
import { initSystemTheme } from "@/lib/theme";
import { LongshotWindow } from "@/windows/LongshotWindow";

/* Transparent frameless preview: html/body/#root must never paint a background. */
document.documentElement.dataset.window = "longshot";
const theme = longshotQueryTheme(window.location.search);
if (theme) {
  document.documentElement.dataset.theme = theme;
} else {
  initSystemTheme();
}

createRoot(document.getElementById("root")!).render(<LongshotWindow />);
