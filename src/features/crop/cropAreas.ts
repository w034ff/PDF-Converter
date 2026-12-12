import { formatMessage, type Translations } from "../../i18n";
import type { PageImage, PageSizePt } from "../../ipc";
import {
  CROP_PAGE_SIDE_STEPS,
  PAGE_VIEW_MAX_SIDE,
  type CropArea,
  type CropPageResult,
  type RectPt,
} from "../../state";

/** The box of a row's preview in the list of areas, in CSS pixels (mockup `CropA`). */
export const CROP_PREVIEW_WIDTH = 44;
export const CROP_PREVIEW_HEIGHT = 34;

/** The longer side of the preview box. */
const CROP_PREVIEW_LONG_SIDE = Math.max(
  CROP_PREVIEW_WIDTH,
  CROP_PREVIEW_HEIGHT,
);

/** The longer side of a rectangle of the page, in points. */
function longSide(width: number, height: number): number {
  return Math.max(width, height);
}

/**
 * The `maxSide` to ask `get_thumbnail` for the page that holds `rectPt`, so
 * that the area's longer side has at least `previewSidePx` ×
 * `devicePixelRatio` pixels: the smallest of `CROP_PAGE_SIDE_STEPS` that
 * does, or `PAGE_VIEW_MAX_SIDE` when none does (design §10.1).
 */
export function previewMaxSide(
  rectPt: RectPt,
  pageSize: PageSizePt,
  previewSidePx: number,
  devicePixelRatio: number,
): number {
  const areaLong = longSide(rectPt[2] - rectPt[0], rectPt[3] - rectPt[1]);
  if (areaLong <= 0) {
    return PAGE_VIEW_MAX_SIDE;
  }
  const pageLong = longSide(pageSize.widthPt, pageSize.heightPt);
  const wanted = Math.ceil(
    (previewSidePx * devicePixelRatio * pageLong) / areaLong,
  );
  return (
    CROP_PAGE_SIDE_STEPS.find((side) => side >= wanted) ?? PAGE_VIEW_MAX_SIDE
  );
}

/** `previewMaxSide` for the preview box of a row. */
export function areaPreviewMaxSide(
  area: CropArea,
  pageSize: PageSizePt,
  devicePixelRatio: number,
): number {
  return previewMaxSide(
    area.rectPt,
    pageSize,
    CROP_PREVIEW_LONG_SIDE,
    devicePixelRatio,
  );
}

/** A box inside another, in CSS pixels. */
export interface PreviewBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where the area and the page lie in the preview box so that only the area
 * shows.
 */
export interface PreviewPlacement {
  /** The area, scaled to fit the preview box and centered in it. It clips what is outside the area. */
  window: PreviewBox;
  /** The page's picture inside `window`, shifted so that the area fills it. */
  image: PreviewBox;
}

/**
 * Places the page's picture so that the area `rectPt` is all that shows: the
 * area is scaled to fit the preview box (`CROP_PREVIEW_WIDTH` ×
 * `CROP_PREVIEW_HEIGHT`) and centered in it, and the page is scaled alike and
 * shifted to put the area's corner at the window's.
 */
export function previewPlacement(
  rectPt: RectPt,
  pageSize: PageSizePt,
): PreviewPlacement {
  const [x0, y0, x1, y1] = rectPt;
  const areaWidth = Math.max(x1 - x0, Number.EPSILON);
  const areaHeight = Math.max(y1 - y0, Number.EPSILON);
  const scale = Math.min(
    CROP_PREVIEW_WIDTH / areaWidth,
    CROP_PREVIEW_HEIGHT / areaHeight,
  );
  const width = areaWidth * scale;
  const height = areaHeight * scale;
  return {
    window: {
      left: (CROP_PREVIEW_WIDTH - width) / 2,
      top: (CROP_PREVIEW_HEIGHT - height) / 2,
      width,
      height,
    },
    image: {
      left: -x0 * scale,
      top: -y0 * scale,
      width: pageSize.widthPt * scale,
      height: pageSize.heightPt * scale,
    },
  };
}

/** What a row says about the file an area is written to. */
export type ExportSize =
  | { kind: "dpi"; dpi: number; width: number; height: number }
  | { kind: "native"; width: number; height: number; scaledDown: boolean };

export interface ExportSizeSettings {
  dpi: number;
  /** Whether a photo is written in the pixels of its embedded image. */
  photoNative: boolean;
}

/**
 * The size of the image an area is written as, or `null` while it is not
 * known (design §10.1): a photo whose page's embedded images have not
 * arrived, were not found or lack its image.
 *
 * A rectangle is `round(pt × dpi ÷ 72)` on each side, as `RenderRegion` has
 * it. A photo that can be written in its own pixels (`nativeSize` is set, and
 * `photoNative` is on) takes the size Rust gives, in the orientation it is
 * written in and scaled down when its pixels exceed the render limit. A photo
 * that is cut or masked can come out smaller than this, as only what shows is
 * written.
 */
