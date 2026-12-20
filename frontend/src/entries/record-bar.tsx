import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/record.css";
import "../styles/taste.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { RecordBarWindow } from "@/windows/RecordBarWindow";

/* Transparent frameless control bar: html/body must never paint a background. */
document.documentElement.dataset.window = "record-bar";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<RecordBarWindow />);
