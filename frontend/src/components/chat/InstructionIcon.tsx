import { Code, Command, Languages, Lightbulb, List, Sparkles } from "lucide-react";

/** Icon shown for a slash instruction in the chat input, menu and settings. */
export function InstructionIcon({ id, size = 14 }: { id: string; size?: number }) {
  switch (id) {
    case "translate":
      return <Languages size={size} aria-hidden="true" />;
    case "polish":
      return <Sparkles size={size} aria-hidden="true" />;
    case "summarize":
      return <List size={size} aria-hidden="true" />;
    case "explain":
      return <Lightbulb size={size} aria-hidden="true" />;
    case "code":
      return <Code size={size} aria-hidden="true" />;
    default:
      return <Command size={size} aria-hidden="true" />;
  }
}
