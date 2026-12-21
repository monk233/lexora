/* Picker window root: hosts the shared controller, speech hook and the
 * toolbar / menu / result panel shell. `picker.html` (panel surface) and
 * `picker.html?surface=toolbar` (transient toolbar) are two mounts of this
 * same component and entry.
 */
import { useEffect, useReducer, useRef } from "react";

import { PickerPanel } from "@/components/picker/PickerPanel";
import { PickerToolbarMenu } from "@/components/picker/PickerMenu";
import { PickerToolbar } from "@/components/picker/PickerToolbar";
import { usePickerSpeech } from "@/hooks/usePickerSpeech";
import { I18nProvider, useI18n } from "@/lib/i18n";
import { pickerAPI } from "@/lib/picker/api";
import { PickerController } from "@/lib/picker/controller";
import type { PickerApi, PickerSurface } from "@/lib/picker/model";
import { cn } from "@/lib/utils";

export interface PickerWindowProps {
  api?: PickerApi;
  surface?: PickerSurface;
  initialLocale?: string;
}

function PickerStage({ controller, speech }: { controller: PickerController; speech: ReturnType<typeof usePickerSpeech> }) {
  const { t } = useI18n();
  const state = controller.state;
  const toast = state.toast;
  return (
    <div
      id="picker"
      data-testid="picker-root"
      data-surface={state.surface}
      data-panel-open={state.panelOpen ? "true" : "false"}
      data-menu-open={state.menuOpen ? "true" : "false"}
      data-dragging={state.panelDragging ? "true" : "false"}
      data-resizing={state.panelResizing ? "true" : "false"}
      data-panel-mode={state.panelMode}
      className={cn(
        "pk-stage",
        state.panelOpen && "is-panel-open panel-mode",
        state.panelDragging && "is-dragging-panel",
        state.panelResizing && "is-resizing-panel"
      )}
    >
      <PickerToolbar controller={controller} t={t} speaking={speech.speaking} />
      {state.menuOpen ? <PickerToolbarMenu controller={controller} t={t} /> : null}
      <PickerPanel controller={controller} speech={speech} />
      <div
        key={toast ? toast.seq : 0}
        id="toast"
        className={cn("pk-toast", toast && "is-visible")}
        data-testid="picker-toast"
        hidden={!toast}
        role="status"
        aria-live="polite"
      >
        {toast ? toast.message : ""}
      </div>
    </div>
  );
}

export function PickerWindow({ api = pickerAPI, surface, initialLocale }: PickerWindowProps) {
  const controllerRef = useRef<PickerController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new PickerController(api, {
      surface: surface || api.surface || "panel",
      initialLocale,
    });
  }
  const controller = controllerRef.current;
  const [, forceRender] = useReducer((tick: number) => tick + 1, 0);

  useEffect(() => controller.subscribe(() => forceRender()), [controller]);

  const speech = usePickerSpeech(controller);

  useEffect(() => {
    controller.attachSpeech({ speak: speech.speak, stop: speech.stop });
    return () => controller.attachSpeech(null);
  }, [controller, speech.speak, speech.stop]);

  useEffect(() => {
    const stop = controller.start();
    return () => {
      stop();
      controller.dispose();
    };
  }, [controller]);

  /* Esc hierarchy: open menu -> result panel -> hide picker. */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      controller.handleEscape();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [controller]);

  /* Body classes keep the drag/resize cursor while the pointer leaves the card. */
  useEffect(() => {
    const body = document.body;
    body.classList.toggle("is-dragging-panel", controller.state.panelDragging);
    body.classList.toggle("is-resizing-panel", controller.state.panelResizing);
    return () => {
      body.classList.remove("is-dragging-panel", "is-resizing-panel");
    };
  }, [controller, controller.state.panelDragging, controller.state.panelResizing]);

  return (
    <I18nProvider locale={controller.state.locale}>
      <PickerStage controller={controller} speech={speech} />
    </I18nProvider>
  );
}
