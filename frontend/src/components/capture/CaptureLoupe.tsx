/* QQ-style colour loupe (contract §10.2): a 15×15 physical-pixel magnifier
 * with a pixel grid and a highlighted centre cell, followed by the physical
 * coordinates, hex colour and the "press C to copy" hint. It follows the
 * pointer, flips near viewport edges and never takes pointer input.
 */
import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";

import { LOUPE_SPAN, clamp, layoutLoupePosition, localToPhysicalPoint } from "@/lib/capture/model";
import type { CaptureSnapshot } from "@/hooks/useCaptureSession";
import type { TranslateFunction } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const CANVAS_SIZE = 120;

export interface CaptureLoupeProps {
  snapshot: CaptureSnapshot;
  imageRef: RefObject<HTMLImageElement>;
  t: TranslateFunction;
}

export function CaptureLoupe({ snapshot, imageRef, t }: CaptureLoupeProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loupe = snapshot.loupe;

  useLayoutEffect(() => {
    const node = wrapRef.current;
    if (!node || !loupe) return;
    const position = layoutLoupePosition({
      point: { x: loupe.x, y: loupe.y },
      view: { width: snapshot.viewWidth, height: snapshot.viewHeight },
      width: node.offsetWidth || 132,
      height: node.offsetHeight || 188,
    });
    node.style.left = "0px";
    node.style.top = "0px";
    node.style.transform = `translate3d(${position.x}px, ${position.y}px, 0)`;
  }, [loupe, snapshot.viewWidth, snapshot.viewHeight]);

  useLayoutEffect(() => {
    if (!loupe) return;
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const naturalWidth = image.naturalWidth || 0;
    const naturalHeight = image.naturalHeight || 0;
    if (naturalWidth <= 0 || naturalHeight <= 0) return;
    const imageWidth = Math.min(snapshot.imageWidth || naturalWidth, naturalWidth);
    const imageHeight = Math.min(snapshot.imageHeight || naturalHeight, naturalHeight);
    const viewWidth = snapshot.viewWidth || 1;
    const viewHeight = snapshot.viewHeight || 1;
    const scaleX = imageWidth / viewWidth;
    const scaleY = imageHeight / viewHeight;
    const centerX = clamp(Math.floor(loupe.x * scaleX), 0, imageWidth - 1);
    const centerY = clamp(Math.floor(loupe.y * scaleY), 0, imageHeight - 1);
    const half = Math.floor(LOUPE_SPAN / 2);
    const sourceX = centerX - half;
    const sourceY = centerY - half;
    const canvasSize = canvas.width || CANVAS_SIZE;
    const cell = canvasSize / LOUPE_SPAN;
    context.imageSmoothingEnabled = false;
    context.fillStyle = "#0b0d12";
    context.fillRect(0, 0, canvasSize, canvasSize);
    const clampedX = Math.max(0, sourceX);
    const clampedY = Math.max(0, sourceY);
    const clampedRight = Math.min(imageWidth, sourceX + LOUPE_SPAN);
    const clampedBottom = Math.min(imageHeight, sourceY + LOUPE_SPAN);
    if (clampedRight > clampedX && clampedBottom > clampedY) {
      context.drawImage(
        image,
        clampedX,
        clampedY,
        clampedRight - clampedX,
        clampedBottom - clampedY,
        (clampedX - sourceX) * cell,
        (clampedY - sourceY) * cell,
        (clampedRight - clampedX) * cell,
        (clampedBottom - clampedY) * cell
      );
    }
    context.strokeStyle = "rgba(255,255,255,0.10)";
    context.lineWidth = 1;
    for (let step = 1; step < LOUPE_SPAN; step += 1) {
      const offset = Math.round(step * cell) + 0.5;
      context.beginPath();
      context.moveTo(offset, 0);
      context.lineTo(offset, canvasSize);
      context.stroke();
      context.beginPath();
      context.moveTo(0, offset);
      context.lineTo(canvasSize, offset);
      context.stroke();
    }
    context.strokeStyle = "#f5b983";
    context.lineWidth = 2;
    context.strokeRect(
      Math.round((centerX - sourceX) * cell) + 1,
      Math.round((centerY - sourceY) * cell) + 1,
      Math.max(1, cell - 2),
      Math.max(1, cell - 2)
    );
  }, [loupe, imageRef, snapshot.imageWidth, snapshot.imageHeight, snapshot.viewWidth, snapshot.viewHeight]);

  if (!loupe) return null;
  const physical = localToPhysicalPoint(
    { x: loupe.x, y: loupe.y },
    { x: snapshot.originX, y: snapshot.originY },
    snapshot.dpr
  );
  return (
    <div
      ref={wrapRef}
      id="capture-loupe"
      data-testid="capture-loupe"
      className={cn("capture-loupe", loupe.copied && "is-copied")}
      aria-hidden="true"
      style={{ left: 0, top: 0 }}
    >
      <canvas
        ref={canvasRef}
        className="loupe-canvas"
        id="loupe-canvas"
        width={CANVAS_SIZE}
        height={CANVAS_SIZE}
      />
      <div className="loupe-meta">
        <span className="loupe-line" id="loupe-coords">
          {t("capture.loupe.coords", { x: Math.round(physical.x), y: Math.round(physical.y) })}
        </span>
        <span className="loupe-line" id="loupe-color">
          {t("capture.loupe.color", { color: loupe.color })}
        </span>
        <span className="loupe-hint" id="loupe-hint">
          {loupe.copied ? t("capture.loupe.copied", { color: loupe.color }) : t("capture.loupe.hint")}
        </span>
      </div>
    </div>
  );
}
