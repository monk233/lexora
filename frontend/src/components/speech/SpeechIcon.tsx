import { Volume2 } from "lucide-react";

/**
 * Read-aloud glyph. At rest it is the familiar speaker icon; while audio is
 * loading or playing it becomes a live four-bar equalizer.
 */
export function SpeechIcon({
  speaking = false,
  size = 15,
}: {
  speaking?: boolean;
  size?: number;
}) {
  if (!speaking) {
    return <Volume2 size={size} aria-hidden="true" />;
  }
  return (
    <span
      className="lx-speaking-bars"
      style={{ width: size, height: size }}
      data-testid="speaking-bars"
      aria-hidden="true"
    >
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}
