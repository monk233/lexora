import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/record.css";
import "../styles/taste.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { RecordClickWindow } from "@/windows/RecordClickWindow";

/* Recordable click ripple overlay (captured into the video on purpose). */
document.documentElement.dataset.window = "record-click";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<RecordClickWindow />);
