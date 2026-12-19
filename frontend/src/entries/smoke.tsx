import "@rare-ui/core/styles.layer.css";
import "../styles/globals.css";
import "../styles/industrial.css";

import { createRoot } from "react-dom/client";

import { DesignLab } from "@/components/lab/DesignLab";

createRoot(document.getElementById("root")!).render(<DesignLab />);
