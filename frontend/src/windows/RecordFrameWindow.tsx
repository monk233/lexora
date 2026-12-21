/* Recording boundary overlay (window label `record-frame`).
 *
 * The backend places this transparent, click-through, capture-excluded window
 * exactly over the monitor/window/region being recorded. Only a theme-accent
 * fluorescent border and its inner glow are painted, so the recorded content
 * stays unobstructed while the user can see what is being captured. */
export function RecordFrameWindow() {
  return <div className="rec-frame" data-testid="record-frame" aria-hidden="true" />;
}

export default RecordFrameWindow;
