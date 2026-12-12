import { getTranslations } from "../../i18n";
import type { CropPdf } from "../../ipc";
import { isJobActive, useAppState } from "../../state";
import { useJobRunner } from "../job/useJobRunner";
import { CropAreaList } from "./CropAreaList";
import { CropExportSettings } from "./CropExportSettings";
import "./crop.css";

/**
 * The column on the right of the crop tab (mockup `CropA`): the list of
 * areas, or the way in to finding them while there are none, and the export
 * settings under it.
 */
export function CropSidePanel({ pdf }: { pdf: CropPdf }) {
  const { language, crop, job } = useAppState();
  const runner = useJobRunner();
  const t = getTranslations(language.language);
  const count = crop.areas.length;
  const hasUnanalyzedPages =
    pdf.error === null &&
    pdf.pages.some((_, index) => crop.layouts[index + 1]?.status !== "done");
  const showTopDetectAll =
    count > 0 && !crop.layoutUnavailable && hasUnanalyzedPages;

  return (
    <section className="crop-side" aria-label={t.crop.ranges.sectionAria}>
      {showTopDetectAll && (
        <div className="crop-ranges-actions">
          <button
            type="button"
            className="crop-ranges-detect-all"
            disabled={isJobActive(job)}
            onClick={() => void runner.startDetectAll(pdf.id)}
          >
            {t.crop.ranges.detectAll}
          </button>
        </div>
      )}
      <div className="crop-ranges">
        {count === 0 ? (
          // The way in to the main use: let the analysis find the areas.
          <div className="crop-ranges-empty">
            <p className="label">{t.crop.ranges.empty}</p>
            <p className="hint">{t.crop.ranges.emptyHint}</p>
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                crop.layoutUnavailable || pdf.error !== null || isJobActive(job)
              }
              onClick={() => void runner.startDetectAll(pdf.id)}
            >
              {t.crop.ranges.detectAll}
            </button>
          </div>
        ) : (
          <CropAreaList pdf={pdf} />
        )}
      </div>
      <CropExportSettings />
    </section>
  );
}
