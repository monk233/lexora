import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/chat.css";
import "../styles/taste.css";

import { createRoot } from "react-dom/client";

import { initSystemTheme } from "@/lib/theme";
import { ChatWindow } from "@/windows/ChatWindow";

/* Frameless transparent window: only the floating shell paints a surface. */
document.documentElement.dataset.window = "chat";
initSystemTheme();

createRoot(document.getElementById("root")!).render(<ChatWindow />);
