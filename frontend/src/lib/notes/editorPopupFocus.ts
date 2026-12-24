/**
 * Shared focus restoration for notes toolbar popups (Turn into, text color,
 * background color…). Switching between two toolbar popups closes the first
 * one on pointerdown; restoring editor focus with a fixed timeout can race the
 * click that opens the second popup and close it immediately. Track the
 * pointer and defer restoring focus until any new popup has mounted.
 */

let toolbarPointerDown = false;

if (typeof window !== 'undefined') {
  const markDown = () => {
    toolbarPointerDown = true;
  };
  const markUp = () => {
    toolbarPointerDown = false;
  };
  window.addEventListener('pointerdown', markDown, true);
  window.addEventListener('pointerup', markUp, true);
  window.addEventListener('pointercancel', markUp, true);
}

export function hasVisibleToolbarPopup(): boolean {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="popover-content"], [data-radix-popper-content-wrapper], [role="alertdialog"], .nt-media-modal'
    )
  ).some((el) => {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      style.visibility !== 'hidden' &&
      style.display !== 'none'
    );
  });
}

export function restoreEditorFocusWhenPopupCloses(editor: any): void {
  const attempt = () => {
    if (hasVisibleToolbarPopup()) return;
    if (toolbarPointerDown) {
      let released = false;
      const waitRelease = () => {
        if (released) return;
        released = true;
        window.removeEventListener('pointerup', waitRelease, true);
        window.removeEventListener('pointercancel', waitRelease, true);
        // Let the pointerup's click event mount any newly selected toolbar
        // popup before deciding whether focus should return to the editor.
        window.setTimeout(attempt, 170);
      };
      window.addEventListener('pointerup', waitRelease, true);
      window.addEventListener('pointercancel', waitRelease, true);
      return;
    }
    editor.tf.focus();
  };
  window.setTimeout(attempt, 70);
}
