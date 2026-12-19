import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/capture.css";
import "../styles/industrial.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { CaptureWindow } from "@/windows/CaptureWindow";

/* One transparent overlay window per monitor (`capture.html?monitor=N&lang=`).
 * The document itself must never paint a background, otherwise the show()
 * after `capture_ready` would flash white/black before the frozen screenshot. */
document.documentElement.dataset.window = "capture";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<CaptureWindow />);
