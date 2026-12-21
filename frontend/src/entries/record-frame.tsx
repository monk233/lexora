import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/record.css";
import "../styles/taste.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { RecordFrameWindow } from "@/windows/RecordFrameWindow";

/* Capture-excluded fluorescent border around the active recording source. */
document.documentElement.dataset.window = "record-frame";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<RecordFrameWindow />);
