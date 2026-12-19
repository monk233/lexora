import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/pin.css";
import "../styles/industrial.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { PinWindow } from "@/windows/PinWindow";

document.documentElement.dataset.window = "pin";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<PinWindow />);
