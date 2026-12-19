import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/quicktranslate.css";
import "../styles/industrial.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { QuickTranslateWindow } from "@/windows/QuickTranslateWindow";

/* Frameless transparent window: the document itself must never paint a background. */
document.documentElement.dataset.window = "quicktranslate";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<QuickTranslateWindow />);
