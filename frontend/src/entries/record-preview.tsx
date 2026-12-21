import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/record.css";
import "../styles/taste.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { RecordPreviewWindow } from "@/windows/RecordPreviewWindow";

/* Frameless recording preview; the themed window paints its own chrome. */
document.documentElement.dataset.window = "record-preview";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<RecordPreviewWindow />);
