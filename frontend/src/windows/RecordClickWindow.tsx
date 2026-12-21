/* Recordable mouse-click water ripple overlay (`record-click`).
 *
 * Uses the existing Canvas UI Ripple WebGL component
 * (frontend/src/components/canvasui/Ripple.tsx — MIT + Commons Clause) rather
 * than hand-drawn rings. The backend positions this transparent click-through
 * window over the cursor; each real click calls the component's `splash()` at
 * the center with the active theme accent as the glint tint.
 *
 * The WebGL output is copied into a plain 2D canvas before compositing. This
 * keeps the overlay alpha clean inside WebView2 (WebGL canvases in transparent
 * windows can leak a faint rectangular backdrop on some GPU/driver setups).
 * The 2D canvas is deliberately recordable so the finished video keeps the
 * water ripple at the clicked point and the focus pass zooms it with the cursor. */
import { useEffect, useRef, useState } from "react";

import {
  createRipple,
  type RippleInstance,
} from "@/components/canvasui/Ripple";
import { subscribeWindowEvent } from "@/lib/tauri";

function resolveThemeAccent(): string {
  const probe = document.createElement("span");
  probe.style.cssText = "position:fixed;left:-9999px;top:-9999px;color:var(--lx-accent)";
  document.body.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  const channels = (computed.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  if (channels.length === 3 && channels.every(Number.isFinite)) {
    return `rgb(${Math.round(channels[0])}, ${Math.round(channels[1])}, ${Math.round(channels[2])})`;
  }
  return "rgb(209, 21, 10)";
}

export function RecordClickWindow() {
  const sourceRef = useRef<HTMLCanvasElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const displayRef = useRef<HTMLCanvasElement | null>(null);
  const rippleRef = useRef<RippleInstance | null>(null);
  const copyRafRef = useRef(0);
  const burstEndRef = useRef(0);
  const startCopyRef = useRef<() => void>(() => {});
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    const source = sourceRef.current;
    const content = contentRef.current;
    const glCanvas = glCanvasRef.current;
    const display = displayRef.current;
    if (!source || !content || !glCanvas || !display) return;
    const displayContext = display.getContext("2d", { alpha: true });
    if (!displayContext) return;
    let disposed = false;

    const instance = createRipple(
      { source, content, output: glCanvas },
      {
        amplitude: 0.9,
        speed: 0.55,
        wavelength: 20,
        rings: 3,
        decay: 1.7,
        refraction: 0,
        dispersion: 0.25,
        shine: 1.9,
        trigger: "none",
        interval: 0,
        tint: resolveThemeAccent(),
        preserveDrawingBuffer: true,
      }
    );
    rippleRef.current = instance;

    const copyFrame = () => {
      copyRafRef.current = 0;
      if (disposed) return;
      const width = glCanvas.width;
      const height = glCanvas.height;
      if (width < 2 || height < 2) return;
      if (display.width !== width || display.height !== height) {
        display.width = width;
        display.height = height;
      }
      displayContext.clearRect(0, 0, width, height);
      if (performance.now() < burstEndRef.current) {
        displayContext.drawImage(glCanvas, 0, 0, width, height);
        copyRafRef.current = window.requestAnimationFrame(copyFrame);
      }
    };
    startCopyRef.current = () => {
      if (!disposed && copyRafRef.current === 0) {
        copyRafRef.current = window.requestAnimationFrame(copyFrame);
      }
    };

    return () => {
      disposed = true;
      if (copyRafRef.current) {
        window.cancelAnimationFrame(copyRafRef.current);
        copyRafRef.current = 0;
      }
      startCopyRef.current = () => {};
      rippleRef.current = null;
      instance?.destroy();
    };
  }, []);

  useEffect(
    () =>
      subscribeWindowEvent("record-click-effect", "record-click", () => {
        const ripple = rippleRef.current;
        const glCanvas = glCanvasRef.current;
        if (!ripple || !glCanvas) return;
        ripple.setOptions({ tint: resolveThemeAccent() });
        const width = glCanvas.clientWidth;
        const height = glCanvas.clientHeight;
        if (width < 2 || height < 2) return;
        ripple.splash(width / 2, height / 2, 1.2);
        burstEndRef.current = performance.now() + 1400;
        startCopyRef.current();
        setFrame((previous) => previous + 1);
      }),
    []
  );

  return (
    <div className="rec-click" data-testid="record-click" data-frame={frame}>
      <div ref={contentRef} className="rec-click-content" aria-hidden="true" />
      <canvas ref={sourceRef} className="rec-click-source" aria-hidden="true" />
      <canvas
        ref={glCanvasRef}
        className="rec-click-gl"
        data-testid="record-click-gl"
        aria-hidden="true"
      />
      <canvas
        ref={displayRef}
        className="rec-click-water"
        data-testid="record-click-water"
        aria-hidden="true"
      />
    </div>
  );
}

export default RecordClickWindow;
