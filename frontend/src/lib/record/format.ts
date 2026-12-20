/* Pure formatting/parsing helpers shared by the recording windows. */

export function clamp(value: number, min: number, max: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return min;
  return Math.min(Math.max(numeric, min), max);
}

/** Human-readable message from an unknown rejection. */
export function errorText(error: unknown): string {
  if (error === null || error === undefined) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const candidate = error as { message?: unknown; error?: unknown };
    if (typeof candidate.message === "string" && candidate.message) return candidate.message;
    if (typeof candidate.error === "string" && candidate.error) return candidate.error;
  }
  try {
    return String(error);
  } catch {
    return "";
  }
}

/** `HH:MM:SS` used by the recording timer (always two-digit groups). */
export function formatHms(ms: number | null | undefined): string {
  const totalSeconds = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

/** `M:SS` (or `H:MM:SS`) for playback readouts. */
export function formatPlaybackTime(seconds: number | null | undefined): string {
  const totalSeconds = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

/** Trim-selection length with tenths, e.g. `0:03.2` / `1:02:03.4`. */
export function formatClipDuration(ms: number | null | undefined): string {
  const totalTenths = Math.max(0, Math.round((Number(ms) || 0) / 100));
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const tail = `${String(seconds).padStart(2, "0")}.${tenths}`;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${tail}`;
  }
  return `${minutes}:${tail}`;
}

/** Seconds input formatting: two decimals at most, no trailing zeros. */
export function formatSecondsInput(seconds: number): string {
  const numeric = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return String(Math.round(numeric * 100) / 100);
}

export function formatFileSize(bytes: number | null | undefined): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "";
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let amount = value / 1024;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index += 1;
  }
  const digits = amount >= 100 ? 0 : amount >= 10 ? 1 : 2;
  return `${amount.toFixed(digits).replace(/\.0+$/, "")} ${units[index]}`;
}

/** File name from an absolute Windows/POSIX path. */
export function fileBasename(path: string | null | undefined): string {
  const raw = String(path ?? "");
  const parts = raw.split(/[\\/]/).filter((part) => part.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : "";
}

/** Parse a seconds input; `null` means the field is not a finite number. */
export function parseSecondsInput(raw: string): number | null {
  const text = String(raw ?? "").trim();
  if (text === "") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** Extract `W × H` from a backend label such as `区域 800×600`. */
export function parseRegionSize(label: string | null | undefined): { width: number; height: number } | null {
  const match = /(\d{2,5})\s*[×xX*]\s*(\d{2,5})/.exec(String(label ?? ""));
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { width, height };
}

export function formatResolution(width: number | null | undefined, height: number | null | undefined): string {
  const w = Math.round(Number(width) || 0);
  const h = Math.round(Number(height) || 0);
  if (w <= 0 || h <= 0) return "";
  return `${w} × ${h}`;
}
