import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/longshot.css";
import "../styles/industrial.css";

import { createRoot } from "react-dom/client";

import { longshotQueryTheme } from "@/lib/longshot/model";
import { initSystemTheme } from "@/lib/theme";
import { LongshotBarWindow } from "@/windows/LongshotBarWindow";

/* Floating capsule lives on a transparent frameless window. */
document.documentElement.dataset.window = "longshot-bar";
const theme = longshotQueryTheme(window.location.search);
if (theme) {
  document.documentElement.dataset.theme = theme;
} else {
  initSystemTheme();
}

createRoot(document.getElementById("root")!).render(<LongshotBarWindow />);
