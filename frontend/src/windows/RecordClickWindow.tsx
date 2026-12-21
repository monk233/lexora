/* Recordable mouse-click ripple overlay (window label `record-click`).
 *
 * The backend positions this small transparent click-through window over the
 * cursor when auto-focus click effects are enabled and emits
 * `record-click-effect`. The CSS animation uses the active theme accent, so the
 * circular halo is automatically recorded into the raw capture and retained
 * by the focus pass. */
import { useEffect, useState } from "react";

import { subscribeWindowEvent } from "@/lib/tauri";

export function RecordClickWindow() {
  const [frame, setFrame] = useState(0);

  useEffect(
    () =>
      subscribeWindowEvent("record-click-effect", "record-click", () => {
        setFrame((previous) => previous + 1);
      }),
    []
  );

  return (
    <div className="rec-click" data-testid="record-click" data-frame={frame}>
      {frame > 0 ? (
        <div key={frame} className="rec-click-burst" aria-hidden="true">
          <span className="rec-click-ring rec-click-ring-one" />
          <span className="rec-click-ring rec-click-ring-two" />
          <span className="rec-click-core" />
        </div>
      ) : null}
    </div>
  );
}

export default RecordClickWindow;
