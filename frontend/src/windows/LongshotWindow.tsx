/* Long-screenshot preview window (label `longshot`, entry longshot.html).
 *
 * Contract §11.14.4 is the visual authority for this window: transparent
 * frameless webview, nothing but the 2px indigo selection-coloured frame and
 * the stitched image (with a dark placeholder pill until the first frame is
 * decoded). There is deliberately NO toolbar, status badge, error banner or
 * toast here — direction / autoscroll / frame readout / cancel / finish live
 * in the separate `longshot-bar` window because this page must not steal space
 * from the growing preview. All progress and cancel handling happens through
 * useLongshotPreview (ported from web/longshot.js).
 */
import { useEffect, useState } from "react";

import { useLongshotPreview } from "@/hooks/useLongshotPreview";
import { I18nProvider, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import { longshotAPI } from "@/lib/longshot/api";
import { longshotInitialLocale, type LongshotApi } from "@/lib/longshot/model";

export interface LongshotWindowProps {
  api?: LongshotApi;
  initialLocale?: Locale;
}

export function LongshotWindow({ api = longshotAPI, initialLocale }: LongshotWindowProps) {
  const [locale] = useState<Locale>(() =>
    normalizeLocale(initialLocale ?? longshotInitialLocale())
  );
  return (
    <I18nProvider locale={locale}>
      <LongshotPreviewBody api={api} />
    </I18nProvider>
  );
}

function LongshotPreviewBody({ api }: { api: LongshotApi }) {
  const { t } = useI18n();
  const preview = useLongshotPreview({ api });
  const [tallAspect, setTallAspect] = useState<string | null>(null);

  useEffect(() => {
    document.title = t("longshot.previewTitle");
  }, [t]);

  // Wide previews fill the fixed-aspect window. Very tall screenshots keep a
  // readable minimum width instead of shrinking to a blurry sliver: the image
  // is laid out at full window width and the preview becomes scrollable.
  useEffect(() => {
    const measure = () => {
      const image = preview.imageRefs[preview.front].current;
      if (!image || !preview.hasFrame || !image.naturalWidth || !image.naturalHeight) {
        setTallAspect(null);
        return;
      }
      const contentWidth = Math.max(1, window.innerWidth - 4);
      const contentHeight = Math.max(1, window.innerHeight - 4);
      const imageAspect = image.naturalWidth / image.naturalHeight;
      const windowAspect = contentWidth / contentHeight;
      setTallAspect(
        imageAspect < windowAspect * 0.985
          ? `${image.naturalWidth} / ${image.naturalHeight}`
          : null
      );
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [preview.front, preview.hasFrame, preview.layerSrc, preview.imageRefs]);

  const [sourceFront, sourceBack] = preview.layerSrc;
  const hasFront = preview.front === 0 ? Boolean(sourceFront) : Boolean(sourceBack);

  return (
    <div
      className={`longshot-root${tallAspect ? " is-tall" : ""}`}
      id="longshot-root"
      data-testid="longshot-root"
      data-has-frame={preview.hasFrame ? "true" : "false"}
      aria-busy={!preview.hasFrame}
    >
      <div
        className={`longshot-frame${tallAspect ? " is-tall" : ""}`}
        id="longshot-frame"
        data-testid="longshot-frame"
        style={tallAspect ? { aspectRatio: tallAspect } : undefined}
      >
        {/* Two stacked layers: the incoming frame decodes on the back layer and
            is only promoted to the front once decoded — no flashing, no fade. */}
        <img
          ref={preview.imageRefs[0]}
          className={`longshot-image${hasFront && preview.front === 0 ? " is-front" : ""}`}
          id="longshot-image"
          data-testid="longshot-image"
          alt=""
          draggable={false}
          hidden={!sourceFront}
          src={sourceFront || undefined}
        />
        <img
          ref={preview.imageRefs[1]}
          className={`longshot-image${hasFront && preview.front === 1 ? " is-front" : ""}`}
          id="longshot-image-buffer"
          data-testid="longshot-image-buffer"
          alt=""
          aria-hidden="true"
          draggable={false}
          hidden={!sourceBack}
          src={sourceBack || undefined}
        />
      </div>
      {!preview.hasFrame ? (
        <div className="longshot-empty" id="longshot-empty" data-testid="longshot-empty" role="status">
          <span className="longshot-empty-dot" aria-hidden="true" />
          <span>{t("longshot.stitching")}</span>
        </div>
      ) : null}
    </div>
  );
}