export function exportSize(
  area: CropArea,
  images: CropPageResult<PageImage[]> | undefined,
  settings: ExportSizeSettings,
): ExportSize | null {
  const dpiSize = (): ExportSize => {
    const scale = settings.dpi / 72;
    return {
      kind: "dpi",
      dpi: settings.dpi,
      width: Math.max(Math.round((area.rectPt[2] - area.rectPt[0]) * scale), 1),
      height: Math.max(
        Math.round((area.rectPt[3] - area.rectPt[1]) * scale),
        1,
      ),
    };
  };

  if (
    area.kind !== "photo" ||
    area.imageIndex === null ||
    !settings.photoNative
  ) {
    return dpiSize();
  }
  if (images?.status !== "done") {
    return null;
  }
  const image = images.value.find(
    (candidate) => candidate.imageIndex === area.imageIndex,
  );
  if (image === undefined) {
    return null;
  }
  if (image.nativeSize === null) {
    return dpiSize();
  }
  const { width, height, scaledDown } = image.nativeSize;
  return { kind: "native", width, height, scaledDown };
}

/** A size as a row writes it: "150 dpi · 1650 × 1200", "元の画素 1241 × 964". */
export function exportSizeText(t: Translations, size: ExportSize): string {
  const { size: templates } = t.crop.ranges;
  if (size.kind === "dpi") {
    return formatMessage(templates.dpi, {
      dpi: size.dpi,
      width: size.width,
      height: size.height,
    });
  }
  return formatMessage(
    size.scaledDown ? templates.nativeScaled : templates.native,
    { width: size.width, height: size.height },
  );
}

/** Minimum vertical overlap ratio with the row's first area to share a row (matches `is_same_row` in `crates/core/src/region.rs`). */
const SAME_ROW_OVERLAP_RATIO = 0.5;

function isSameRow(first: RectPt, rect: RectPt): boolean {
  const overlap = Math.min(first[3], rect[3]) - Math.max(first[1], rect[1]);
  const shorter = Math.min(first[3] - first[1], rect[3] - rect[1]);
  return overlap >= shorter * SAME_ROW_OVERLAP_RATIO;
}

/**
 * Orders areas of a single page in export position order (design §6.4):
 * rows from top to bottom, left to right within each row, matching
 * `position_order` in `crates/core/src/region.rs`. Areas with the same top or
 * left edge keep the order they were given in, as the Rust sort does.
 */
export function areasInPositionOrder(areas: readonly CropArea[]): CropArea[] {
  const byTop = [...areas].sort((a, b) => a.rectPt[1] - b.rectPt[1]);
  const rows: CropArea[][] = [];
  for (const area of byTop) {
    const last = rows.at(-1);
    if (last !== undefined && isSameRow(last[0].rectPt, area.rectPt)) {
      last.push(area);
    } else {
      rows.push([area]);
    }
  }
  return rows.flatMap((row) => row.sort((a, b) => a.rectPt[0] - b.rectPt[0]));
}

/**
 * Maps each checked area's `key` on a page to its 1-based export number, the
 * `_1`, `_2`, ... of its file name. `pageAreas` are the page's areas in list
 * order, as the export receives them.
 *
 * Rows are formed from the checked areas alone, as the export forms them: an
 * unchecked area could otherwise start a row and pull areas into it that the
 * export puts in separate rows.
 */
export function pageExportNumbers(
  pageAreas: readonly CropArea[],
): Map<number, number> {
  const checked = pageAreas.filter((area) => area.checked);
  return new Map(
    areasInPositionOrder(checked).map((area, index) => [area.key, index + 1]),
  );
}

/**
 * The areas of one page in the order the list shows them (design §10.1): the
 * checked areas in export order, so that their numbers go up the list, and
 * each unchecked area where it would go if it were checked, between the
 * numbers it would sit between.
 *
 * Areas level with each other keep the order they were added in.
 */
function pageListOrder(pageAreas: readonly CropArea[]): CropArea[] {
  const byKey = [...pageAreas].sort((a, b) => a.key - b.key);
  const checked = areasInPositionOrder(byKey.filter((area) => area.checked));
  // before[i]: the unchecked areas that go just before checked[i]; the last
  // slot is for those after every checked area.
  const before: CropArea[][] = Array.from(
    { length: checked.length + 1 },
    () => [],
  );
  for (const area of areasInPositionOrder(
    byKey.filter((other) => !other.checked),
  )) {
    const withIt = areasInPositionOrder(
      byKey.filter((other) => other.checked || other === area),
    );
    before[withIt.indexOf(area)].push(area);
  }
  return before.flatMap((slot, index) =>
    index < checked.length ? [...slot, checked[index]] : slot,
  );
}

/** The areas in the order the list shows them: by page, and `pageListOrder` within a page. */
export function areasInListOrder(areas: readonly CropArea[]): CropArea[] {
  return areasByPage(areas).flatMap((group) => group.areas);
}

/** The areas in list order, split by page; pages without areas are left out. */
export function areasByPage(
  areas: readonly CropArea[],
): { page: number; areas: CropArea[] }[] {
  const byPage = new Map<number, CropArea[]>();
  for (const area of areas) {
    const list = byPage.get(area.page);
    if (list === undefined) {
      byPage.set(area.page, [area]);
    } else {
      list.push(area);
    }
  }
  return [...byPage.entries()]
    .sort(([a], [b]) => a - b)
    .map(([page, pageAreas]) => ({
      page,
      areas: pageListOrder(pageAreas),
    }));
}
