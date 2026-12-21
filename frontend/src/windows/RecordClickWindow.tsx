/* Recordable mouse-click water ripple overlay (`record-click`).
 *
 * Uses the existing Canvas UI Ripple WebGL component
 * (frontend/src/components/canvasui/Ripple.tsx — MIT + Commons Clause) rather
 * than hand-drawn rings. The backend positions this transparent click-through
 * window over the cursor; each real click calls the component's `splash()` at
 * the center with the active theme accent as the glint tint. The output canvas
 * is deliberately recordable so the finished video keeps the water ripple at
 * the clicked point and the focus pass zooms it with the cursor. */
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
  const outputRef = useRef<HTMLCanvasElement | null>(null);
  const rippleRef = useRef<RippleInstance | null>(null);
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    const source = sourceRef.current;
    const content = contentRef.current;
    const output = outputRef.current;
    if (!source || !content || !output) return;
    const instance = createRipple(
      { source, content, output },
      {
        amplitude: 1.15,
        speed: 0.72,
        wavelength: 42,
        rings: 3,
        decay: 1.05,
        refraction: 0,
        dispersion: 0.25,
        shine: 1.65,
        trigger: "none",
        interval: 0,
        tint: resolveThemeAccent(),
      }
    );
    rippleRef.current = instance;
    return () => {
      rippleRef.current = null;
      instance?.destroy();
    };
  }, []);

  useEffect(
    () =>
      subscribeWindowEvent("record-click-effect", "record-click", () => {
        const ripple = rippleRef.current;
        const output = outputRef.current;
        if (!ripple || !output) return;
        ripple.setOptions({ tint: resolveThemeAccent() });
        const width = output.clientWidth;
        const height = output.clientHeight;
        if (width < 2 || height < 2) return;
        ripple.splash(width / 2, height / 2, 1.2);
        setFrame((previous) => previous + 1);
      }),
    []
  );

  return (
    <div className="rec-click" data-testid="record-click" data-frame={frame}>
      <div ref={contentRef} className="rec-click-content" aria-hidden="true" />
      <canvas ref={sourceRef} className="rec-click-source" aria-hidden="true" />
      <canvas
        ref={outputRef}
        className="rec-click-water"
        data-testid="record-click-water"
        aria-hidden="true"
      />
    </div>
  );
}

export default RecordClickWindow;
