/* Global shortcut helpers (port of web/settings.js:1451-1619).
 *
 * Fixed modifier order Win → Ctrl → Alt → Shift mirrors Rust
 * `settings::normalize_shortcut`; the main-key whitelist matches the contract.
 * Pure functions only: DOM capture-phase work lives in HotkeyRecorder.
 */

/** Named main keys accepted by `normalize_shortcut`, keyed by lowercase key. */
export const HOTKEY_NAMED_KEYS: Record<string, string> = {
  " ": "Space",
  space: "Space",
  spacebar: "Space",
  tab: "Tab",
  enter: "Enter",
  return: "Enter",
  backspace: "Backspace",
  insert: "Insert",
  ins: "Insert",
  delete: "Delete",
  del: "Delete",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pgup: "PageUp",
  pagedown: "PageDown",
  pgdn: "PageDown",
  up: "Up",
  arrowup: "Up",
  down: "Down",
  arrowdown: "Down",
  left: "Left",
  arrowleft: "Left",
  right: "Right",
  arrowright: "Right",
  printscreen: "PrintScreen",
  print: "PrintScreen",
  prtsc: "PrintScreen",
};

/** Bare modifier keys never finish a recording; they are swallowed too. */
export const HOTKEY_MODIFIER_KEYS: Record<string, true> = {
  Control: true,
  Shift: true,
  Alt: true,
  Meta: true,
  OS: true,
  AltGraph: true,
};

export const PICKER_FALLBACK = "Alt+C";
export const CAPTURE_FALLBACK = "Win+Shift+X";
export const QUICK_FALLBACK = "Alt+X";
export const CHAT_FALLBACK = "Alt+Space";
export const RECORD_FALLBACK = "Alt+Q";
export const NOTES_FALLBACK = "Alt+R";

export type HotkeyEvent = Pick<
  KeyboardEvent,
  "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>;

export type HotkeyKeyEvent = Pick<KeyboardEvent, "key" | "code">;

export function isModifierKey(key: string): boolean {
  return HOTKEY_MODIFIER_KEYS[String(key ?? "")] === true;
}

/** Main key from a keyboard event; "" when the key is not allowed. */
export function keyFromEvent(event: HotkeyKeyEvent): string {
  if (!event) return "";
  const key = String(event.key ?? "");
  if (/^[a-zA-Z]$/.test(key)) return key.toUpperCase();
  if (/^[0-9]$/.test(key)) return key;
  const fn = /^f([1-9]|1[0-9]|2[0-4])$/i.exec(key);
  if (fn) return `F${fn[1]}`;
  const named = HOTKEY_NAMED_KEYS[key.toLowerCase()];
  if (named) return named;

  const code = String(event.code ?? "");
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  return "";
}

/** Canonical combination from an event, "" when it cannot be saved. */
export function comboFromEvent(event: HotkeyEvent): string {
  const modifiers: string[] = [];
  if (event.metaKey) modifiers.push("Win");
  if (event.ctrlKey) modifiers.push("Ctrl");
  if (event.altKey) modifiers.push("Alt");
  if (event.shiftKey) modifiers.push("Shift");
  const key = keyFromEvent(event);
  if (!key || modifiers.length === 0) return "";
  return [...modifiers, key].join("+");
}

export type HotkeyIssue = "unsupported-key" | "modifier-required";

/** Why an event did not produce a saveable combo; null = keep recording. */
export function comboIssue(event: HotkeyEvent): HotkeyIssue | null {
  const key = String(event.key ?? "");
  if (isModifierKey(key)) return null;
  if (comboFromEvent(event)) return null;
  return keyFromEvent(event) ? "modifier-required" : "unsupported-key";
}

/** "Ctrl+Alt+P" → "Ctrl + Alt + P" for display only. */
export function formatShortcut(shortcut: string | null | undefined): string {
  return String(shortcut ?? "")
    .split("+")
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
    .join(" + ");
}

/** Stored value for a recorder target; empty/blank falls back to the default. */
export function resolveShortcut(value: string | null | undefined, fallback: string): string {
  const trimmed = String(value ?? "").trim();
  return trimmed || fallback;
}
