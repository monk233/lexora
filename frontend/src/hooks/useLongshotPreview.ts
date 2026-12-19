/* React adapter for the long-screenshot preview window.
 *
 * The scheduler in lib/longshot/preview-controller.ts owns the legacy timing
 * and race rules. This hook adds the two-layer <img> double buffer:
 *   1. a preview data URL is placed on the back layer (opacity 0, still laid
 *      out so the webview decodes it);
 *   2. once `decode()`/`onload` resolves, that layer is promoted to `.is-front`
 *      and the previous layer is hidden in the same commit — no fade, no flash;
 *   3. a newer preview supersedes an older pending decode (render token), and
 *      the first promoted frame calls `longshot_preview_ready` exactly once.
 */
import { useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";

import type { LongshotApi } from "@/lib/longshot/model";
import { nextLayerIndex } from "@/lib/longshot/model";
import {
  createLongshotPreviewController,
  type LongshotPreviewController,
} from "@/lib/longshot/preview-controller";

export interface UseLongshotPreviewOptions {
  api: LongshotApi;
  /** Undefined keeps the legacy `!window.__TAURI__.core` browser-preview rule. */
  previewMode?: boolean;
}

export interface LongshotPreviewView {
  layerSrc: [string, string];
  front: 0 | 1;
  hasFrame: boolean;
  imageRefs: [
    MutableRefObject<HTMLImageElement | null>,
    MutableRefObject<HTMLImageElement | null>,
  ];
}

interface PendingRender {
  token: number;
  layer: 0 | 1;
  dataUrl: string;
  startedAt: number;
}

function previewNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export function useLongshotPreview(options: UseLongshotPreviewOptions): LongshotPreviewView {
  const { api, previewMode } = options;
  const [layerSrc, setLayerSrc] = useState<[string, string]>(["", ""]);
  const [front, setFront] = useState<0 | 1>(0);
  const [hasFrame, setHasFrame] = useState(false);
  const [renderTick, setRenderTick] = useState(0);

  const image0Ref = useRef<HTMLImageElement | null>(null);
  const image1Ref = useRef<HTMLImageElement | null>(null);
  const frontRef = useRef<0 | 1>(0);
  const tokenRef = useRef(0);
  const pendingRef = useRef<PendingRender | null>(null);
  const controllerRef = useRef<LongshotPreviewController | null>(null);

  useEffect(() => {
    const enqueue = (dataUrl: string) => {
      const token = tokenRef.current + 1;
      tokenRef.current = token;
      const layer = nextLayerIndex(frontRef.current);
      pendingRef.current = { token, layer, dataUrl, startedAt: previewNow() };
      setLayerSrc((previous) => {
        const next: [string, string] = [previous[0], previous[1]];
        next[layer] = dataUrl;
        return next;
      });
      setRenderTick((tick) => tick + 1);
    };

    const controller = createLongshotPreviewController({
      api,
      previewMode,
      onPreview: enqueue,
    });
    controllerRef.current = controller;
    if (typeof window !== "undefined") {
      /* Legacy CDP hooks: window.__longshotState / window.__longshotRefresh. */
      window.__longshotState = controller.state;
      window.__longshotRefresh = () => controller.refresh();
    }
    const stop = controller.start();
    return () => {
      stop();
      controller.dispose();
      controllerRef.current = null;
    };
  }, [api, previewMode]);

  useEffect(() => {
    const pending = pendingRef.current;
    const controller = controllerRef.current;
    if (!pending || !controller) return;
    const image = pending.layer === 0 ? image0Ref.current : image1Ref.current;
    if (!image) return;
    const { token, layer, dataUrl, startedAt } = pending;
    let applied = false;
    let cancelled = false;

    const apply = () => {
      if (applied || cancelled) return;
      if (token !== tokenRef.current) return;
      if (controller.isLocked()) return;
      applied = true;
      if (pendingRef.current && pendingRef.current.token === token) {
        pendingRef.current = null;
      }
      frontRef.current = layer;
      setFront(layer);
      setHasFrame(true);
      controller.markRendered(dataUrl.length, startedAt, layer);
    };

    image.onload = apply;
    image.onerror = () => {
      image.onerror = null;
      image.onload = null;
    };
    if (typeof image.decode === "function") {
      try {
        const decoded = image.decode();
        if (decoded && typeof decoded.then === "function") {
          decoded.then(apply, () => {
            /* the onload handler still applies the frame */
          });
        }
      } catch {
        /* the onload handler still applies the frame */
      }
    }
    if (image.complete && image.naturalWidth > 0) apply();

    return () => {
      cancelled = true;
      if (image.onload === apply) image.onload = null;
      image.onerror = null;
    };
  }, [layerSrc, renderTick]);

  return {
    layerSrc,
    front,
    hasFrame,
    imageRefs: [image0Ref, image1Ref],
  };
}
