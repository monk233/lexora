import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/record.css";
import "../styles/taste.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { RecordSelectWindow } from "@/windows/RecordSelectWindow";

/* Transparent full-display overlay: only masks, frame and hints are painted. */
document.documentElement.dataset.window = "record-select";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<RecordSelectWindow />);
