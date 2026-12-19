/* Live download progress merging (port of web/settings.js:961-1041, 5124-5147).
 *
 * `state.downloads` is the backend snapshot; `download-progress` events are
 * authoritative for a running task between snapshots. Events can run
 * concurrently (engine + several models), so entries are tracked by
 * `kind:id` rather than one global slot.
 */
import type { DownloadProgress } from "./types";

export function downloadKey(progress: Pick<DownloadProgress, "kind" | "id">): string {
  return `${String(progress.kind || "model")}:${String(progress.id || "")}`;
}

export function isActiveDownload(progress: DownloadProgress | null | undefined): boolean {
  return (
    !!progress &&
    (progress.status === "downloading" || progress.status === "verifying")
  );
}

/** Overlay active event payloads on top of a backend snapshot, keeping the
 * snapshot's order and appending tasks the snapshot does not mention yet. */
export function mergeDownloads(
  base: DownloadProgress[],
  overrides: Record<string, DownloadProgress>
): DownloadProgress[] {
  const merged = base.map((item) => overrides[downloadKey(item)] ?? item);
  const seen = new Set(merged.map(downloadKey));
  for (const item of Object.values(overrides)) {
    const key = downloadKey(item);
    if (!seen.has(key)) merged.push(item);
  }
  return merged;
}

/**
 * Drop overrides whose download the latest backend snapshot no longer lists:
 * a finished task is removed from the snapshot and must not keep showing a
 * verifying progress bar forever. Keys still in the snapshot (concurrent
 * engine/model tasks) are kept.
 */
export function pruneOverrides(
  overrides: Record<string, DownloadProgress>,
  base: DownloadProgress[]
): Record<string, DownloadProgress> {
  const live = new Set(base.map(downloadKey));
  const next: Record<string, DownloadProgress> = {};
  for (const [key, value] of Object.entries(overrides)) {
    if (live.has(key)) next[key] = value;
  }
  return next;
}

/** A user cancellation is a no-op, not an error to report (legacy helper). */
export function isCancellation(message: string | undefined | null): boolean {
  return /取消|cancel/i.test(String(message ?? ""));
}
