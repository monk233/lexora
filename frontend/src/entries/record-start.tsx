import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/settings.css";
import "../styles/record.css";
import "../styles/taste.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { RecordStartWindow } from "@/windows/RecordStartWindow";

/* Native framed pre-recording panel; reuses the settings primitives + tokens
 * so light is the default and a dark Taste theme follows automatically. */
document.documentElement.dataset.window = "record-start";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<RecordStartWindow />);
